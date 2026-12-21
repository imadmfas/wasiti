import type { BrushAssets } from '../core/brush/shapes';
import type { GrainId, ShapeId, Stamp } from '../core/brush/types';
import type { CompositeOp } from '../core/document/composite';
import type { Quad } from '../core/transform/homography';
import type { ViewTransform } from '../core/view/viewport';

export type { Rgb } from '../core/brush/types';
import type { Rgb } from '../core/brush/types';

export interface StrokeStyle {
  /** Surface the stroke is merged into: a layer or a layer mask. */
  target: string;
  /** `erase` removes from the target where the stroke lands instead of adding to it. */
  mode: 'paint' | 'erase';
  /** Keep the target's existing transparency (alpha lock); ignored when erasing. */
  alphaLock: boolean;
  /** Opacity cap for the whole stroke, 0..1. */
  opacity: number;
  shape: ShapeId;
  /** Edge hardness of the round shape, 0..1. */
  hardness: number;
  grain: GrainId;
  /** Document pixels per grain texture repeat. */
  grainScale: number;
  grainStrength: number;
}

export interface RendererInit {
  docWidth: number;
  docHeight: number;
  tileSize: number;
  assets: BrushAssets;
}

/**
 * Drawing backend.
 *
 * Pixels live in named surfaces: one per layer, one per layer mask. A mask
 * surface stores how much of the layer is hidden in its alpha channel, so an
 * empty mask hides nothing.
 *
 * A stroke accumulates in its own buffer so overlapping dabs build up flow
 * but the stroke as a whole never exceeds its opacity; the buffer is merged
 * into its target surface on commit or dropped on cancel.
 */
export interface Renderer {
  readonly kind: 'webgl2' | 'canvas2d';
  /** True when the browser granted the low-latency desynchronized canvas. */
  readonly desynchronized: boolean;
  readonly docWidth: number;
  readonly docHeight: number;
  /** Whether tile bytes hold premultiplied colour. */
  readonly premultipliedTiles: boolean;
  /** Whether a lifted selection can be distorted corner by corner (otherwise only moved, scaled, rotated, flipped). */
  readonly supportsDistort: boolean;

  /** Resizes the on-screen surface; sizes are CSS pixels. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void;

  /** Creates an empty (fully transparent) surface. No-op when it exists. */
  createSurface(id: string): void;
  deleteSurface(id: string): void;
  hasSurface(id: string): boolean;
  clearSurface(id: string): void;

  beginStroke(style: StrokeStyle): void;
  /** Appends permanent dabs to the current stroke. */
  addStamps(stamps: readonly Stamp[]): void;
  /** Replaces the temporary dabs drawn ahead of the committed stroke. */
  setPreviewStamps(stamps: readonly Stamp[]): void;
  /** Merges the stroke into its target surface. */
  commitStroke(): void;
  /** Discards the stroke without touching its target. */
  cancelStroke(): void;

  /**
   * Reads a surface's pixels for the given tiles as they are at the moment
   * of the call. Resolves later without blocking drawing; results of
   * successive calls resolve in call order.
   */
  readTiles(surface: string, indices: readonly number[]): Promise<Map<number, Uint8Array>>;
  /** Overwrites one tile of a surface; null clears it. */
  writeTile(surface: string, index: number, pixels: Uint8Array | null): void;

  /**
   * Replaces the stroke buffer with a prepared image the size of the
   * document (premultiplied RGBA), as if it had been painted with `style`.
   * Follow with `commitStroke` or `cancelStroke`. Used by fill and gradient.
   */
  loadStroke(style: StrokeStyle, pixels: Uint8Array): void;

  /**
   * Sets the selection (one byte per pixel, document-sized), or clears it
   * with null. While set, strokes only land inside it and it is outlined on
   * screen.
   */
  setSelection(mask: Uint8Array | null): void;

  /**
   * Lifts the selected part of a surface (the whole surface when nothing is
   * selected) so it can be repositioned. Until `commitFloat` or
   * `cancelFloat`, the surface is shown with that part removed and the
   * lifted copy drawn wherever `setFloat` places it.
   */
  beginFloat(surface: string): void;
  /** Draws the lifted copy's `source` rectangle (document pixels) into `quad`. */
  setFloat(source: { x: number; y: number; w: number; h: number }, quad: Quad): void;
  /**
   * While a float is open, shows another whole layer moved the same way:
   * its pixels in `source` drawn onto `quad`. The layer itself changes only
   * at `commitFloat`; `cancelFloat` drops the move.
   */
  setCompanion(surface: string, source: { x: number; y: number; w: number; h: number }, quad: Quad): void;
  commitFloat(): void;
  cancelFloat(): void;

  /** Composited colour at a document pixel as seen on the white paper, or null outside the document. */
  pickColor(x: number, y: number, ops: readonly CompositeOp[], revision: number): Rgb | null;

  /** Reads the whole composited picture (document-sized RGBA in the backend's tile format, no paper). */
  readPicture(ops: readonly CompositeOp[], revision: number): Promise<Uint8Array>;

  /** Reads a whole surface (document-sized RGBA in the backend's tile format). */
  readSurface(surface: string): Promise<Uint8Array>;

  /** Composites `ops` over nothing and stores the result in the surface `into`. */
  flatten(ops: readonly CompositeOp[], into: string): void;

  /**
   * Draws the frame. `ops` is the document's compositing plan and `revision`
   * changes whenever that plan does; the backend may reuse earlier work while
   * neither the revision nor any surface has changed.
   */
  render(view: ViewTransform, background: Rgb, ops: readonly CompositeOp[], revision: number): void;

  /** Registers a callback fired after the backend lost and rebuilt its surface; all surfaces are gone. */
  onContextRestored(cb: () => void): void;

  dispose(): void;
}
