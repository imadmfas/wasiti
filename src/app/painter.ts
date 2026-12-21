import type { CanvasColor } from '../core/brush/mixing';
import type { Rgb } from '../core/brush/types';
import { maskBounds, type FloodOptions } from '../core/fill/flood';
import { coverageToPixels, gradientPixels, type GradientKind } from '../core/fill/gradient';
import { combine, feather, invert, type CombineMode } from '../core/selection/mask';
import { quadBounds, rectQuad, type Quad } from '../core/transform/homography';
import type { Point } from '../core/view/viewport';
import { whiteToAlpha } from '../core/color/white';
import { adjustColors, blurPixels, blurReach, isNeutral, keepInside, type Adjustment } from '../core/filters/adjust';
import { currentFrame, frameIndices, frameView } from '../core/document/animation';
import { compositePlan, type CompositeOp } from '../core/document/composite';
import { layerBudget, type LayerBudget } from '../core/document/limits';
import {
  activeLayer,
  addGroup,
  addLayer,
  addMask,
  addRootLayer,
  setAnimation,
  type AnimationSettings,
  type LayerNode,
  allLayers,
  createDocument,
  duplicateLayer,
  layerBelow,
  locate,
  maskSurface,
  moveNode,
  paintBlock,
  patchNode,
  removeMask,
  removeNode,
  setActive,
  setMaskEnabled,
  surfaceIds,
  ungroup,
  type DocState,
  type NodePatch,
  setLayerText,
} from '../core/document/model';
import { movedText, type TextSource } from '../core/document/text';
import { isBlank, TileGrid } from '../core/tiles/tile-grid';
import { TileStore } from '../core/tiles/tile-store';
import { History, type HistoryEntry, type TileChange } from '../core/undo/history';
import { TileRef, type TileCodec } from '../core/undo/tile-ref';
import type { Renderer, StrokeStyle } from '../render/renderer';
import type { FloodService } from './flood-service';

/** Undo depth. The requirement is at least 100 steps. */
export const MAX_UNDO_STEPS = 128;

const IDENTITY_CODEC: TileCodec = {
  pack: (raw) => Promise.resolve(raw),
  unpack: (packed) => Promise.resolve(packed),
};

export interface PainterState {
  doc: DocState;
  canUndo: boolean;
  canRedo: boolean;
  /** Pixel surfaces in use and the most the device can hold. */
  surfaceCount: number;
  budget: LayerBudget;
  /** Per-surface counter that changes when the surface's pixels change (drives thumbnails). */
  pixelVersions: Readonly<Record<string, number>>;
  hasSelection: boolean;
  /** Set while part of a layer is lifted for repositioning. */
  transform: TransformState | null;
}

export interface TransformState {
  /** Rectangle the lifted pixels came from, document pixels. */
  source: { x: number; y: number; w: number; h: number };
  quad: Quad;
  /** Other layers held together with the lifted one; they move as it does. */
  companions: readonly string[];
}

/** What flood-based tools look at: the visible picture or the active layer alone. */
export type FillReference = 'all' | 'layer';

/** Where the next stroke would land, or why it cannot. */
export type StrokeTarget =
  | { ok: true; surface: string; alphaLock: boolean; onMask: boolean }
  | { ok: false; reason: 'locked' | 'hidden' | 'group' | 'busy' | 'transform' };

export interface PainterOptions {
  tileSize: number;
  codec: TileCodec | null;
  deviceMemoryGb: number | undefined;
  firstLayerName: string;
  flood: FloodService;
  onState: (state: PainterState) => void;
  onRepaint: () => void;
  /** A saved document to start from instead of an empty one. */
  initial?: {
    doc: DocState;
    tiles: ReadonlyArray<{ surface: string; index: number; pixels: Uint8Array }>;
    /** Write everything back on the first save (the tiles were converted on the way in). */
    resave?: boolean;
  } | null;
  /** Called whenever the document or its pixels change in a way worth saving. */
  onChange?: () => void;
}

/** What has changed since the last save. */
export interface PendingChanges {
  doc: DocState;
  tiles: Array<{ surface: string; index: number; pixels: Uint8Array | null }>;
}

/**
 * Owns the document: its layer tree, the CPU copy of every surface's pixels
 * and the undo history, and keeps all three in step with the renderer.
 *
 * Changes to the layer tree take effect at once. Bookkeeping that depends on
 * pixels read back from the GPU runs through one ordered queue, so each
 * history entry is recorded in the order the actions happened, and undo and
 * redo always see every earlier action fully recorded.
 */
export class Painter {
  readonly grid: TileGrid;
  readonly budget: LayerBudget;
  private doc: DocState;
  private plan: CompositeOp[] = [];
  private planRevision = 0;
  private readonly stores = new Map<string, TileStore>();
  private readonly history: History<DocState>;
  private readonly codec: TileCodec;
  private readonly pixelVersions: Record<string, number> = {};
  private queue: Promise<void> = Promise.resolve();
  private restoring = 0;
  /** Document as it was when a slider drag began, so the drag is one undo step. */
  private patchStart: DocState | null = null;
  private selection: Uint8Array | null = null;
  private transform: (TransformState & { surface: string }) | null = null;
  /** Most layers that can be held together: each needs a canvas-sized buffer while held. */
  static readonly MAX_HELD = 6;
  /** Counts flood fills in flight; strokes wait so they cannot race the fill's result. */
  private working = 0;
  /** A colour adjustment being tried out: the layer's own tiles, and what is on show instead. */
  private adjusting: {
    surface: string;
    originals: Map<number, Uint8Array>;
    shown: Map<number, Uint8Array | null>;
    /** Pixel-exact box round the layer's paint. */
    paint: { x: number; y: number; w: number; h: number };
  } | null = null;
  /** Tiles changed since the last `takeChanges`, by surface. */
  private readonly dirty = new Map<string, Set<number>>();
  private docDirty = false;
  /** Frame shown instead of the one being edited while an animation plays; null otherwise. */
  private preview: number | null = null;
  /** The element being placed has moved since the renderer last drew it. */
  private floatDirty = false;
  /** The state the interface sees is behind by a transform move. */
  private statePending = false;

