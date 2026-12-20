import { clamp, lerp } from '../math/curve';
import type { BrushParams, Stamp, StrokeSample } from './types';

/** Tilt (radians) at which the tilt effect is at its maximum: 60 degrees. */
const FULL_TILT = Math.PI / 3;

export const DEFAULT_BRUSH: BrushParams = {
  size: 14,
  opacity: 1,
  hardness: 0.75,
  spacing: 0.08,
  minSizeRatio: 0.12,
  minFlow: 0.25,
  maxFlow: 1,
  tiltInfluence: 1,
};

/** Normalised tilt effect, 0 (upright) .. 1 (leaning 60 degrees or more). */
export function tiltAmount(tilt: number, influence: number): number {
  return clamp(tilt / FULL_TILT, 0, 1) * clamp(influence, 0, 1);
}

/** Minor-axis diameter of the dab for a sample. */
export function stampSize(sample: StrokeSample, brush: BrushParams): number {
  const byPressure = lerp(brush.minSizeRatio, 1, sample.pressure);
  const byTilt = 1 + 0.6 * tiltAmount(sample.tilt, brush.tiltInfluence);
  return Math.max(0.05, brush.size * byPressure * byTilt);
}

/**
 * Maps a sample to a dab. Pressure drives width and flow; leaning the pen
 * widens the dab, stretches it along the lean direction and lightens it,
 * the way the side of a pencil lead shades.
 */
export function stampFromSample(sample: StrokeSample, brush: BrushParams): Stamp {
  const k = tiltAmount(sample.tilt, brush.tiltInfluence);
  return {
    x: sample.x,
    y: sample.y,
    size: stampSize(sample, brush),
    angle: sample.azimuth,
    aspect: 1 + 2 * k,
    alpha: lerp(brush.minFlow, brush.maxFlow, sample.pressure) * (1 - 0.55 * k),
  };
}

/** Distance to the next dab after one placed for `sample`. */
export function stampSpacing(sample: StrokeSample, brush: BrushParams): number {
  return Math.max(0.35, stampSize(sample, brush) * brush.spacing);
}
