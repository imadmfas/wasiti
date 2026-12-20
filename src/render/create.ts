import { Canvas2DRenderer } from './canvas2d/canvas2d-renderer';
import type { Renderer } from './renderer';
import { WebGL2Renderer } from './webgl2/webgl2-renderer';

export type RendererPreference = 'auto' | 'canvas2d';

/**
 * Creates the WebGL2 backend, falling back to Canvas 2D when WebGL2 is
 * missing or fails to initialise. A canvas can only ever hand out one
 * context type, so the caller must pass a fresh canvas.
 */
export function createRenderer(
  makeCanvas: () => HTMLCanvasElement,
  docWidth: number,
  docHeight: number,
  preference: RendererPreference = 'auto',
): { renderer: Renderer; canvas: HTMLCanvasElement } {
  if (preference === 'auto') {
    const canvas = makeCanvas();
    try {
      return { renderer: new WebGL2Renderer(canvas, docWidth, docHeight), canvas };
    } catch (err) {
      console.warn('WebGL2 backend unavailable, using Canvas 2D:', err);
      canvas.remove();
    }
  }
  const canvas = makeCanvas();
  return { renderer: new Canvas2DRenderer(canvas, docWidth, docHeight), canvas };
}
