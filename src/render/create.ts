import { Canvas2DRenderer } from './canvas2d/canvas2d-renderer';
import type { Renderer, RendererInit } from './renderer';
import { WebGL2Renderer } from './webgl2/webgl2-renderer';

export type RendererPreference = 'auto' | 'canvas2d';

/**
 * Creates the WebGL2 backend, falling back to Canvas 2D when WebGL2 is
 * missing or fails to initialise. A canvas can only ever hand out one
 * context type, so the caller must supply a fresh canvas each time.
 */
export function createRenderer(
  makeCanvas: () => HTMLCanvasElement,
  init: RendererInit,
  preference: RendererPreference = 'auto',
): Renderer {
  if (preference === 'auto') {
    const canvas = makeCanvas();
    try {
      return new WebGL2Renderer(canvas, init);
    } catch (err) {
      console.warn('WebGL2 backend unavailable, using Canvas 2D:', err);
      canvas.remove();
    }
  }
  return new Canvas2DRenderer(makeCanvas(), init);
}
