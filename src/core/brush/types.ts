import type { CurvePoint } from '../math/curve';

/** One input sample in document space, after pressure and tilt processing. */
export interface StrokeSample {
  x: number;
  y: number;
  /** Processed pressure, 0..1. */
  pressure: number;
  /** Tilt magnitude in radians (0 = upright). */
  tilt: number;
  /** Tilt direction in document space, radians. */
  azimuth: number;
  /** Pen speed normalised to 0 (resting) .. 1 (fast). */
  velocity: number;
  /** Direction of travel in document space, radians; set by the spacer. */
  direction: number;
  /** Timestamp in milliseconds. */
  t: number;
}

/** Straight (non-premultiplied) colour, components 0..1. */
export type Rgb = readonly [number, number, number];

/** One brush dab ready for the renderer, in document pixels. */
export interface Stamp {
  x: number;
  y: number;
  /** Major-axis diameter. */
  size: number;
  /** Minor / major axis ratio, 0..1. */
  roundness: number;
  /** Rotation of the major axis, radians. */
  angle: number;
  /** Dab alpha, 0..1. */
  alpha: number;
  r: number;
  g: number;
  b: number;
}

export type DynamicInput = 'pressure' | 'tilt' | 'velocity';

/** Brush properties that can be driven by an input through a curve. */
export type DynamicProperty = 'size' | 'flow' | 'opacity' | 'scatter' | 'jitter' | 'angle' | 'roundness';

/** Multiplies a property by `curve(input)`; curve output is 0..1. */
export interface DynamicMapping {
  input: DynamicInput;
  curve: CurvePoint[];
}

export type ShapeId = 'round' | 'flat' | 'chalk' | 'bristle' | 'speckle';
export type GrainId = 'none' | 'paper' | 'canvas' | 'speckle';

export interface BrushDef {
  id: string;
  /** Dab outline. `round` is computed from `hardness`; the rest are textures. */
  shape: ShapeId;
  /** Edge hardness of the round shape, 0 (soft) .. 1 (hard). */
  hardness: number;
  /** Surface texture the dabs are rubbed through. */
  grain: GrainId;
  /** Grain feature size in document pixels per texture repeat. */
  grainScale: number;
  /** 0 = no grain, 1 = grain fully gates the dab. */
  grainStrength: number;
  /** Default diameter, document pixels. */
  size: number;
  /** Distance between dabs as a fraction of the dab's minor diameter. */
  spacing: number;
  /** Alpha of a single dab, 0..1. */
  flow: number;
  /** Random offset of each dab, as a fraction of its diameter. */
  scatter: number;
  /** Random variation of dab size, flow and angle, 0..1. */
  jitter: number;
  /** Minor / major axis ratio of the dab, 0..1. */
  roundness: number;
  /** Base rotation of the dab, radians. */
  angle: number;
  /** What the dab's rotation follows. */
  rotation: 'fixed' | 'direction' | 'tilt';
  /** How much canvas colour the brush picks up per dab, 0..1. */
  wetPickup: number;
  /** How much of its own paint the brush carries, 0 (none, pure smudge) .. 1. */
  wetLoad: number;
  /** Extra stabiliser strength this brush asks for, 0..1. */
  stabilizer: number;
  dynamics: Partial<Record<DynamicProperty, DynamicMapping[]>>;
}

export type ToolMode = 'paint' | 'erase' | 'smudge';
