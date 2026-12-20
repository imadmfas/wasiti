import type { CanvasColor } from '../core/brush/mixing';
import { compositePlan, type CompositeOp } from '../core/document/composite';
import { layerBudget, type LayerBudget } from '../core/document/limits';
import {
  activeLayer,
  addGroup,
  addLayer,
  addMask,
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
} from '../core/document/model';
import { isBlank, TileGrid } from '../core/tiles/tile-grid';
import { TileStore } from '../core/tiles/tile-store';
import { History, type HistoryEntry, type TileChange } from '../core/undo/history';
import { TileRef, type TileCodec } from '../core/undo/tile-ref';
import type { Renderer } from '../render/renderer';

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
}

/** Where the next stroke would land, or why it cannot. */
export type StrokeTarget =
  | { ok: true; surface: string; alphaLock: boolean; onMask: boolean }
  | { ok: false; reason: 'locked' | 'hidden' | 'group' | 'busy' };

export interface PainterOptions {
  tileSize: number;
  codec: TileCodec | null;
  deviceMemoryGb: number | undefined;
  firstLayerName: string;
  onState: (state: PainterState) => void;
  onRepaint: () => void;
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

  constructor(
    private readonly renderer: Renderer,
    private readonly options: PainterOptions,
  ) {
    this.grid = new TileGrid(renderer.docWidth, renderer.docHeight, options.tileSize);
    this.budget = layerBudget(renderer.docWidth, renderer.docHeight, options.deviceMemoryGb);
    this.history = new History<DocState>(MAX_UNDO_STEPS, options.codec);
    this.codec = options.codec ?? IDENTITY_CODEC;
    this.doc = createDocument(renderer.docWidth, renderer.docHeight, options.firstLayerName);
    this.syncSurfaces();
    this.setDoc(this.doc);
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
    };
  }

  /** Compositing plan and its revision, for the frame loop. */
  get frame(): { ops: CompositeOp[]; revision: number } {
    return { ops: this.plan, revision: this.planRevision };
  }

  /** True while undo or redo is rewriting the canvas; new strokes must wait. */
  get blocked(): boolean {
    return this.restoring > 0;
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
    this.doc = doc;
    this.plan = compositePlan(doc);
    this.planRevision++;
    this.publish();
    this.options.onRepaint();
  }

  private touch(surface: string): void {
    this.pixelVersions[surface] = (this.pixelVersions[surface] ?? 0) + 1;
  }

  /** Creates and deletes renderer surfaces and tile stores to match the document. */
  private syncSurfaces(): void {
    const wanted = new Set(surfaceIds(this.doc));
    for (const id of wanted) {
      if (!this.renderer.hasSurface(id)) this.renderer.createSurface(id);
      if (!this.stores.has(id)) this.stores.set(id, new TileStore(this.grid, this.renderer.premultipliedTiles));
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
      .then(() => this.publish());
  }

  // ---- painting ----------------------------------------------------------

  /** Where a stroke started now would go. */
  strokeTarget(): StrokeTarget {
    if (this.restoring > 0) return { ok: false, reason: 'busy' };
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
  commitStroke(surface: string, touched: ReadonlySet<number>): void {
    if (touched.size === 0) return;
    const pending = this.read(surface, touched);
    this.enqueue(async () => {
      this.history.push({ changes: await this.capture(surface, pending) });
    });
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
        if (!this.stores.has(id)) this.stores.set(id, new TileStore(this.grid, this.renderer.premultipliedTiles));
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

  select(id: string, editingMask = false): void {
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
    const next = setActive(removeNode(docBefore, id), lower.id);
    // Every tile either layer had paint on may have changed.
    const touched = new Set<number>();
    for (const surface of [lower.id, upper.id]) {
      for (const [index] of this.stores.get(surface)?.entries() ?? []) touched.add(index);
    }
    const pending = touched.size > 0 ? this.read(lower.id, touched) : Promise.resolve(new Map<number, Uint8Array>());
    const gone = surfaceIds(docBefore).filter((s) => s === upper.id || s === maskSurface(upper.id));
    // Show the merged result at once; the upper layer's surface goes when the bookkeeping runs.
    this.doc = next;
    this.plan = compositePlan(next);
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