  constructor(
    private readonly renderer: Renderer,
    private readonly options: PainterOptions,
  ) {
    this.grid = new TileGrid(renderer.docWidth, renderer.docHeight, options.tileSize);
    this.budget = layerBudget(renderer.docWidth, renderer.docHeight, options.deviceMemoryGb);
    this.history = new History<DocState>(MAX_UNDO_STEPS, options.codec);
    this.codec = options.codec ?? IDENTITY_CODEC;
    const initial = options.initial;
    const fits = initial && initial.doc.width === renderer.docWidth && initial.doc.height === renderer.docHeight;
    this.doc = fits ? initial.doc : createDocument(renderer.docWidth, renderer.docHeight, options.firstLayerName);
    this.syncSurfaces();
    if (fits) {
      for (const tile of initial.tiles) {
        const store = this.stores.get(tile.surface);
        const rect = tile.index >= 0 && tile.index < this.grid.count ? this.grid.rect(tile.index) : null;
        // A tile of the wrong size cannot belong to this canvas; leave it out.
        if (!store || !rect || tile.pixels.length !== rect.w * rect.h * 4) continue;
        this.renderer.writeTile(tile.surface, tile.index, tile.pixels);
        store.set(tile.index, new TileRef(tile.pixels));
        this.touch(tile.surface);
      }
      if (!initial.resave) this.dirty.clear();
    }
    this.setDoc(this.doc);
    // A brand-new document is itself something to save; a loaded one is not.
    this.docDirty = !fits || initial.resave === true;
  }

  private newStore(surface: string): TileStore {
    return new TileStore(this.grid, this.renderer.premultipliedTiles, (index) => {
      let set = this.dirty.get(surface);
      if (!set) this.dirty.set(surface, (set = new Set()));
      set.add(index);
    });
  }

  /** Resolves when every recorded action so far has been fully captured. */
  get idle(): Promise<void> {
    return this.queue;
  }

  /** Hands over what has changed since the last call, or null when nothing has. */
  takeChanges(): PendingChanges | null {
    if (!this.docDirty && this.dirty.size === 0) return null;
    const live = new Set(surfaceIds(this.doc));
    const tiles: PendingChanges['tiles'] = [];
    for (const [surface, indices] of this.dirty) {
      const store = this.stores.get(surface);
      if (!store || !live.has(surface)) continue;
      for (const index of indices) tiles.push({ surface, index, pixels: store.get(index)?.rawNow ?? null });
    }
    this.dirty.clear();
    this.docDirty = false;
    return { doc: this.doc, tiles };
  }

  /** Puts back changes whose save failed, so the next save tries them again. */
  restoreChanges(changes: PendingChanges): void {
    this.docDirty = true;
    for (const tile of changes.tiles) {
      let set = this.dirty.get(tile.surface);
      if (!set) this.dirty.set(tile.surface, (set = new Set()));
      set.add(tile.index);
    }
  }

  /** The whole composited picture, document-sized RGBA in the renderer's tile format, without paper. */
  picture(): Promise<Uint8Array> {
    return this.readClean();
  }

  get premultiplied(): boolean {
    return this.renderer.premultipliedTiles;
  }

  // ---- state -------------------------------------------------------------

  get state(): PainterState {
    return {
      doc: this.doc,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      surfaceCount: surfaceIds(this.doc).length,
      budget: this.budget,
      pixelVersions: { ...this.pixelVersions },
      hasSelection: this.selection !== null,
      transform: this.transform && { source: this.transform.source, quad: this.transform.quad, companions: this.transform.companions },
    };
  }

  /** Compositing plan and its revision, for the frame loop. */
  get frame(): { ops: CompositeOp[]; revision: number } {
    // Moves of the element being placed arrive faster than the screen
    // refreshes; they are drawn and announced once per frame, here.
    this.flushFloat();
    if (this.statePending) {
      this.statePending = false;
      this.publish();
    }
    return { ops: this.plan, revision: this.planRevision };
  }

  /** True while undo or redo is rewriting the canvas; new strokes must wait. */
  get blocked(): boolean {
    return this.restoring > 0 || this.working > 0;
  }

  /** Whether another layer or mask fits in the device's budget. */
  get hasRoom(): boolean {
    return surfaceIds(this.doc).length < this.budget.maxSurfaces;
  }

  store(surface: string): TileStore | undefined {
    return this.stores.get(surface);
  }

  private publish(): void {
    this.options.onState(this.state);
  }

  private setDoc(doc: DocState): void {
    this.docDirty = true;
    this.doc = doc;
    this.plan = this.planFor(doc);
    this.planRevision++;
    this.publish();
    this.options.onRepaint();
    this.options.onChange?.();
  }

  /** What the screen shows: the whole stack, or one frame of an animation with its onion skin. */
  private planFor(doc: DocState): CompositeOp[] {
    if (!doc.animation) return compositePlan(doc);
    if (this.preview !== null) return compositePlan(frameView(doc, this.preview, 0));
    return compositePlan(frameView(doc, currentFrame(doc), doc.animation.onion));
  }

  /**
   * Reads a picture composited from `ops` rather than from what is on
   * screen. The renderer remembers results by revision, so the read gets a
   * revision of its own and the screen a fresh one afterwards.
   */
  private readWith(ops: CompositeOp[]): Promise<Uint8Array> {
    const pending = this.renderer.readPicture(ops, ++this.planRevision);
    this.planRevision++;
    this.options.onRepaint();
    return pending;
  }

  /** The picture without onion skin: the whole stack, or the frame being edited. */
  private readClean(): Promise<Uint8Array> {
    if (!this.doc.animation) return this.renderer.readPicture(this.plan, this.planRevision);
    return this.readWith(compositePlan(frameView(this.doc, currentFrame(this.doc), 0)));
  }

  // ---- animation ---------------------------------------------------------

  /** Turns frame animation on, changes its settings, or turns it off with null. One undo step. */
  setAnimation(animation: AnimationSettings | null): void {
    this.restructure(setAnimation(this.doc, animation));
  }

  /** Adds an empty frame after the current one. */
  addFrame(name: string): boolean {
    if (!this.hasRoom) return false;
    this.restructure(addRootLayer(this.doc, name));
    return true;
  }

  /** Makes a frame the one being edited. `frame` is a position among the frames. */
  selectFrame(frame: number): void {
    const root = this.doc.nodes[frameIndices(this.doc)[frame] ?? -1];
    if (!root) return;
    const target = root.kind === 'group' ? (root.children[root.children.length - 1] ?? root) : root;
    this.selectNode(target.id);
  }

  /** Shows a frame without selecting it (playback), or returns to the edited frame with null. Painting waits meanwhile. */
  previewFrame(frame: number | null): void {
    if (this.preview === frame) return;
    this.preview = frame;
    this.plan = this.planFor(this.doc);
    this.planRevision++;
    this.options.onRepaint();
  }

  // ---- objects --------------------------------------------------------------

