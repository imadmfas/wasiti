import type { Stamp } from '../../core/brush/types';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, Rgb, StrokeStyle } from '../renderer';

const SPRITE_SIZE = 128;

const css = (c: Rgb, a = 1): string =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

function makeSurface(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return { canvas, ctx };
}

/**
 * Fallback backend for devices without WebGL2. Same stroke model as the
 * WebGL2 backend (layer + stroke buffer + preview buffer), drawn with a
 * pre-rendered, pre-tinted dab sprite.
 */
export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d' as const;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly desynchronized: boolean;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly layer: ReturnType<typeof makeSurface>;
  private readonly stroke: ReturnType<typeof makeSurface>;
  private readonly preview: ReturnType<typeof makeSurface>;
  private readonly sprite: ReturnType<typeof makeSurface>;
  private style: StrokeStyle = { color: [0, 0, 0], opacity: 1, hardness: 0.8 };
  private strokeActive = false;
  private previewDirty = false;
  private dpr = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    docWidth: number,
    docHeight: number,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.docWidth = docWidth;
    this.docHeight = docHeight;
    const attrs = ctx.getContextAttributes?.() as { desynchronized?: boolean } | undefined;
    this.desynchronized = Boolean(attrs?.desynchronized);
    this.layer = makeSurface(docWidth, docHeight);
    this.stroke = makeSurface(docWidth, docHeight);
    this.preview = makeSurface(docWidth, docHeight);
    this.sprite = makeSurface(SPRITE_SIZE, SPRITE_SIZE);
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

  private buildSprite(): void {
    const { ctx } = this.sprite;
    const r = SPRITE_SIZE / 2;
    ctx.clearRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
    const inner = Math.min(0.98, Math.max(0, this.style.hardness));
    gradient.addColorStop(0, css(this.style.color, 1));
    gradient.addColorStop(inner, css(this.style.color, 1));
    gradient.addColorStop(1, css(this.style.color, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  }

  private drawStamps(ctx: CanvasRenderingContext2D, stamps: readonly Stamp[]): void {
    for (const s of stamps) {
      const size = Math.max(s.size, 1);
      const coverage = Math.min(s.size, 1);
      ctx.setTransform(1, 0, 0, 1, s.x, s.y);
      ctx.rotate(s.angle);
      ctx.scale(s.aspect, 1);
      ctx.globalAlpha = Math.min(1, s.alpha * coverage);
      ctx.drawImage(this.sprite.canvas, -size / 2, -size / 2, size, size);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  beginStroke(style: StrokeStyle): void {
    this.style = style;
    this.buildSprite();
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
    this.layer.ctx.globalAlpha = this.style.opacity;
    this.layer.ctx.drawImage(this.stroke.canvas, 0, 0);
    this.layer.ctx.globalAlpha = 1;
    this.strokeActive = false;
  }

  cancelStroke(): void {
    this.strokeActive = false;
  }

  clearDocument(): void {
    this.strokeActive = false;
    this.layer.ctx.clearRect(0, 0, this.docWidth, this.docHeight);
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
    ctx.drawImage(this.layer.canvas, 0, 0);
    if (this.strokeActive) {
      ctx.globalAlpha = this.style.opacity;
      ctx.drawImage(this.stroke.canvas, 0, 0);
      if (this.previewDirty) ctx.drawImage(this.preview.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  }

  dispose(): void {
    for (const s of [this.layer, this.stroke, this.preview, this.sprite]) {
      s.canvas.width = 0;
      s.canvas.height = 0;
    }
  }
}
