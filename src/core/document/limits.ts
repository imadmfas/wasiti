/**
 * Layer budget. Every pixel surface costs a GPU texture plus, at worst, a
 * full CPU copy of its tiles; on top of that the renderer keeps a fixed set
 * of working buffers the size of the canvas.
 */

const BYTES_PER_PIXEL = 4;
/** Share of device memory the document may use. */
const MEMORY_SHARE = 0.25;
/** Assumed when the browser does not report device memory (Safari). */
const FALLBACK_MEMORY_GB = 4;
/** Stroke, preview, two compositing buffers, two group buffers and the backdrop cache. */
export const WORKING_BUFFERS = 7;
/** Browsers and GPUs get unreliable well before this; also keeps the layer list usable. */
export const HARD_LAYER_LIMIT = 64;

export interface LayerBudget {
  /** How many pixel surfaces (layers plus masks) the document may hold. */
  maxSurfaces: number;
  /** Bytes one surface costs. */
  surfaceBytes: number;
  /** Whether the device memory was reported or assumed. */
  memoryKnown: boolean;
}

export function layerBudget(width: number, height: number, deviceMemoryGb: number | undefined): LayerBudget {
  const memoryKnown = typeof deviceMemoryGb === 'number' && deviceMemoryGb > 0;
  const memoryBytes = (memoryKnown ? deviceMemoryGb : FALLBACK_MEMORY_GB) * 1024 ** 3;
  const bufferBytes = width * height * BYTES_PER_PIXEL;
  const surfaceBytes = bufferBytes * 2;
  const available = memoryBytes * MEMORY_SHARE - bufferBytes * WORKING_BUFFERS;
  const maxSurfaces = Math.max(1, Math.min(HARD_LAYER_LIMIT, Math.floor(available / surfaceBytes)));
  return { maxSurfaces, surfaceBytes, memoryKnown };
}
