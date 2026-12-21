import { roundShape, SHAPE_SIZE } from '../../core/brush/shapes';
import type { Stamp } from '../../core/brush/types';
import type { CompositeOp } from '../../core/document/composite';
import type { BlendMode } from '../../core/document/model';
import { TileGrid } from '../../core/tiles/tile-grid';
import type { Quad } from '../../core/transform/homography';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, RendererInit, Rgb, StrokeStyle } from '../renderer';

interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

const COMPOSITE: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  'soft-light': 'soft-light',
  add: 'lighter',
  darken: 'darken',
  lighten: 'lighten',
  color: 'color',
  luminosity: 'luminosity',
};

const css = (c: Rgb): string =>
  `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

function makeSurface(width: number, height: number): Surface {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return { canvas, ctx };
}

/**
 * Fallback backend for devices without WebGL2. It keeps the same stroke
 * model as the WebGL2 backend (layer + stroke buffer + preview buffer) and
 * supports dab shapes, per-dab colour, erasing, layers, masks, clipping,
 * groups and the blend modes through the browser's own compositing. Grain
 * textures are not applied here; that is the stated limit of this mode.
 */
export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d' as const;
  readonly premultipliedTiles = false;
  /** A 2D canvas can only draw images through affine transforms. */
  readonly supportsDistort = false;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly desynchronized: boolean;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly grid: TileGrid;
  private readonly surfaces = new Map<string, Surface>();
  private readonly stroke: Surface;
  private readonly preview: Surface;
  /** The composited document; redrawn only when something changed. */
  private readonly picture: Surface;
  /** One layer with its stroke, mask and clip applied, ready to be blended. */
  private readonly scratch: Surface;
  /** Isolated contents of a group; allocated when first needed. */
  private groupBuffer: Surface | null = null;
  /** A mask with the live stroke applied; allocated when first needed. */
  private maskBuffer: Surface | null = null;
  /** Stroke and preview merged and limited to the selection; allocated when first needed. */
  private strokeBuffer: Surface | null = null;
  /** Selection coverage as alpha. */
  private selection: Surface | null = null;
  /** Dimming drawn outside the selection. */
  private selectionShade: Surface | null = null;
  private hasSelection = false;
  /** Copy of the lifted pixels while they are being repositioned. */
  private floatSource: Surface | null = null;
  private floatActive = false;
  /** Other layers moved along with the float: what each looks like for now. */
  private readonly companions = new Map<string, Surface>();
  private pictureKey = '';
  private contentRevision = 0;
  /** Shape coverage as an opaque-white image with alpha. */
  private readonly mask: Surface;
  /** The mask tinted with the current dab colour. */
  private readonly sprite: Surface;
  private spriteColor = -1;
  private style: StrokeStyle = {
    target: '',
    mode: 'paint',
    alphaLock: false,
    opacity: 1,
    shape: 'round',
    hardness: 0.8,
    grain: 'none',
    grainScale: 256,
    grainStrength: 0,
  };
  private strokeActive = false;
  private previewDirty = false;
  private dpr = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly init: RendererInit,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.docWidth = init.docWidth;
    this.docHeight = init.docHeight;
    this.grid = new TileGrid(init.docWidth, init.docHeight, init.tileSize);
    const attrs = ctx.getContextAttributes?.() as { desynchronized?: boolean } | undefined;
    this.desynchronized = Boolean(attrs?.desynchronized);
    this.picture = makeSurface(init.docWidth, init.docHeight);
    this.scratch = makeSurface(init.docWidth, init.docHeight);
    this.stroke = makeSurface(init.docWidth, init.docHeight);
    this.preview = makeSurface(init.docWidth, init.docHeight);
    this.mask = makeSurface(SHAPE_SIZE, SHAPE_SIZE);
    this.sprite = makeSurface(SHAPE_SIZE, SHAPE_SIZE);
  }

  onContextRestored(): void {
    // A 2D canvas keeps its bitmaps; there is no context loss to recover from.
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  private buildMask(): void {
    const coverage =
      this.style.shape === 'round' ? roundShape(this.style.hardness) : this.init.assets.shapes[this.style.shape];
    const image = this.mask.ctx.createImageData(SHAPE_SIZE, SHAPE_SIZE);
    for (let i = 0; i < coverage.length; i++) {
      image.data[i * 4] = 255;
      image.data[i * 4 + 1] = 255;
      image.data[i * 4 + 2] = 255;
      image.data[i * 4 + 3] = coverage[i]!;
    }
    this.mask.ctx.putImageData(image, 0, 0);
    this.spriteColor = -1;
  }

  private tint(r: number, g: number, b: number): void {
    const key = (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
    if (key === this.spriteColor) return;
    this.spriteColor = key;
    const { ctx } = this.sprite;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(this.mask.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = css([r, g, b]);
    ctx.fillRect(0, 0, SHAPE_SIZE, SHAPE_SIZE);
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawStamps(ctx: CanvasRenderingContext2D, stamps: readonly Stamp[]): void {
    for (const s of stamps) {
      const major = Math.max(s.size, 1);
      const minorWanted = s.size * s.roundness;
      const minor = Math.max(minorWanted, 1);
      const coverage = Math.min(s.size, 1) * Math.min(minorWanted, 1);
      this.tint(s.r, s.g, s.b);
      ctx.setTransform(1, 0, 0, 1, s.x, s.y);
      ctx.rotate(s.angle);
      ctx.globalAlpha = Math.min(1, s.alpha * coverage);
      ctx.drawImage(this.sprite.canvas, -major / 2, -minor / 2, major, minor);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  beginStroke(style: StrokeStyle): void {
    this.style = style;
    this.buildMask();
    this.stroke.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    this.preview.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    this.previewDirty = false;
    this.strokeActive = true;
  }

  addStamps(stamps: readonly Stamp[]): void {
    if (this.strokeActive) this.drawStamps(this.stroke.ctx, stamps);
  }

  setPreviewStamps(stamps: readonly Stamp[]): void {
    if (!this.strokeActive) return;
    if (this.previewDirty) this.preview.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    this.drawStamps(this.preview.ctx, stamps);
    this.previewDirty = stamps.length > 0;
  }

  createSurface(id: string): void {
    if (!this.surfaces.has(id)) this.surfaces.set(id, makeSurface(this.docWidth, this.docHeight));
    this.contentRevision++;
  }

  deleteSurface(id: string): void {
    const surface = this.surfaces.get(id);
    if (!surface) return;
    surface.canvas.width = 0;
    surface.canvas.height = 0;
    this.surfaces.delete(id);
    this.contentRevision++;
  }

  hasSurface(id: string): boolean {
    return this.surfaces.has(id);
  }

  clearSurface(id: string): void {
    this.surfaces.get(id)?.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    this.contentRevision++;
  }

  /** The stroke (optionally with its preview) limited to the selection. */
  private strokeImage(withPreview: boolean): HTMLCanvasElement {
    const preview = withPreview && this.previewDirty;
    const clip = this.hasSelection && this.selection && !this.floatActive;
    if (!preview && !clip) return this.stroke.canvas;
    this.strokeBuffer ??= makeSurface(this.docWidth, this.docHeight);
    const { canvas, ctx } = this.strokeBuffer;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(this.stroke.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    if (preview) ctx.drawImage(this.preview.canvas, 0, 0);
    if (clip) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(this.selection!.canvas, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
    return canvas;
  }

  /** Removes the lifted (selected) part from `ctx`, leaving the hole the float came from. */
  private cutHole(ctx: CanvasRenderingContext2D): void {
    if (this.hasSelection && this.selection) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 1;
      ctx.drawImage(this.selection.canvas, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    }
  }

  /** Applies the stroke buffers to `ctx` the way a commit would. */
  private applyStroke(ctx: CanvasRenderingContext2D, withPreview: boolean): void {
    const image = this.strokeImage(withPreview);
    if (this.floatActive) this.cutHole(ctx);
    ctx.globalCompositeOperation =
      this.style.mode === 'erase' ? 'destination-out' : this.style.alphaLock ? 'source-atop' : 'source-over';
    ctx.globalAlpha = this.style.opacity;
    ctx.drawImage(image, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  commitStroke(): void {
    if (!this.strokeActive) return;
    this.strokeActive = false;
    const target = this.surfaces.get(this.style.target);
    if (!target) return;
    this.applyStroke(target.ctx, false);
    this.contentRevision++;
  }

  cancelStroke(): void {
    this.strokeActive = false;
  }

  loadStroke(style: StrokeStyle, pixels: Uint8Array): void {
    this.beginStroke(style);
    // Canvas image data is not premultiplied.
    const image = this.stroke.ctx.createImageData(this.docWidth, this.docHeight);
    const out = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]!;
      if (a === 0) continue;
      const k = 255 / a;
      out[i] = pixels[i]! * k;
      out[i + 1] = pixels[i + 1]! * k;
      out[i + 2] = pixels[i + 2]! * k;
      out[i + 3] = a;
    }
    this.stroke.ctx.putImageData(image, 0, 0);
  }

  setSelection(mask: Uint8Array | null): void {
    this.hasSelection = mask !== null;
    if (!mask) return;
    this.selection ??= makeSurface(this.docWidth, this.docHeight);
    this.selectionShade ??= makeSurface(this.docWidth, this.docHeight);
    const image = this.selection.ctx.createImageData(this.docWidth, this.docHeight);
    for (let i = 0; i < mask.length; i++) image.data[i * 4 + 3] = mask[i]!;
    this.selection.ctx.putImageData(image, 0, 0);
    const shade = this.selectionShade.ctx;
    shade.globalCompositeOperation = 'source-over';
    shade.clearRect(0, 0, this.docWidth, this.docHeight);
    shade.fillStyle = 'rgba(20, 30, 60, 0.32)';
    shade.fillRect(0, 0, this.docWidth, this.docHeight);
    shade.globalCompositeOperation = 'destination-out';
    shade.drawImage(this.selection.canvas, 0, 0);
    shade.globalCompositeOperation = 'source-over';
  }

  beginFloat(surface: string): void {
    const source = this.surfaces.get(surface);
    if (!source) return;
    this.floatSource ??= makeSurface(this.docWidth, this.docHeight);
    const ctx = this.floatSource.ctx;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(source.canvas, 0, 0);
    if (this.hasSelection && this.selection) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(this.selection.canvas, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.beginStroke({ ...this.style, target: surface, mode: 'paint', alphaLock: false, opacity: 1 });
    this.floatActive = true;
  }

  setFloat(source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    if (!this.floatActive || !this.floatSource) return;
    this.drawMoved(this.stroke.ctx, this.floatSource.canvas, source, quad);
  }

  setCompanion(surface: string, source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    const layer = this.surfaces.get(surface);
    if (!this.floatActive || !layer) return;
    let moved = this.companions.get(surface);
    if (!moved) this.companions.set(surface, (moved = makeSurface(this.docWidth, this.docHeight)));
    this.drawMoved(moved.ctx, layer.canvas, source, quad);
  }

  private dropCompanions(): void {
    // Zero-sized canvases give their memory back at once.
    for (const moved of this.companions.values()) moved.canvas.width = moved.canvas.height = 0;
    this.companions.clear();
  }

  /** Clears `ctx` and draws the part of `image` inside `source` onto `quad`. */
  private drawMoved(ctx: CanvasRenderingContext2D, image: HTMLCanvasElement, source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    // Affine map of the source rectangle onto the quad's first three corners.
    const [p0, p1, , p3] = quad;
    ctx.setTransform(
      (p1.x - p0.x) / source.w, (p1.y - p0.y) / source.w,
      (p3.x - p0.x) / source.h, (p3.y - p0.y) / source.h,
      p0.x, p0.y,
    );
    ctx.drawImage(image, source.x, source.y, source.w, source.h, 0, 0, source.w, source.h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  commitFloat(): void {
    if (!this.floatActive) return;
    const target = this.surfaces.get(this.style.target);
    if (target) this.applyStroke(target.ctx, false);
    for (const [surface, moved] of this.companions) {
      const layer = this.surfaces.get(surface);
      if (!layer) continue;
      layer.ctx.globalCompositeOperation = 'copy';
      layer.ctx.globalAlpha = 1;
      layer.ctx.drawImage(moved.canvas, 0, 0);
      layer.ctx.globalCompositeOperation = 'source-over';
    }
    this.dropCompanions();
    this.floatActive = false;
    this.strokeActive = false;
    this.contentRevision++;
  }

  cancelFloat(): void {
    this.floatActive = false;
    this.strokeActive = false;
    this.dropCompanions();
  }

  private whole(canvas: Surface): Uint8Array {
    const image = canvas.ctx.getImageData(0, 0, this.docWidth, this.docHeight);
    return new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  }

  readSurface(surface: string): Promise<Uint8Array> {
    const source = this.surfaces.get(surface);
    return Promise.resolve(source ? this.whole(source) : new Uint8Array(this.docWidth * this.docHeight * 4));
  }

  private ensurePicture(ops: readonly CompositeOp[], revision: number): void {
    const key = this.strokeActive ? '' : `${revision}:${this.contentRevision}`;
    if (key === '' || key !== this.pictureKey) {
      this.runOps(ops, this.picture, true);
      this.pictureKey = key;
    }
  }

  readPicture(ops: readonly CompositeOp[], revision: number): Promise<Uint8Array> {
    this.ensurePicture(ops, revision);
    return Promise.resolve(this.whole(this.picture));
  }

  pickColor(x: number, y: number, ops: readonly CompositeOp[], revision: number): Rgb | null {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.docWidth || py >= this.docHeight) return null;
    this.ensurePicture(ops, revision);
    const [r, g, b, a] = this.picture.ctx.getImageData(px, py, 1, 1).data as unknown as [number, number, number, number];
    const alpha = a / 255;
    const over = (c: number): number => (c / 255) * alpha + (1 - alpha);
    return [over(r), over(g), over(b)];
  }

  readTiles(surface: string, indices: readonly number[]): Promise<Map<number, Uint8Array>> {
    const out = new Map<number, Uint8Array>();
    const source = this.surfaces.get(surface);
    if (!source) return Promise.resolve(out);
    for (const index of indices) {
      const r = this.grid.rect(index);
      const image = source.ctx.getImageData(r.x, r.y, r.w, r.h);
      out.set(index, new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength));
    }
    return Promise.resolve(out);
  }

  writeTile(surface: string, index: number, pixels: Uint8Array | null): void {
    const target = this.surfaces.get(surface);
    if (!target) return;
    const r = this.grid.rect(index);
    this.contentRevision++;
    if (!pixels) {
      target.ctx.clearRect(r.x, r.y, r.w, r.h);
      return;
    }
    const image = target.ctx.createImageData(r.w, r.h);
    image.data.set(pixels);
    target.ctx.putImageData(image, r.x, r.y);
  }

  /** The mask to use for a layer: the stored one, or a copy with the live stroke applied. */
  private maskFor(id: string, live: boolean): HTMLCanvasElement | null {
    const mask = this.surfaces.get(id);
    if (!mask) return null;
    if (!live || this.style.target !== id) return mask.canvas;
    this.maskBuffer ??= makeSurface(this.docWidth, this.docHeight);
    const { canvas, ctx } = this.maskBuffer;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(mask.canvas, 0, 0);
    this.applyStroke(ctx, true);
    return canvas;
  }

  /** Composites `ops` into `into`, starting from transparent. */
  private runOps(ops: readonly CompositeOp[], into: Surface, withStroke: boolean): void {
    const live = withStroke && this.strokeActive;
    const { canvas: scratch, ctx: s } = this.scratch;
    into.ctx.globalCompositeOperation = 'source-over';
    into.ctx.globalAlpha = 1;
    into.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
    let out = into;
    for (const op of ops) {
      if (op.type === 'beginGroup') {
        this.groupBuffer ??= makeSurface(this.docWidth, this.docHeight);
        out = this.groupBuffer;
        out.ctx.globalCompositeOperation = 'source-over';
        out.ctx.globalAlpha = 1;
        out.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
        continue;
      }
      if (op.type === 'endGroup') {
        const group = out;
        out = into;
        out.ctx.globalCompositeOperation = COMPOSITE[op.blend];
        out.ctx.globalAlpha = op.opacity;
        out.ctx.drawImage(group.canvas, 0, 0);
        continue;
      }
      const source = this.companions.get(op.surface) ?? this.surfaces.get(op.surface);
      if (!source) continue;
      s.globalCompositeOperation = 'copy';
      s.globalAlpha = 1;
      s.drawImage(source.canvas, 0, 0);
      if (live && this.style.target === op.surface) this.applyStroke(s, true);
      // A mask stores what is hidden, so it is cut out of the layer.
      const mask = op.mask ? this.maskFor(op.mask, live) : null;
      if (mask) {
        s.globalCompositeOperation = 'destination-out';
        s.drawImage(mask, 0, 0);
      }
      if (op.clip) {
        const base = this.companions.get(op.clip.surface) ?? this.surfaces.get(op.clip.surface);
        if (base) {
          s.globalCompositeOperation = 'destination-in';
          s.drawImage(base.canvas, 0, 0);
        }
        const baseMask = op.clip.mask ? this.surfaces.get(op.clip.mask) : null;
        if (baseMask) {
          s.globalCompositeOperation = 'destination-out';
          s.drawImage(baseMask.canvas, 0, 0);
        }
      }
      s.globalCompositeOperation = 'source-over';
      out.ctx.globalCompositeOperation = COMPOSITE[op.blend];
      out.ctx.globalAlpha = op.opacity;
      out.ctx.drawImage(scratch, 0, 0);
    }
    into.ctx.globalCompositeOperation = 'source-over';
    into.ctx.globalAlpha = 1;
  }

  flatten(ops: readonly CompositeOp[], into: string): void {
    const target = this.surfaces.get(into);
    if (!target) return;
    this.runOps(ops, this.picture, false);
    target.ctx.globalCompositeOperation = 'copy';
    target.ctx.drawImage(this.picture.canvas, 0, 0);
    target.ctx.globalCompositeOperation = 'source-over';
    this.pictureKey = '';
    this.contentRevision++;
  }

  render(view: ViewTransform, background: Rgb, ops: readonly CompositeOp[], revision: number): void {
    this.ensurePicture(ops, revision);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = css(background);
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const c = Math.cos(view.rotation) * view.scale * this.dpr;
    const s = Math.sin(view.rotation) * view.scale * this.dpr;
    const m = view.flipped ? -1 : 1;
    ctx.setTransform(c * m, s * m, -s, c, view.tx * this.dpr, view.ty * this.dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, this.docWidth, this.docHeight);
    ctx.drawImage(this.picture.canvas, 0, 0);
    if (this.hasSelection && this.selectionShade && !this.floatActive) ctx.drawImage(this.selectionShade.canvas, 0, 0);
  }

  dispose(): void {
    const all = [
      this.stroke, this.preview, this.picture, this.scratch, this.mask, this.sprite,
      this.groupBuffer, this.maskBuffer, this.strokeBuffer, this.selection, this.selectionShade, this.floatSource,
      ...this.surfaces.values(),
    ];
    for (const s of all) {
      if (s) {
        s.canvas.width = 0;
        s.canvas.height = 0;
      }
    }
    this.surfaces.clear();
  }
}
