/// <reference lib="webworker" />
import { expandUnderLines, floodFill, type FloodOptions } from '../core/fill/flood';

export interface FloodRequest {
  id: number;
  pixels: Uint8Array;
  width: number;
  height: number;
  x: number;
  y: number;
  options: FloodOptions;
  /** Grow the result by one pixel so it reaches under antialiased outlines. */
  expand: boolean;
}

export interface FloodResponse {
  id: number;
  mask: Uint8Array | null;
}

self.onmessage = (event: MessageEvent<FloodRequest>) => {
  const { id, pixels, width, height, x, y, options, expand } = event.data;
  const mask = floodFill(pixels, width, height, x, y, options);
  if (mask && expand) expandUnderLines(mask, width, height);
  const response: FloodResponse = { id, mask };
  (self as DedicatedWorkerGlobalScope).postMessage(response, mask ? [mask.buffer] : []);
};
