import { layerBudget } from './limits';

export interface CanvasPreset {
  id: 'square' | 'squareLarge' | 'screen' | 'hd' | 'a4' | 'a4Landscape' | 'custom';
  width: number;
  height: number;
}

export const MIN_CANVAS_SIDE = 64;
/** Largest side offered; the device's own texture limit may be lower. */
export const MAX_CANVAS_SIDE = 4096;

/** Ready-made canvas sizes. `screen` matches the device's own display. */
export function canvasPresets(screenWidth: number, screenHeight: number): CanvasPreset[] {
  const clamp = (v: number): number => Math.max(MIN_CANVAS_SIDE, Math.min(MAX_CANVAS_SIDE, Math.round(v)));
  return [
    { id: 'square', width: 2048, height: 2048 },
    { id: 'squareLarge', width: 4096, height: 4096 },
    { id: 'screen', width: clamp(screenWidth), height: clamp(screenHeight) },
    { id: 'hd', width: 1920, height: 1080 },
    // A4 at 300 dots per inch.
    { id: 'a4', width: 2480, height: 3508 },
    { id: 'a4Landscape', width: 3508, height: 2480 },
  ];
}

/**
 * How many layers a canvas of this size leaves room for on the device, or 0
 * when the size itself is not usable (beyond the device's limits).
 */
export function layersAvailable(width: number, height: number, deviceMemoryGb: number | undefined, maxSide: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return 0;
  if (width < MIN_CANVAS_SIDE || height < MIN_CANVAS_SIDE || width > maxSide || height > maxSide) return 0;
  return layerBudget(width, height, deviceMemoryGb).maxSurfaces;
}
