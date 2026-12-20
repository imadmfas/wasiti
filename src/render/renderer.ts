import type { BrushAssets } from '../core/brush/shapes';
import type { GrainId, ShapeId, Stamp } from '../core/brush/types';
import type { ViewTransform } from '../core/view/viewport';

export type { Rgb } from '../core/brush/types';
import type { Rgb } from '../core/brush/types';

export interface StrokeStyle {
  /** `erase` removes paint where the stroke lands instead of adding it. */
  mode: 'paint' | 'erase';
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
 * Drawing backend. A stroke accumulates in its own buffer so overlapping dabs
 * build up flow but the stroke as a whole never exceeds its opacity; the
 * buffer is merged into the layer on commit or dropped on cancel.
 */
export interface Renderer {
  readonly kind: 'webgl2' | 'canvas2d';
  /** True when the browser granted the low-latency desynchronized canvas. */
  readonly desynchronized: boolean;
  readonly docWidth: number;
  readonly docHeight: number;
  /** Whether tile bytes hold premultiplied colour. */
  readonly premultipliedTiles: boolean;

  /** Resizes the on-screen surface; sizes are CSS pixels. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void;

  beginStroke(style: StrokeStyle): void;
  /** Appends permanent dabs to the current stroke. */
  addStamps(stamps: readonly Stamp[]): void;
  /** Replaces the temporary dabs drawn ahead of the committed stroke. */
  setPreviewStamps(stamps: readonly Stamp[]): void;
  /** Merges the stroke into the layer. */
  commitStroke(): void;
  /** Discards the stroke without touching the layer. */
  cancelStroke(): void;

  /** Erases the whole layer. */
  clearDocument(): void;

  /**
   * Reads the layer's pixels for the given tiles as they are at the moment
   * of the call. Resolves later without blocking drawing; results of
   * successive calls resolve in call order.
   */
  readTiles(indices: readonly number[]): Promise<Map<number, Uint8Array>>;
  /** Overwrites one tile of the layer; null clears it. */
  writeTile(index: number, pixels: Uint8Array | null): void;

  /** Draws the frame. `background` is the colour around the paper. */
  render(view: ViewTransform, background: Rgb): void;

  /** Registers a callback fired after the backend lost and rebuilt its surface; the layer is empty again. */
  onContextRestored(cb: () => void): void;

  dispose(): void;
}