  /**
   * The topmost layer that has paint under a document point and can be
   * moved: visible, unlocked, and in the frame on show when animating.
   */
  layerAt(point: Point): string | null {
    const hit = this.elementAt(point);
    return hit && !hit.locked ? hit.id : null;
  }

  /**
   * The topmost unlocked visible layer with paint under a point. When only
   * locked layers are painted there, the topmost of those is reported.
   */
  elementAt(point: Point): { id: string; locked: boolean } | null {
    const x = Math.floor(point.x);
    const y = Math.floor(point.y);
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return null;
    const hit = new Set<number>();
    this.grid.addTilesInBox(x, y, x, y, hit);
    const [index] = hit;
    if (index === undefined) return null;
    const rect = this.grid.rect(index);
    const offset = ((y - rect.y) * rect.w + (x - rect.x)) * 4 + 3;
    const painted = (layer: LayerNode): boolean => layer.visible && (this.stores.get(layer.id)?.get(index)?.rawNow?.[offset] ?? 0) > 8;
    const found = (layer: LayerNode, groupLocked = false): { id: string; locked: boolean } => ({ id: layer.id, locked: layer.locked || groupLocked });
    const shown = this.doc.animation ? frameView(this.doc, currentFrame(this.doc), 0) : this.doc;
    let locked: { id: string; locked: boolean } | null = null;
    let free: { id: string; locked: boolean } | null = null;
    const consider = (hit: { id: string; locked: boolean }): void => {
      if (hit.locked) locked ??= hit;
      else free ??= hit;
    };
    for (let i = shown.nodes.length - 1; i >= 0 && !free; i--) {
      const node = shown.nodes[i]!;
      if (node.kind === 'layer') {
        if (painted(node)) consider(found(node));
      } else if (node.visible) {
        for (let j = node.children.length - 1; j >= 0; j--) if (painted(node.children[j]!)) consider(found(node.children[j]!, node.locked));
      }
    }
    return free ?? locked;
  }

