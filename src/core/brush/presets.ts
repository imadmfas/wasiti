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

/** Groups the library is shown in. */
export type BrushCategory = 'sketch' | 'ink' | 'calligraphy' | 'paint' | 'water' | 'dry' | 'air' | 'effects';

export const BRUSH_CATEGORIES: readonly BrushCategory[] = ['sketch', 'ink', 'calligraphy', 'paint', 'water', 'dry', 'air', 'effects'];

/**
 * The brush library: forty brushes, five to a category. Every one is a
 * parameter set for the same engine, so each can be copied and edited.
 */
const LIBRARY: ReadonlyArray<readonly [BrushCategory, BrushDef]> = [
  [
    'sketch',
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
  ],
  ['sketch', { ...BASE, id: 'pencilHard', hardness: 0.6, size: 5, spacing: 0.1, flow: 0.5, grain: 'paper', grainScale: 130, grainStrength: 0.7, jitter: 0.08, dynamics: { size: [{ input: 'pressure', curve: line(0.6, 1) }], flow: [{ input: 'pressure', curve: line(0.1, 0.9) }] } }],
  ['sketch', { ...BASE, id: 'pencilSoft', hardness: 0.2, size: 18, spacing: 0.1, flow: 0.85, grain: 'paper', grainScale: 170, grainStrength: 0.9, jitter: 0.2, rotation: 'tilt', dynamics: { size: [{ input: 'pressure', curve: line(0.5, 1) }, { input: 'tilt', curve: line(0.6, 1) }], flow: [{ input: 'pressure', curve: line(0.15, 1) }] } }],
  ['sketch', { ...BASE, id: 'mechanical', hardness: 0.75, size: 3, spacing: 0.1, flow: 0.9, grain: 'paper', grainScale: 120, grainStrength: 0.35 }],
  ['sketch', { ...BASE, id: 'charcoalPencil', shape: 'chalk', size: 12, spacing: 0.09, flow: 0.9, grain: 'paper', grainScale: 200, grainStrength: 0.8, jitter: 0.35, dynamics: { size: [{ input: 'pressure', curve: line(0.55, 1) }], flow: [{ input: 'pressure', curve: line(0.25, 1) }] } }],
  [
    'ink',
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
  ],
  ['ink', { ...BASE, id: 'fineliner', hardness: 0.9, size: 4, spacing: 0.08 }],
  ['ink', { ...BASE, id: 'brushPen', hardness: 0.8, size: 30, spacing: 0.06, dynamics: { size: [{ input: 'pressure', curve: [{ x: 0, y: 0.03 }, { x: 0.5, y: 0.35 }, { x: 1, y: 1 }] }, { input: 'velocity', curve: line(1, 0.75) }] } }],
  ['ink', { ...BASE, id: 'marker', shape: 'flat', size: 36, spacing: 0.08, flow: 0.5, roundness: 0.35, angle: (-40 * Math.PI) / 180, dynamics: { opacity: [{ input: 'pressure', curve: line(0.7, 1) }] } }],
  ['ink', { ...BASE, id: 'dryInk', hardness: 0.85, size: 16, spacing: 0.08, grain: 'paper', grainScale: 220, grainStrength: 0.75, jitter: 0.12, dynamics: { size: [{ input: 'pressure', curve: line(0.2, 1) }], flow: [{ input: 'velocity', curve: line(1, 0.45) }] } }],
  [
    'calligraphy',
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
  ],
  ['calligraphy', { ...BASE, id: 'reedFine', shape: 'flat', size: 16, spacing: 0.08, roundness: 0.14, angle: (-62 * Math.PI) / 180, dynamics: { size: [{ input: 'pressure', curve: line(0.85, 1) }] } }],
  ['calligraphy', { ...BASE, id: 'reedBroad', shape: 'flat', size: 72, spacing: 0.06, roundness: 0.1, angle: (-62 * Math.PI) / 180, dynamics: { size: [{ input: 'pressure', curve: line(0.88, 1) }] } }],
  ['calligraphy', { ...BASE, id: 'reedDry', shape: 'bristle', size: 38, spacing: 0.06, roundness: 0.16, angle: (-62 * Math.PI) / 180, grain: 'paper', grainScale: 240, grainStrength: 0.45, dynamics: { size: [{ input: 'pressure', curve: line(0.82, 1) }], flow: [{ input: 'velocity', curve: line(1, 0.5) }] } }],
  ['calligraphy', { ...BASE, id: 'reedTilt', shape: 'flat', size: 34, spacing: 0.08, roundness: 0.14, angle: Math.PI / 2, rotation: 'tilt', dynamics: { size: [{ input: 'pressure', curve: line(0.82, 1) }] } }],
  [
    'paint',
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
  ],
  ['paint', { ...BASE, id: 'acrylic', shape: 'bristle', size: 44, spacing: 0.05, flow: 0.95, rotation: 'direction', wetPickup: 0.08, wetLoad: 0.95, dynamics: { size: [{ input: 'pressure', curve: line(0.6, 1) }] } }],
  ['paint', { ...BASE, id: 'gouache', hardness: 0.6, size: 46, spacing: 0.06, flow: 0.9, wetPickup: 0.12, wetLoad: 0.9, grain: 'paper', grainScale: 260, grainStrength: 0.15, dynamics: { size: [{ input: 'pressure', curve: line(0.6, 1) }], flow: [{ input: 'pressure', curve: line(0.5, 1) }] } }],
  ['paint', { ...BASE, id: 'thickPaint', shape: 'bristle', size: 56, spacing: 0.04, flow: 0.9, rotation: 'direction', wetPickup: 0.6, wetLoad: 0.55, jitter: 0.1, dynamics: { size: [{ input: 'pressure', curve: line(0.6, 1) }] } }],
  ['paint', { ...BASE, id: 'glaze', hardness: 0.3, size: 80, spacing: 0.06, flow: 0.12, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }] } }],
  ['water', { ...BASE, id: 'wash', hardness: 0.1, size: 120, spacing: 0.05, flow: 0.1, wetPickup: 0.25, wetLoad: 0.7, grain: 'paper', grainScale: 300, grainStrength: 0.25, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }] } }],
  ['water', { ...BASE, id: 'waterRound', hardness: 0.45, size: 34, spacing: 0.05, flow: 0.45, wetPickup: 0.3, wetLoad: 0.7, dynamics: { size: [{ input: 'pressure', curve: [{ x: 0, y: 0.08 }, { x: 0.6, y: 0.6 }, { x: 1, y: 1 }] }], flow: [{ input: 'pressure', curve: line(0.4, 1) }] } }],
  ['water', { ...BASE, id: 'wetBlend', hardness: 0.2, size: 60, spacing: 0.05, flow: 0.7, wetPickup: 0.75, wetLoad: 0.25, dynamics: { size: [{ input: 'pressure', curve: line(0.6, 1) }] } }],
  ['water', { ...BASE, id: 'dryBrush', shape: 'bristle', size: 50, spacing: 0.06, flow: 0.7, rotation: 'direction', grain: 'paper', grainScale: 260, grainStrength: 0.8, jitter: 0.2, dynamics: { flow: [{ input: 'pressure', curve: line(0.2, 1) }, { input: 'velocity', curve: line(1, 0.5) }] } }],
  ['water', { ...BASE, id: 'waterDrops', hardness: 0.25, size: 46, spacing: 0.7, flow: 0.3, scatter: 0.8, jitter: 0.9, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }] } }],
  [
    'dry',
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
  ],
  ['dry', { ...BASE, id: 'charcoal', shape: 'chalk', size: 44, spacing: 0.08, flow: 0.75, grain: 'paper', grainScale: 230, grainStrength: 0.85, jitter: 0.4, rotation: 'tilt', dynamics: { size: [{ input: 'tilt', curve: line(0.5, 1) }], flow: [{ input: 'pressure', curve: line(0.15, 1) }] } }],
  ['dry', { ...BASE, id: 'pastel', shape: 'chalk', size: 40, spacing: 0.07, flow: 0.95, grain: 'canvas', grainScale: 240, grainStrength: 0.45, jitter: 0.3, dynamics: { flow: [{ input: 'pressure', curve: line(0.35, 1) }], size: [{ input: 'pressure', curve: line(0.75, 1) }] } }],
  ['dry', { ...BASE, id: 'conte', shape: 'flat', size: 28, spacing: 0.08, flow: 0.85, roundness: 0.3, rotation: 'direction', grain: 'paper', grainScale: 180, grainStrength: 0.7, dynamics: { flow: [{ input: 'pressure', curve: line(0.2, 1) }] } }],
  ['dry', { ...BASE, id: 'crayon', hardness: 0.7, size: 22, spacing: 0.1, flow: 0.8, grain: 'paper', grainScale: 140, grainStrength: 1, jitter: 0.1, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }], size: [{ input: 'pressure', curve: line(0.8, 1) }] } }],
  [
    'air',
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
  ],
  ['air', { ...BASE, id: 'airbrushHard', hardness: 0.55, size: 50, spacing: 0.06, flow: 0.2, dynamics: { flow: [{ input: 'pressure', curve: line(0.15, 1) }] } }],
  ['air', { ...BASE, id: 'mist', hardness: 0, size: 200, spacing: 0.05, flow: 0.035, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }] } }],
  [
    'air',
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
  ],
  ['air', { ...BASE, id: 'splatter', hardness: 0.9, size: 14, spacing: 1.6, flow: 0.9, scatter: 2.4, jitter: 1, dynamics: { scatter: [{ input: 'pressure', curve: line(0.4, 1) }] } }],
  ['effects', { ...BASE, id: 'stipple', hardness: 0.85, size: 6, spacing: 2.2, flow: 0.9, scatter: 0.9, jitter: 0.3, dynamics: { size: [{ input: 'pressure', curve: line(0.5, 1) }] } }],
  ['effects', { ...BASE, id: 'hatch', shape: 'flat', size: 30, spacing: 4, flow: 0.9, roundness: 0.06, angle: Math.PI / 2, rotation: 'direction', jitter: 0.15, dynamics: { size: [{ input: 'pressure', curve: line(0.5, 1) }] } }],
  ['effects', { ...BASE, id: 'grainFill', hardness: 0.4, size: 90, spacing: 0.08, flow: 0.5, grain: 'speckle', grainScale: 200, grainStrength: 1, dynamics: { flow: [{ input: 'pressure', curve: line(0.2, 1) }] } }],
  ['effects', { ...BASE, id: 'noise', shape: 'speckle', size: 80, spacing: 0.15, flow: 0.8, jitter: 1, scatter: 0.15, grain: 'speckle', grainScale: 120, grainStrength: 0.6, dynamics: { flow: [{ input: 'pressure', curve: line(0.2, 1) }] } }],
  ['effects', { ...BASE, id: 'clouds', hardness: 0.05, size: 110, spacing: 0.25, flow: 0.12, scatter: 0.45, jitter: 0.8, dynamics: { flow: [{ input: 'pressure', curve: line(0.3, 1) }] } }],
];

export const BRUSH_PRESETS: readonly BrushDef[] = LIBRARY.map(([, brush]) => brush);

const CATEGORY_OF = new Map<string, BrushCategory>(LIBRARY.map(([category, brush]) => [brush.id, category]));

/** Category of a library brush, or null for a brush that is not in the library. */
export const brushCategory = (id: string): BrushCategory | null => CATEGORY_OF.get(id) ?? null;

export const BASE_BRUSH: BrushDef = BASE;

export const DEFAULT_BRUSH_ID = 'ink';

export function findBrush(id: string): BrushDef {
  return BRUSH_PRESETS.find((b) => b.id === id) ?? BRUSH_PRESETS[0]!;
}

/** How the smudge tool reuses a brush: same shape and texture, no paint of its own. */
export function smudgeVariant(brush: BrushDef): BrushDef {
  return { ...brush, wetPickup: 0.7, wetLoad: 0, flow: Math.max(brush.flow, 0.7), grainStrength: brush.grainStrength * 0.5 };
}
