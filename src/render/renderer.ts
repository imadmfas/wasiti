import type { Stamp } from '../core/brush/types';
import type { ViewTransform } from '../core/view/viewport';

export type Rgb = readonly [number, number, number];

export interface StrokeStyle {
  /** Linear 0..1 colour components. */
  color: Rgb;
  /** Opacity cap for the whole stroke, 0..1. */
  opacity: number;
  /** Dab edge hardness, 0..1. */
  hardness: number;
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

  /** Draws the frame. `background` is the colour around the paper. */
  render(view: ViewTransform, background: Rgb): void;

  /** Registers a callback fired when the backend lost and rebuilt its surface (the drawing is gone). */
  onContextRestored(cb: () => void): void;

  dispose(): void;
}
