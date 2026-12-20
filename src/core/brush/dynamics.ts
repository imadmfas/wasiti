import { clamp, evalCurve } from '../math/curve';
import type { BrushDef, DynamicInput, DynamicProperty, Stamp, StrokeSample } from './types';

/** Tilt (radians) treated as "fully leaning": 60 degrees. */
export const FULL_TILT = Math.PI / 3;

/** Smallest distance between two dabs, document pixels. */
const MIN_SPACING = 0.35;

function inputValue(sample: StrokeSample, input: DynamicInput): number {
  if (input === 'pressure') return clamp(sample.pressure, 0, 1);
  if (input === 'tilt') return clamp(sample.tilt / FULL_TILT, 0, 1);
  return clamp(sample.velocity, 0, 1);
}

/** Combined multiplier of every mapping attached to `property` (1 when there is none). */
export function dynamic(brush: BrushDef, property: DynamicProperty, sample: StrokeSample): number {
  const mappings = brush.dynamics[property];
  if (!mappings) return 1;
  let value = 1;
  for (const m of mappings) value *= Math.max(0, evalCurve(m.curve, inputValue(sample, m.input)));
  return value;
}

/** Major-axis diameter of the dab, before jitter. `size` is the user's brush size. */
export function dabSize(sample: StrokeSample, brush: BrushDef, size: number): number {
  return Math.max(0.05, size * dynamic(brush, 'size', sample));
}

export function dabRoundness(sample: StrokeSample, brush: BrushDef): number {
  return clamp(brush.roundness * dynamic(brush, 'roundness', sample), 0.04, 1);
}

/**
 * Distance to the next dab. It is measured against the dab's thin side, so
 * a flat nib dragged across its width still lays a continuous mark.
 */
export function dabSpacing(sample: StrokeSample, brush: BrushDef, size: number): number {
  const minor = dabSize(sample, brush, size) * dabRoundness(sample, brush);
  return Math.max(MIN_SPACING, Math.max(minor, 1) * brush.spacing);
}

export interface DabPaint {
  r: number;
  g: number;
  b: number;
  /** Extra alpha factor (the amount of paint a wet brush carries). */
  amount: number;
}

/**
 * Builds the dab for a sample. `random` must return values in [0, 1); it is
 * called a fixed number of times so a stroke replays identically from a seed.
 */
export function makeStamp(
  sample: StrokeSample,
  brush: BrushDef,
  size: number,
  paint: DabPaint,
  random: () => number,
): Stamp {
  const r1 = random();
  const r2 = random();
  const r3 = random();
  const r4 = random();
  const r5 = random();

  const jitter = clamp(brush.jitter * dynamic(brush, 'jitter', sample), 0, 1);
  const scatter = Math.max(0, brush.scatter * dynamic(brush, 'scatter', sample));
  const baseSize = dabSize(sample, brush, size);
  const dabDiameter = baseSize * (1 - 0.5 * jitter * r1);

  let angle = brush.angle;
  if (brush.rotation === 'direction') angle += sample.direction;
  else if (brush.rotation === 'tilt') angle += sample.azimuth;
  angle += (dynamic(brush, 'angle', sample) - 1) * Math.PI;
  angle += (r3 - 0.5) * jitter * Math.PI;

  const flow = brush.flow * dynamic(brush, 'flow', sample) * dynamic(brush, 'opacity', sample);

  return {
    x: sample.x + (r4 - 0.5) * 2 * scatter * baseSize,
    y: sample.y + (r5 - 0.5) * 2 * scatter * baseSize,
    size: dabDiameter,
    roundness: dabRoundness(sample, brush),
    angle,
    alpha: clamp(flow * (1 - 0.5 * jitter * r2) * paint.amount, 0, 1),
    r: paint.r,
    g: paint.g,
    b: paint.b,
  };
}
