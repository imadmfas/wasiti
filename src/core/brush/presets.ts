import type { CurvePoint } from '../math/curve';
import type { BrushDef } from './types';

const line = (y0: number, y1: number): CurvePoint[] => [
  { x: 0, y: y0 },
  { x: 1, y: y1 },
];

const BASE: BrushDef = {
  id: '',
  shape: 'round',
  hardness: 0.8,
  grain: 'none',
  grainScale: 256,
  grainStrength: 0,
  size: 14,
  spacing: 0.08,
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
};

/**
 * Starter brushes that exercise every part of the engine. The full
 * forty-brush library and the brush editor build on these definitions.
 */
export const BRUSH_PRESETS: readonly BrushDef[] = [
  {
    ...BASE,
    id: 'ink',
    hardness: 0.86,
    size: 12,
    dynamics: {
      size: [{ input: 'pressure', curve: line(0.1, 1) }],
      flow: [{ input: 'pressure', curve: line(0.55, 1) }],
    },
  },
  {
    ...BASE,
    id: 'pencil',
    hardness: 0.35,
    size: 9,
    spacing: 0.12,
    flow: 0.7,
    grain: 'paper',
    grainScale: 150,
    grainStrength: 0.85,
    rotation: 'tilt',
    jitter: 0.15,
    dynamics: {
      size: [
        { input: 'pressure', curve: line(0.45, 0.6) },
        { input: 'tilt', curve: line(0.6, 1) },
      ],
      flow: [
        { input: 'pressure', curve: line(0.12, 1) },
        { input: 'tilt', curve: line(1, 0.5) },
      ],
      roundness: [{ input: 'tilt', curve: line(1, 0.45) }],
    },
  },
  {
    ...BASE,
    id: 'reed',
    shape: 'flat',
    size: 34,
    spacing: 0.1,
    roundness: 0.14,
    // Nib edge at 62 degrees from the writing line, leaning left as a reed pen is held.
    angle: (-62 * Math.PI) / 180,
    dynamics: {
      size: [{ input: 'pressure', curve: line(0.82, 1) }],
    },
  },
  {
    ...BASE,
    id: 'airbrush',
    hardness: 0,
    size: 70,
    spacing: 0.06,
    flow: 0.09,
    dynamics: {
      flow: [{ input: 'pressure', curve: line(0.1, 1) }],
      size: [{ input: 'pressure', curve: line(0.7, 1) }],
    },
  },
  {
    ...BASE,
    id: 'chalk',
    shape: 'chalk',
    size: 30,
    spacing: 0.1,
    flow: 0.8,
    grain: 'canvas',
    grainScale: 190,
    grainStrength: 0.7,
    jitter: 0.5,
    scatter: 0.03,
    dynamics: {
      flow: [{ input: 'pressure', curve: line(0.2, 1) }],
      size: [{ input: 'pressure', curve: line(0.7, 1) }],
    },
  },
  {
    ...BASE,
    id: 'oil',
    shape: 'bristle',
    size: 40,
    spacing: 0.05,
    flow: 0.85,
    rotation: 'direction',
    wetPickup: 0.35,
    wetLoad: 0.75,
    dynamics: {
      size: [{ input: 'pressure', curve: line(0.55, 1) }],
      flow: [{ input: 'velocity', curve: line(1, 0.6) }],
    },
  },
  {
    ...BASE,
    id: 'spray',
    shape: 'speckle',
    size: 60,
    spacing: 0.2,
    flow: 0.6,
    jitter: 1,
    scatter: 0.35,
    dynamics: {
      flow: [{ input: 'pressure', curve: line(0.25, 1) }],
      scatter: [{ input: 'velocity', curve: line(0.6, 1) }],
    },
  },
];

export const DEFAULT_BRUSH_ID = 'ink';

export function findBrush(id: string): BrushDef {
  return BRUSH_PRESETS.find((b) => b.id === id) ?? BRUSH_PRESETS[0]!;
}

/** How the smudge tool reuses a brush: same shape and texture, no paint of its own. */
export function smudgeVariant(brush: BrushDef): BrushDef {
  return { ...brush, wetPickup: 0.7, wetLoad: 0, flow: Math.max(brush.flow, 0.7), grainStrength: brush.grainStrength * 0.5 };
}
