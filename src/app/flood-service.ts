import { expandUnderLines, floodFill, type FloodOptions } from '../core/fill/flood';
import type { FloodRequest, FloodResponse } from '../workers/fill.worker';

export type FloodService = (
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  options: FloodOptions,
  expand: boolean,
) => Promise<Uint8Array | null>;

/**
 * Runs flood fills in a worker so a large fill never stalls drawing. If the
 * worker cannot be started, fills run on the main thread instead.
 */
export function createFloodService(): { flood: FloodService; dispose: () => void } {
  let worker: Worker | null = null;
  const waiting = new Map<number, (mask: Uint8Array | null) => void>();
  let nextId = 1;
  try {
    worker = new Worker(new URL('../workers/fill.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<FloodResponse>) => {
      waiting.get(event.data.id)?.(event.data.mask);
      waiting.delete(event.data.id);
    };
    worker.onerror = () => {
      // Answer anything outstanding and fall back to the main thread from now on.
      for (const resolve of waiting.values()) resolve(null);
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
  } catch (err) {
    console.warn('Fill worker unavailable; filling on the main thread.', err);
  }

  const flood: FloodService = (pixels, width, height, x, y, options, expand) => {
    if (!worker) {
      const mask = floodFill(pixels, width, height, x, y, options);
      if (mask && expand) expandUnderLines(mask, width, height);
      return Promise.resolve(mask);
    }
    const id = nextId++;
    const request: FloodRequest = { id, pixels, width, height, x, y, options, expand };
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      worker!.postMessage(request, [pixels.buffer]);
    });
  };
  return { flood, dispose: () => worker?.terminate() };
}
