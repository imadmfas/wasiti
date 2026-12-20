import { clamp, type CurvePoint } from '../math/curve';
import { BASE_BRUSH } from './presets';
import type { BrushDef, DynamicInput, DynamicMapping, DynamicProperty, GrainId, ShapeId } from './types';

export const SHAPES: readonly ShapeId[] = ['round', 'flat', 'chalk', 'bristle', 'speckle'];
export const GRAINS: readonly GrainId[] = ['none', 'paper', 'canvas', 'speckle'];
export const ROTATIONS: ReadonlyArray<BrushDef['rotation']> = ['fixed', 'direction', 'tilt'];
export const DYNAMIC_PROPERTIES: readonly DynamicProperty[] = ['size', 'flow', 'opacity', 'scatter', 'jitter', 'angle', 'roundness'];
export const DYNAMIC_INPUTS: readonly DynamicInput[] = ['pressure', 'tilt', 'velocity'];

/** Allowed range of every numeric brush setting; the editor's sliders use the same limits. */
export const BRUSH_LIMITS = {
  hardness: [0, 1],
  grainScale: [32, 512],
  grainStrength: [0, 1],
  size: [1, 240],
  spacing: [0.02, 6],
  flow: [0.01, 1],
  scatter: [0, 4],
  jitter: [0, 1],
  roundness: [0.04, 1],
  angle: [-Math.PI / 2, Math.PI / 2],
  wetPickup: [0, 1],
  wetLoad: [0, 1],
  stabilizer: [0, 1],
} as const satisfies Partial<Record<keyof BrushDef, readonly [number, number]>>;

export type NumericBrushKey = keyof typeof BRUSH_LIMITS;

/** A brush the person made by editing a copy of another. */
export interface CustomBrush {
  name: string;
  def: BrushDef;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function cleanCurve(value: unknown): CurvePoint[] | null {
  if (!Array.isArray(value)) return null;
  const points: CurvePoint[] = [];
  for (const p of value) {
    if (!isRecord(p) || typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    points.push({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) });
  }
  if (points.length < 2 || points.length > 8) return null;
  points.sort((a, b) => a.x - b.x);
  return points;
}

/**
 * Makes a safe brush out of whatever was stored: unknown fields are dropped,
 * numbers are pulled into range, and anything missing falls back to the
 * plain round brush. A nib angle is a line, so it is kept within a half turn.
 */
export function normalizeBrush(value: unknown, id: string): BrushDef {
  const src = isRecord(value) ? value : {};
  const out: BrushDef = { ...BASE_BRUSH, id, dynamics: {} };
  for (const key of Object.keys(BRUSH_LIMITS) as NumericBrushKey[]) {
    const v = src[key];
    const [lo, hi] = BRUSH_LIMITS[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = clamp(v, lo, hi);
  }
  if (SHAPES.includes(src.shape as ShapeId)) out.shape = src.shape as ShapeId;
  if (GRAINS.includes(src.grain as GrainId)) out.grain = src.grain as GrainId;
  if (ROTATIONS.includes(src.rotation as BrushDef['rotation'])) out.rotation = src.rotation as BrushDef['rotation'];
  if (isRecord(src.dynamics)) {
    for (const property of DYNAMIC_PROPERTIES) {
      const list = src.dynamics[property];
      if (!Array.isArray(list)) continue;
      const mappings: DynamicMapping[] = [];
      for (const m of list) {
        const curve = isRecord(m) ? cleanCurve(m.curve) : null;
        if (isRecord(m) && curve && DYNAMIC_INPUTS.includes(m.input as DynamicInput)) mappings.push({ input: m.input as DynamicInput, curve });
      }
      if (mappings.length > 0) out.dynamics[property] = mappings;
    }
  }
  return out;
}

/** Stored custom brushes made safe; entries that are not brushes at all are dropped. */
export function normalizeCustomBrushes(value: unknown): CustomBrush[] {
  if (!Array.isArray(value)) return [];
  const out: CustomBrush[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || !isRecord(entry.def)) continue;
    const id = typeof entry.def.id === 'string' && /^custom-\d+$/.test(entry.def.id) ? entry.def.id : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 40) : id;
    out.push({ name, def: normalizeBrush(entry.def, id) });
  }
  return out;
}

/** A dynamics curve ready for the curve editor: at least three points, so its middle can be bent. */
export function editableCurve(curve: readonly CurvePoint[]): CurvePoint[] {
  if (curve.length >= 3) return curve.map((p) => ({ ...p }));
  const a = curve[0] ?? { x: 0, y: 0 };
  const b = curve[curve.length - 1] ?? { x: 1, y: 1 };
  return [{ x: 0, y: a.y }, { x: 0.5, y: (a.y + b.y) / 2 }, { x: 1, y: b.y }];
}
