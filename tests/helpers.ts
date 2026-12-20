import type { BrushDef, StrokeSample } from '../src/core/brush/types';

export const sample = (x: number, y: number, extra: Partial<StrokeSample> = {}): StrokeSample => ({
  x,
  y,
  pressure: 1,
  tilt: 0,
  azimuth: 0,
  velocity: 0,
  direction: 0,
  t: 0,
  ...extra,
});

export const plainBrush = (extra: Partial<BrushDef> = {}): BrushDef => ({
  id: 'test',
  shape: 'round',
  hardness: 0.8,
  grain: 'none',
  grainScale: 256,
  grainStrength: 0,
  size: 20,
  spacing: 0.1,
  flow: 1,
  scatter: 0,
  jitter: 0,
  roundness: 1,
  angle: 0,
  rotation: 'fixed',
  wetPickup: 0,
  wetLoad: 1,
  stabilizer: 0,
  dynamics: {},
  ...extra,
});
