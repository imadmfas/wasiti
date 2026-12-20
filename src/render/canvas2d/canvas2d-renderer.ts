import { roundShape, SHAPE_SIZE } from '../../core/brush/shapes';
import type { Stamp } from '../../core/brush/types';
import { TileGrid } from '../../core/tiles/tile-grid';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, RendererInit, Rgb, StrokeStyle } from '../renderer';

interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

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
 * supports dab shapes, per-dab colour, erasing and tile read/write. Grain
 * textures are not applied here; that is the stated limit of this mode.
 */
export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d' as const;
  readonly premultipliedTiles = false;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly desynchronized: boolean;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly grid: TileGrid;
  private readonly layer: Surface;
  private readonly stroke: Surface;
  private readonly preview: Surface;
  private scratch: Surface | null = null;
  /** Shape coverage as an opaque-white image with alpha. */
  private readonly mask: Surface;
  /** The mask tinted with the current dab colour. */
  private readonly sprite: Surface;
  private spriteColor = -1;
  private style: StrokeStyle = {
    mode: 'paint',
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
    this.layer = makeSurface(init.docWidth, init.docHeight);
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

  commitStroke(): void {
    if (!this.strokeActive) return;
    const ctx = this.layer.ctx;
    ctx.globalCompositeOperation = this.style.mode === 'erase' ? 'destination-out' : 'source-over';
    ctx.globalAlpha = this.style.opacity;
    ctx.drawImage(this.stroke.canvas, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    this.strokeActive = false;
  }

  cancelStroke(): void {
    this.strokeActive = false;
  }

  clearDocument(): void {
    this.strokeActive = false;
    this.layer.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
  }

  readTiles(indices: readonly number[]): Promise<Map<number, Uint8Array>> {
    const out = new Map<number, Uint8Array>();
    for (const index of indices) {
      const r = this.grid.rect(index);
      const image = this.layer.ctx.getImageData(r.x, r.y, r.w, r.h);
      out.set(index, new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength));
    }
    return Promise.resolve(out);
  }

  writeTile(index: number, pixels: Uint8Array | null): void {
    const r = this.grid.rect(index);
    if (!pixels) {
      this.layer.ctx.clearRect(r.x, r.y, r.w, r.h);
      return;
    }
    const image = this.layer.ctx.createImageData(r.w, r.h);
    image.data.set(pixels);
    this.layer.ctx.putImageData(image, r.x, r.y);
  }

  /** The layer with the live eraser stroke already cut out of it. */
  private erasedLayer(): HTMLCanvasElement {
    this.scratch ??= makeSurface(this.docWidth, this.docHeight);
    const { canvas, ctx } = this.scratch;
    ctx.globalCompositeOperation = 'copy';
    ctx.globalAlpha = 1;
    ctx.drawImage(this.layer.canvas, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = this.style.opacity;
    ctx.drawImage(this.stroke.canvas, 0, 0);
    if (this.previewDirty) ctx.drawImage(this.preview.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    return canvas;
  }

  render(view: ViewTransform, background: Rgb): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = css(background);
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const c = Math.cos(view.rotation) * view.scale * this.dpr;
    const s = Math.sin(view.rotation) * view.scale * this.dpr;
    ctx.setTransform(c, s, -s, c, view.tx * this.dpr, view.ty * this.dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, this.docWidth, this.docHeight);
    if (this.strokeActive && this.style.mode === 'erase') {
      ctx.drawImage(this.erasedLayer(), 0, 0);
      return;
    }
    ctx.drawImage(this.layer.canvas, 0, 0);
    if (this.strokeActive) {
      ctx.globalAlpha = this.style.opacity;
      ctx.drawImage(this.stroke.canvas, 0, 0);
      if (this.previewDirty) ctx.drawImage(this.preview.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  }

  dispose(): void {
    for (const s of [this.layer, this.stroke, this.preview, this.mask, this.sprite, this.scratch]) {
      if (s) {
        s.canvas.width = 0;
        s.canvas.height = 0;
      }
    }
  }
}