  /**
   * Puts the selected part of the active layer on a new layer of its own,
   * leaving the original in place (`copy`) or cutting it out. Feathered
   * edges are kept. The selection is dropped afterwards.
   */
  async liftSelection(name: string, copy: boolean): Promise<'ok' | 'empty' | 'full' | 'busy' | 'locked' | 'hidden' | 'group'> {
    if (this.transform || this.restoring > 0) return 'busy';
    const block = paintBlock(this.doc, this.doc.activeId);
    if (block) return block;
    if (!this.hasRoom) return 'full';
    await this.idle;
    const selection = this.selection;
    const layer = activeLayer(this.doc);
    const store = layer && this.stores.get(layer.id);
    const { width, height } = this.grid;
    const box = selection && maskBounds(selection, width, height);
    if (!selection || !store || !box) return 'empty';
    const pixels = new Uint8Array(width * height * 4);
    let any = false;
    for (const [index, ref] of store.entries()) {
      const raw = ref.rawNow;
      if (!raw) continue;
      const rect = this.grid.rect(index);
      const x0 = Math.max(rect.x, box.x);
      const x1 = Math.min(rect.x + rect.w, box.x + box.w);
      const y0 = Math.max(rect.y, box.y);
      const y1 = Math.min(rect.y + rect.h, box.y + box.h);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const keep = selection[y * width + x]!;
          if (keep === 0) continue;
          const from = ((y - rect.y) * rect.w + (x - rect.x)) * 4;
          const alpha = raw[from + 3]!;
          if (alpha === 0) continue;
          const to = (y * width + x) * 4;
          // The new layer takes premultiplied colour, scaled by how strongly the pixel is selected.
          const k = (store.premultiplied ? 1 : alpha / 255) * (keep / 255);
          pixels[to] = Math.round(raw[from]! * k);
          pixels[to + 1] = Math.round(raw[from + 1]! * k);
          pixels[to + 2] = Math.round(raw[from + 2]! * k);
          pixels[to + 3] = Math.round((alpha * keep) / 255);
          any = true;
        }
      }
    }
    if (!any) return 'empty';
    if (!copy) {
      this.eraseSelection();
      await this.idle;
    }
    return this.addImageLayer(name, pixels, box);
  }

  /** Settles the element being placed and locks its layer, so the move tool no longer picks it up. */
  lockTransformed(): void {
    const transform = this.transform;
    if (!transform) return;
    this.commitTransform();
    this.patch(transform.surface, { locked: true });
  }

  /**
   * Makes the white background of a layer transparent, as one undo step.
   * Resolves to false when the layer has no white to remove.
   */
  async removeWhite(id: string): Promise<boolean | 'locked' | 'busy'> {
    if (this.transform || this.restoring > 0) return 'busy';
    const layer = locate(this.doc, id)?.node;
    if (!layer || layer.kind !== 'layer') return false;
    if (layer.locked) return 'locked';
    await this.idle;
    const store = this.stores.get(id);
    if (!store) return false;
    const changes: TileChange[] = [];
    for (const [index, before] of [...store.entries()]) {
      const raw = before.rawNow;
      if (!raw) continue;
      const pixels = raw.slice();
      if (!whiteToAlpha(pixels, store.premultiplied)) continue;
      const after = isBlank(pixels) ? null : new TileRef(pixels);
      this.renderer.writeTile(id, index, after ? pixels : null);
      store.set(index, after);
      changes.push({ surface: id, index, before, after });
    }
    if (changes.length === 0) return false;
    this.touch(id);
    this.options.onRepaint();
    this.enqueue(() => this.history.push({ changes }));
    return true;
  }

  /**
   * Starts trying out a colour adjustment or blur on the active layer.
   * Nothing is kept until `commitAdjust`; painting waits meanwhile.
   */
  async beginAdjust(): Promise<'ok' | 'empty' | 'locked' | 'hidden' | 'group' | 'busy'> {
    if (this.transform || this.adjusting || this.restoring > 0 || this.working > 0) return 'busy';
    const block = paintBlock(this.doc, this.doc.activeId);
    if (block) return block;
    this.working++;
    await this.idle;
    const surface = activeLayer(this.doc)!.id;
    const originals = new Map<number, Uint8Array>();
    for (const [index, ref] of this.stores.get(surface)?.entries() ?? []) {
      if (ref.rawNow) originals.set(index, ref.rawNow);
    }
    const paint = this.stores.get(surface)?.contentBounds();
    if (originals.size === 0 || !paint) {
      this.working--;
      return 'empty';
    }
    this.adjusting = { surface, originals, shown: new Map(), paint };
    return 'ok';
  }

  /** Shows the layer as it would look with the adjustment; within the selection when there is one. */
  previewAdjust(adjustment: Adjustment, blurRadius: number): void {
    const job = this.adjusting;
    const store = job && this.stores.get(job.surface);
    if (!job || !store) return;
    const { grid } = this;
    const premultiplied = store.premultiplied;
    const next = new Map<number, Uint8Array | null>();
    const radius = Math.max(0, Math.round(blurRadius));
    if (radius > 0) {
      // Blur needs neighbours across tile borders: work on one block that
      // holds the paint plus the distance the blur can spread it.
      const reach = blurReach(radius);
      const paint = job.paint;
      const x0 = Math.max(0, paint.x - reach);
      const y0 = Math.max(0, paint.y - reach);
      const x1 = Math.min(grid.width, paint.x + paint.w + reach);
      const y1 = Math.min(grid.height, paint.y + paint.h + reach);
      const w = x1 - x0;
      const h = y1 - y0;
      const block = new Uint8Array(w * h * 4);
      const tiles = new Set<number>();
      grid.addTilesInBox(x0, y0, x1 - 1, y1 - 1, tiles);
      const each = (index: number, row: (blockAt: number, tileAt: number, bytes: number) => void): void => {
        const r = grid.rect(index);
        const cx0 = Math.max(r.x, x0);
        const cx1 = Math.min(r.x + r.w, x1);
        for (let y = Math.max(r.y, y0); y < Math.min(r.y + r.h, y1); y++) {
          row(((y - y0) * w + (cx0 - x0)) * 4, ((y - r.y) * r.w + (cx0 - r.x)) * 4, (cx1 - cx0) * 4);
        }
      };
      for (const [index, raw] of job.originals) each(index, (b, t, n) => block.set(raw.subarray(t, t + n), b));
      blurPixels(block, w, h, premultiplied, radius);
      if (!isNeutral(adjustment)) adjustColors(block, block, premultiplied, adjustment);
      for (const index of tiles) {
        const r = grid.rect(index);
        // Parts of an edge tile outside the block keep what they had.
        const pixels = job.originals.get(index)?.slice() ?? new Uint8Array(r.w * r.h * 4);
        each(index, (b, t, n) => pixels.set(block.subarray(b, b + n), t));
        next.set(index, pixels);
      }
    } else {
      for (const [index, raw] of job.originals) {
        const pixels = new Uint8Array(raw.length);
        adjustColors(raw, pixels, premultiplied, adjustment);
        next.set(index, pixels);
      }
    }
    const selection = this.selection;
    for (const [index, pixels] of next) {
      if (!pixels) continue;
      if (selection) {
        const r = grid.rect(index);
        const mask = new Uint8Array(r.w * r.h);
        for (let y = 0; y < r.h; y++) mask.set(selection.subarray((r.y + y) * grid.width + r.x, (r.y + y) * grid.width + r.x + r.w), y * r.w);
        keepInside(pixels, job.originals.get(index) ?? null, mask);
      }
      if (isBlank(pixels)) next.set(index, null);
    }
    // Tiles the last preview touched and this one does not go back to the original.
    for (const index of job.shown.keys()) if (!next.has(index)) next.set(index, job.originals.get(index) ?? null);
    for (const [index, pixels] of next) this.renderer.writeTile(job.surface, index, pixels);
    job.shown = next;
    this.options.onRepaint();
  }

  /** Keeps the adjustment on show as one undo step. */
  commitAdjust(): void {
    const job = this.adjusting;
    const store = job && this.stores.get(job.surface);
    if (!job || !store) return;
    this.adjusting = null;
    this.working--;
    const changes: TileChange[] = [];
    for (const [index, pixels] of job.shown) {
      const before = store.get(index);
      if (pixels === (job.originals.get(index) ?? null)) continue;
      const after = pixels ? new TileRef(pixels) : null;
      store.set(index, after);
      changes.push({ surface: job.surface, index, before, after });
    }
    if (changes.length === 0) return this.publish();
    this.touch(job.surface);
    this.enqueue(() => this.history.push({ changes }));
  }

  /** Puts the layer back as it was. */
  cancelAdjust(): void {
    const job = this.adjusting;
    if (!job) return;
    this.adjusting = null;
    this.working--;
    for (const index of job.shown.keys()) this.renderer.writeTile(job.surface, index, job.originals.get(index) ?? null);
    this.options.onRepaint();
    this.publish();
  }

  /**
   * Removes what is being transformed: the selected part of the layer, or
   * the whole layer when nothing is selected (the last layer is emptied
   * rather than removed).
   */
  deleteTransformed(): void {
    const transform = this.transform;
    if (!transform) return;
    const partial = this.selection !== null;
    this.cancelTransform();
    if (partial) {
      this.eraseSelection();
      this.setSelection(null);
    } else if (!this.remove(transform.surface)) this.clear(transform.surface);
  }

  /** One frame as a finished picture, without onion skin. */
  framePicture(frame: number): Promise<Uint8Array> {
    return this.readWith(compositePlan(frameView(this.doc, frame, 0)));
  }

  private touch(surface: string): void {
    this.pixelVersions[surface] = (this.pixelVersions[surface] ?? 0) + 1;
  }

  /** Creates and deletes renderer surfaces and tile stores to match the document. */
  private syncSurfaces(): void {
    const wanted = new Set(surfaceIds(this.doc));
    for (const id of wanted) {
      if (!this.renderer.hasSurface(id)) this.renderer.createSurface(id);
      if (!this.stores.has(id)) this.stores.set(id, this.newStore(id));
    }
    for (const id of [...this.stores.keys()]) {
      if (wanted.has(id)) continue;
      // History may still reference these tiles; only the live copies go.
      const store = this.stores.get(id)!;
      for (const [index] of [...store.entries()]) store.set(index, null);
      this.stores.delete(id);
      this.renderer.deleteSurface(id);
      delete this.pixelVersions[id];
    }
  }

  private enqueue(task: () => Promise<void> | void): void {
    this.queue = this.queue
      .then(task)
      .catch((err) => console.warn('Painter task failed:', err))
      .then(() => {
        this.publish();
        if (this.docDirty || this.dirty.size > 0) this.options.onChange?.();
      });
  }

  // ---- painting ----------------------------------------------------------

  /** Where a stroke started now would go. */
  strokeTarget(): StrokeTarget {
    if (this.transform) return { ok: false, reason: 'transform' };
    if (this.restoring > 0 || this.working > 0 || this.preview !== null) return { ok: false, reason: 'busy' };
    const block = paintBlock(this.doc, this.doc.activeId);
    if (block) return { ok: false, reason: block };
    const layer = activeLayer(this.doc)!;
    const onMask = this.doc.editingMask && layer.mask !== null;
    return {
      ok: true,
      surface: onMask ? maskSurface(layer.id) : layer.id,
      alphaLock: !onMask && layer.alphaLock,
      onMask,
    };
  }

  /** Colour of a surface as it was before the stroke in progress. */
  sampler(surface: string): (x: number, y: number, radius: number) => CanvasColor {
    return (x, y, radius) => this.stores.get(surface)?.sample(x, y, radius) ?? { r: 0, g: 0, b: 0, a: 0 };
  }

  /** Reads back `indices` of `surface` and returns the resulting tile changes, updating the store. */
  private async capture(surface: string, pending: Promise<Map<number, Uint8Array>>): Promise<TileChange[]> {
    const tiles = await pending;
    const store = this.stores.get(surface);
    const changes: TileChange[] = [];
    if (!store) return changes;
    for (const [index, pixels] of tiles) {
      const before = store.get(index);
      const after = isBlank(pixels) ? null : new TileRef(pixels);
      if (!before && !after) continue;
      store.set(index, after);
      changes.push({ surface, index, before, after });
    }
    if (changes.length > 0) this.touch(surface);
    return changes;
  }

  private read(surface: string, indices: Iterable<number>): Promise<Map<number, Uint8Array>> {
    const pending = this.renderer.readTiles(surface, [...indices]);
    // Avoid an unhandled rejection if the read fails before its turn in the queue.
    pending.catch(() => undefined);
    return pending;
  }

  /** Records a stroke the renderer has just merged into `surface`. */
  commitStroke(surface: string, touched: ReadonlySet<number>, doc?: { docBefore: DocState; docAfter: DocState }): void {
    if (touched.size === 0) return;
    const pending = this.read(surface, touched);
    this.enqueue(async () => {
      this.history.push({ changes: await this.capture(surface, pending), ...doc });
    });
  }

  /**
   * The topmost visible text layer whose block lies under a point. The whole
   * block counts, not only the letters, so a touch between letters still finds it.
   */
  textAt(point: Point): { id: string; locked: boolean } | null {
    const inside = (q: readonly Point[]): boolean => {
      let sign = 0;
      for (let i = 0; i < 4; i++) {
        const a = q[i]!;
        const b = q[(i + 1) % 4]!;
        const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
        if (cross === 0) continue;
        if (sign !== 0 && Math.sign(cross) !== sign) return false;
        sign = Math.sign(cross);
      }
      return true;
    };
    const shown = this.doc.animation ? frameView(this.doc, currentFrame(this.doc), 0) : this.doc;
    for (let i = shown.nodes.length - 1; i >= 0; i--) {
      const node = shown.nodes[i]!;
      if (!node.visible) continue;
      const layers = node.kind === 'layer' ? [node] : [...node.children].reverse();
      for (const layer of layers) {
        if (layer.visible && layer.text && inside(layer.text.quad)) return { id: layer.id, locked: layer.locked || (node.kind === 'group' && node.locked) };
      }
    }
    return null;
  }

  /** The text a layer was set from, while it can still be typed again. */
  textOf(id: string): TextSource | null {
    const node = locate(this.doc, id)?.node;
    return node?.kind === 'layer' ? (node.text ?? null) : null;
  }

  /**
   * Redraws a text layer from retyped text: everything on the layer is
   * replaced by `pixels` (document-sized, premultiplied), as one undo step.
   */
  replaceText(id: string, name: string, pixels: Uint8Array, box: { x: number; y: number; w: number; h: number }, text: TextSource): 'ok' | 'locked' | 'busy' | 'gone' {
    if (this.transform || this.adjusting || this.restoring > 0 || this.working > 0) return 'busy';
    const layer = locate(this.doc, id)?.node;
    if (!layer || layer.kind !== 'layer') return 'gone';
    if (paintBlock(this.doc, id) === 'locked') return 'locked';
    this.setSelection(null);
    const docBefore = this.doc;
    const docAfter = patchNode(setLayerText(this.doc, id, text), id, { name });
    const touched = new Set<number>();
    for (const [index] of this.stores.get(id)?.entries() ?? []) touched.add(index);
    this.grid.addTilesInBox(box.x, box.y, box.x + box.w - 1, box.y + box.h - 1, touched);
    this.renderer.clearSurface(id);
    this.renderer.loadStroke(
      { target: id, mode: 'paint', alphaLock: false, opacity: 1, shape: 'round', hardness: 1, grain: 'none', grainScale: 256, grainStrength: 0 },
      pixels,
    );
    this.renderer.commitStroke();
    this.setDoc(docAfter);
    this.commitStroke(id, touched, { docBefore, docAfter });
    return 'ok';
  }

  // ---- undo / redo -------------------------------------------------------

  private async apply(entry: HistoryEntry<DocState>, side: 'before' | 'after'): Promise<void> {
    const pixels = await Promise.all(entry.changes.map((c) => c[side]?.raw(this.codec) ?? null));
    const doc = side === 'before' ? entry.docBefore : entry.docAfter;
    if (doc) {
      // Surfaces the target state needs must exist before their tiles are written.
      this.doc = doc;
      for (const id of surfaceIds(doc)) {
        if (!this.renderer.hasSurface(id)) this.renderer.createSurface(id);
        if (!this.stores.has(id)) this.stores.set(id, this.newStore(id));
      }
    }
    entry.changes.forEach((change, i) => {
      const store = this.stores.get(change.surface);
      if (!store) return;
      this.renderer.writeTile(change.surface, change.index, pixels[i] ?? null);
      store.set(change.index, change[side]);
      this.touch(change.surface);
    });
    if (doc) {
      this.syncSurfaces();
      this.setDoc(doc);
    }
    this.options.onRepaint();
  }

  private step(direction: 'undo' | 'redo'): void {
    // History cannot move while pixels are lifted out of a layer or an adjustment is being tried.
    if (this.transform || this.adjusting) return;
    this.restoring++;
    this.enqueue(async () => {
      try {
        const entry = direction === 'undo' ? this.history.undo() : this.history.redo();
        if (entry) await this.apply(entry, direction === 'undo' ? 'before' : 'after');
      } finally {
        this.restoring--;
      }
    });
  }

  undo(): void {
    this.step('undo');
  }

  redo(): void {
    this.step('redo');
  }

  // ---- layer tree --------------------------------------------------------

  /** Applies a structural change with no pixel changes as one undo step. */
  private restructure(next: DocState): void {
    if (next === this.doc) return;
    const docBefore = this.doc;
    this.doc = next;
    this.syncSurfaces();
    this.setDoc(next);
    this.enqueue(() => this.history.push({ changes: [], docBefore, docAfter: next }));
  }

  /** Every non-empty tile of the given surfaces, as changes to empty. */
  private tilesToEmpty(surfaces: readonly string[]): TileChange[] {
    const changes: TileChange[] = [];
    for (const surface of surfaces) {
      for (const [index, before] of this.stores.get(surface)?.entries() ?? []) {
        changes.push({ surface, index, before, after: null });
      }
    }
    return changes;
  }

  addLayer(name: string): boolean {
    if (!this.hasRoom) return false;
    this.restructure(addLayer(this.doc, name));
    return true;
  }

  addGroup(name: string): void {
    this.restructure(addGroup(this.doc, name));
  }

  selectNode(id: string, editingMask = false): void {
    // Selection is not an undoable action.
    const next = setActive(this.doc, id, editingMask);
    if (next.activeId !== this.doc.activeId || next.editingMask !== this.doc.editingMask) this.setDoc(next);
  }

  move(id: string, parentId: string | null, index: number): void {
    this.restructure(moveNode(this.doc, id, parentId, index));
  }

  ungroup(id: string): void {
    this.restructure(ungroup(this.doc, id));
  }

  setMaskEnabled(id: string, enabled: boolean): void {
    this.restructure(setMaskEnabled(this.doc, id, enabled));
  }

  /**
   * Changes node properties. While `live` (a slider being dragged) the change
   * shows at once but is not recorded; the final call records the whole drag
   * as one undo step.
   */
  patch(id: string, patch: NodePatch, live = false): void {
    this.patchStart ??= this.doc;
    this.setDoc(patchNode(this.doc, id, patch));
    if (live) return;
    const docBefore = this.patchStart;
    const docAfter = this.doc;
    this.patchStart = null;
    this.enqueue(() => this.history.push({ changes: [], docBefore, docAfter }));
  }

  /** Removes a node; its pixels stay in the history so the removal can be undone. */
  remove(id: string): boolean {
    const next = removeNode(this.doc, id);
    if (next === this.doc) return false;
    const docBefore = this.doc;
    const kept = new Set(surfaceIds(next));
    const gone = surfaceIds(docBefore).filter((s) => !kept.has(s));
    this.enqueue(() => {
      const changes = this.tilesToEmpty(gone);
      this.doc = next;
      this.syncSurfaces();
      this.setDoc(next);
      this.history.push({ changes, docBefore, docAfter: next });
    });
    return true;
  }

  /** Copies tiles of `from` into the new surface `to`; returns the changes. */
  private copyTiles(from: string, to: string): TileChange[] {
    const changes: TileChange[] = [];
    const target = this.stores.get(to);
    for (const [index, ref] of this.stores.get(from)?.entries() ?? []) {
      const raw = ref.rawNow;
      if (!raw || !target) continue;
      const after = new TileRef(raw.slice());
      this.renderer.writeTile(to, index, raw);
      target.set(index, after);
      changes.push({ surface: to, index, before: null, after });
    }
    if (changes.length > 0) this.touch(to);
    return changes;
  }

  duplicate(id: string, name: string): boolean {
    const source = locate(this.doc, id)?.node;
    if (!source || source.kind !== 'layer') return false;
    const needed = source.mask ? 2 : 1;
    if (surfaceIds(this.doc).length + needed > this.budget.maxSurfaces) return false;
    this.enqueue(() => {
      const docBefore = this.doc;
      const next = duplicateLayer(docBefore, id, name);
      if (next === docBefore) return;
      this.doc = next;
      this.syncSurfaces();
      const changes = this.copyTiles(id, next.activeId);
      if (source.mask) changes.push(...this.copyTiles(maskSurface(id), maskSurface(next.activeId)));
      this.setDoc(next);
      this.history.push({ changes, docBefore, docAfter: next });
    });
    return true;
  }

  addMask(id: string): boolean {
    if (!this.hasRoom) return false;
    this.restructure(addMask(this.doc, id));
    return true;
  }

  removeMask(id: string): void {
    const next = removeMask(this.doc, id);
    if (next === this.doc) return;
    const docBefore = this.doc;
    this.enqueue(() => {
      const changes = this.tilesToEmpty([maskSurface(id)]);
      this.doc = next;
      this.syncSurfaces();
      this.setDoc(next);
      this.history.push({ changes, docBefore, docAfter: next });
    });
  }

  /** Erases the pixels of a layer (or of its mask while the mask is being edited). */
  clear(id: string): void {
    const layer = locate(this.doc, id)?.node;
    if (!layer || layer.kind !== 'layer') return;
    const surface = this.doc.editingMask && this.doc.activeId === id && layer.mask ? maskSurface(id) : id;
    this.renderer.clearSurface(surface);
    this.options.onRepaint();
    this.enqueue(() => {
      const changes = this.tilesToEmpty([surface]);
      const store = this.stores.get(surface);
      for (const change of changes) store?.set(change.index, null);
      if (changes.length > 0) this.touch(surface);
      this.history.push({ changes });
    });
  }

  /**
   * Merges a layer into the one beneath it: the upper layer is drawn onto
   * the lower layer's pixels with its own opacity, blend mode and mask, and
   * is then removed. The lower layer keeps its own settings.
   */
  mergeDown(id: string): boolean {
    const upper = locate(this.doc, id)?.node;
    const lower = layerBelow(this.doc, id);
    if (!upper || upper.kind !== 'layer' || !lower || lower.locked) return false;
    const docBefore = this.doc;
    const ops: CompositeOp[] = [
      { type: 'layer', surface: lower.id, mask: null, clip: null, opacity: 1, blend: 'normal' },
      {
        type: 'layer',
        surface: upper.id,
        mask: upper.mask?.enabled ? maskSurface(upper.id) : null,
        clip: null,
        opacity: upper.opacity,
        blend: upper.blend,
      },
    ];
    this.renderer.flatten(ops, lower.id);
    // The merged layer is no longer only text.
    const next = setLayerText(setActive(removeNode(docBefore, id), lower.id), lower.id, null);
    // Every tile either layer had paint on may have changed.
    const touched = new Set<number>();
    for (const surface of [lower.id, upper.id]) {
      for (const [index] of this.stores.get(surface)?.entries() ?? []) touched.add(index);
    }
    const pending = touched.size > 0 ? this.read(lower.id, touched) : Promise.resolve(new Map<number, Uint8Array>());
    const gone = surfaceIds(docBefore).filter((s) => s === upper.id || s === maskSurface(upper.id));
    // Show the merged result at once; the upper layer's surface goes when the bookkeeping runs.
    this.doc = next;
    this.plan = this.planFor(next);
    this.planRevision++;
    this.publish();
    this.options.onRepaint();
    this.enqueue(async () => {
      const changes = await this.capture(lower.id, pending);
      changes.push(...this.tilesToEmpty(gone));
      this.syncSurfaces();
      this.history.push({ changes, docBefore, docAfter: next });
    });
    return true;
  }

  // ---- selection ----------------------------------------------------------

  private setSelection(mask: Uint8Array | null): void {
    this.selection = mask;
    this.renderer.setSelection(mask);
    this.publish();
    this.options.onRepaint();
  }

  /** Combines a rasterised shape with the selection. */
  select(shape: Uint8Array, mode: CombineMode): void {
    this.setSelection(combine(this.selection, shape, mode));
  }

  deselect(): void {
    if (this.selection) this.setSelection(null);
  }

  invertSelection(): void {
    this.setSelection(invert(this.selection, this.grid.width * this.grid.height));
  }

  featherSelection(radius: number): void {
    if (this.selection) this.setSelection(feather(this.selection, this.grid.width, this.grid.height, radius));
  }

  private referencePixels(reference: FillReference, surface: string): Promise<Uint8Array> {
    return reference === 'all'
      ? this.readClean()
      : this.renderer.readSurface(surface);
  }

  /** Magic wand: selects the connected area of similar colour around a point. */
  async selectByColor(point: Point, options: FloodOptions, reference: FillReference, mode: CombineMode): Promise<void> {
    const layer = activeLayer(this.doc);
    if (!layer) return;
    this.working++;
    try {
      const pixels = await this.referencePixels(reference, layer.id);
      const mask = await this.options.flood(pixels, this.grid.width, this.grid.height, point.x, point.y, options, false);
      if (mask) this.select(mask, mode);
    } finally {
      this.working--;
    }
  }

  // ---- fill, gradient ------------------------------------------------------

  /** Style for an image laid onto the stroke target as if painted in one go. */
  private flatStyle(target: Extract<StrokeTarget, { ok: true }>, mode: 'paint' | 'erase', opacity: number): StrokeStyle {
    return {
      target: target.surface,
      mode,
      alphaLock: target.alphaLock,
      opacity,
      shape: 'round',
      hardness: 1,
      grain: 'none',
      grainScale: 256,
      grainStrength: 0,
    };
  }

  /** Lays prepared pixels onto the target and records the affected tiles. */
  private stamp(style: StrokeStyle, pixels: Uint8Array, box: { x: number; y: number; w: number; h: number }): void {
    this.renderer.loadStroke(style, pixels);
    this.renderer.commitStroke();
    const touched = new Set<number>();
    this.grid.addTilesInBox(box.x, box.y, box.x + box.w - 1, box.y + box.h - 1, touched);
    this.options.onRepaint();
    this.commitStroke(style.target, touched);
  }

  /**
   * Flood fill at a point with the given colour. Resolves to false when
   * there was nothing to fill (outside the canvas or blocked).
   */
  async fill(
    point: Point,
    color: Rgb,
    opacity: number,
    options: FloodOptions,
    reference: FillReference,
  ): Promise<StrokeTarget> {
    const target = this.strokeTarget();
    if (!target.ok) return target;
    this.working++;
    try {
      const pixels = await this.referencePixels(target.onMask ? 'layer' : reference, target.surface);
      // Reaching under outlines only makes sense when they sit on other layers.
      const expand = reference === 'all' && !target.onMask;
      const mask = await this.options.flood(pixels, this.grid.width, this.grid.height, point.x, point.y, { ...options, within: this.selection }, expand);
      const box = mask && maskBounds(mask, this.grid.width, this.grid.height);
      if (mask && box) {
        this.stamp(this.flatStyle(target, 'paint', opacity), coverageToPixels(mask, target.onMask ? [1, 1, 1] : color), box);
      }
    } finally {
      this.working--;
    }
    return target;
  }

  /**
   * Puts prepared pixels (document sized, premultiplied) on a new layer above
   * the active one, as a single undo step. The selection is dropped so it
   * cannot crop the result. Resolves once the layer's content is recorded.
   */
  async addImageLayer(
    name: string,
    pixels: Uint8Array,
    box: { x: number; y: number; w: number; h: number },
    text?: TextSource,
  ): Promise<'ok' | 'full' | 'busy'> {
    if (this.transform || this.restoring > 0 || this.working > 0) return 'busy';
    if (!this.hasRoom) return 'full';
    this.setSelection(null);
    const docBefore = this.doc;
    const added = addLayer(this.doc, name);
    const next = text ? setLayerText(added, added.activeId, text) : added;
    this.doc = next;
    this.syncSurfaces();
    this.setDoc(next);
    const surface = next.activeId;
    this.renderer.loadStroke(
      { target: surface, mode: 'paint', alphaLock: false, opacity: 1, shape: 'round', hardness: 1, grain: 'none', grainScale: 256, grainStrength: 0 },
      pixels,
    );
    this.renderer.commitStroke();
    const touched = new Set<number>();
    this.grid.addTilesInBox(box.x, box.y, box.x + box.w - 1, box.y + box.h - 1, touched);
    this.options.onRepaint();
    const pending = this.read(surface, touched);
    this.working++;
    await new Promise<void>((resolve) => {
      this.enqueue(async () => {
        try {
          this.history.push({ changes: await this.capture(surface, pending), docBefore, docAfter: next });
        } finally {
          this.working--;
          resolve();
        }
      });
    });
    return 'ok';
  }

  /** True when the point may be painted: inside the selection, or anywhere when nothing is selected. */
  selectionCovers(point: Point): boolean {
    if (!this.selection) return true;
    const x = Math.floor(point.x);
    const y = Math.floor(point.y);
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return false;
    return this.selection[y * this.grid.width + x]! > 0;
  }

  /** Draws a gradient across the target (limited to the selection when there is one). */
  gradient(a: Point, b: Point, kind: GradientKind, from: Rgb, to: Rgb | null, opacity: number): StrokeTarget {
    const target = this.strokeTarget();
    if (!target.ok) return target;
    const { width, height } = this.grid;
    const pixels = gradientPixels(width, height, a, b, kind, from, to);
    this.stamp(this.flatStyle(target, 'paint', opacity), pixels, { x: 0, y: 0, w: width, h: height });
    return target;
  }

  /** Paints a flat colour through a mask (0..255 per document pixel), as one undo step. */
  fillMask(mask: Uint8Array, color: Rgb, opacity: number): StrokeTarget {
    const target = this.strokeTarget();
    if (!target.ok) return target;
    const { width, height } = this.grid;
    const box = maskBounds(mask, width, height);
    if (!box) return target;
    const pixels = new Uint8Array(width * height * 4);
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        const m = mask[y * width + x]!;
        if (m === 0) continue;
        const i = (y * width + x) * 4;
        pixels[i] = Math.round(color[0] * m);
        pixels[i + 1] = Math.round(color[1] * m);
        pixels[i + 2] = Math.round(color[2] * m);
        pixels[i + 3] = m;
      }
    }
    this.stamp(this.flatStyle(target, 'paint', opacity), pixels, box);
    return target;
  }

  /** Erases what is inside the selection on the target. */
  eraseSelection(): StrokeTarget {
    const target = this.strokeTarget();
    if (!target.ok || !this.selection) return target;
    const { width, height } = this.grid;
    const box = maskBounds(this.selection, width, height);
    if (box) {
      const style = { ...this.flatStyle(target, 'erase', 1), alphaLock: false };
      this.stamp(style, new Uint8Array(width * height * 4).fill(255), box);
    }
    return target;
  }

  /** Composited colour under a document point, as seen on the paper. */
  pickColor(point: Point): Rgb | null {
    return this.renderer.pickColor(point.x, point.y, this.plan, this.planRevision);
  }

  // ---- transform -----------------------------------------------------------

  /**
   * Lifts the selected part of the active layer (all of it when nothing is
   * selected) for repositioning. Returns why it could not, if so.
   */
  beginTransform(together: readonly string[] = []): 'ok' | 'empty' | 'locked' | 'hidden' | 'group' | 'busy' {
    if (this.transform || this.restoring > 0 || this.working > 0) return 'busy';
    const block = paintBlock(this.doc, this.doc.activeId);
    if (block) return block;
    const layer = activeLayer(this.doc)!;
    const content = this.stores.get(layer.id)?.contentBounds();
    if (!content) return 'empty';
    let source = content;
    if (this.selection) {
      const sel = maskBounds(this.selection, this.grid.width, this.grid.height);
      if (!sel) return 'empty';
      const x0 = Math.max(content.x, sel.x);
      const y0 = Math.max(content.y, sel.y);
      const x1 = Math.min(content.x + content.w, sel.x + sel.w);
      const y1 = Math.min(content.y + content.h, sel.y + sel.h);
      if (x1 <= x0 || y1 <= y0) return 'empty';
      source = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    // Whole layers held along with this one: usable, painted, and not the same layer twice.
    const companions: string[] = [];
    if (!this.selection) {
      for (const id of together) {
        if (companions.length >= Painter.MAX_HELD - 1) break;
        const other = locate(this.doc, id)?.node;
        const paint = this.stores.get(id)?.contentBounds();
        if (id === layer.id || companions.includes(id) || other?.kind !== 'layer' || paintBlock(this.doc, id) || !paint) continue;
        companions.push(id);
        // One frame round everything held.
        const x0 = Math.min(source.x, paint.x);
        const y0 = Math.min(source.y, paint.y);
        const x1 = Math.max(source.x + source.w, paint.x + paint.w);
        const y1 = Math.max(source.y + source.h, paint.y + paint.h);
        source = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
    }
    this.renderer.beginFloat(layer.id);
    this.transform = { surface: layer.id, source, quad: rectQuad(source.x, source.y, source.w, source.h), companions };
    this.floatDirty = true;
    this.flushFloat();
    this.publish();
    this.options.onRepaint();
    return 'ok';
  }

  setTransformQuad(quad: Quad): void {
    if (!this.transform) return;
    this.transform = { ...this.transform, quad };
    this.floatDirty = true;
    this.statePending = true;
    this.options.onRepaint();
  }

  private flushFloat(): void {
    if (!this.floatDirty) return;
    this.floatDirty = false;
    const held = this.transform;
    if (!held) return;
    this.renderer.setFloat(held.source, held.quad);
    for (const surface of held.companions) this.renderer.setCompanion(surface, held.source, held.quad);
  }

  cancelTransform(): void {
    if (!this.transform) return;
    this.floatDirty = false;
    this.renderer.cancelFloat();
    this.transform = null;
    this.publish();
    this.options.onRepaint();
  }

  commitTransform(): void {
    const transform = this.transform;
    if (!transform) return;
    // Applied without moving anything: nothing to record.
    const original = rectQuad(transform.source.x, transform.source.y, transform.source.w, transform.source.h);
    if (transform.quad.every((p, i) => p.x === original[i]!.x && p.y === original[i]!.y)) return this.cancelTransform();
    this.flushFloat();
    this.renderer.commitFloat();
    this.transform = null;
    // Where the pixels were, and where they are now, for every layer that moved.
    const box = quadBounds(transform.quad);
    const moved = [transform.surface, ...transform.companions];
    const reads = moved.map((surface) => {
      const touched = new Set<number>();
      for (const [index] of this.stores.get(surface)?.entries() ?? []) touched.add(index);
      this.grid.addTilesInBox(box.x0 - 1, box.y0 - 1, box.x1 + 1, box.y1 + 1, touched);
      return { surface, pending: this.read(surface, touched) };
    });
    // The selection described the old position; it no longer applies.
    this.selection = null;
    this.renderer.setSelection(null);
    this.publish();
    this.options.onRepaint();
    // A text layer's block moves with its pixels; a bend ends its editability.
    const docBefore = this.doc;
    let docAfter = docBefore;
    for (const surface of moved) {
      const layer = locate(docAfter, surface)?.node;
      if (layer?.kind === 'layer' && layer.text) docAfter = setLayerText(docAfter, layer.id, movedText(layer.text, transform.source, transform.quad));
    }
    if (docAfter !== docBefore) this.setDoc(docAfter);
    // One undo step for the whole move.
    this.enqueue(async () => {
      const changes: TileChange[] = [];
      for (const { surface, pending } of reads) changes.push(...(await this.capture(surface, pending)));
      this.history.push(docAfter !== docBefore ? { changes, docBefore, docAfter } : { changes });
    });
  }

  /** Recreates every surface from the CPU copy after the renderer lost its context. */
  restoreSurfaces(): void {
    this.enqueue(() => {
      for (const [surface, store] of this.stores) {
        this.renderer.createSurface(surface);
        for (const [index, ref] of store.entries()) this.renderer.writeTile(surface, index, ref.rawNow);
      }
      this.options.onRepaint();
    });
  }

  /** Number of layers, for naming new ones. */
  get layerCount(): number {
    return allLayers(this.doc).length;
  }
}
