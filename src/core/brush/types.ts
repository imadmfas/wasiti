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
  /** Timestamp in milliseconds. */
  t: number;
}

/** One brush dab ready for the renderer, in document pixels. */
export interface Stamp {
  x: number;
  y: number;
  /** Minor-axis diameter in document pixels. */
  size: number;
  /** Rotation of the major axis, radians. */
  angle: number;
  /** Major/minor axis ratio, >= 1. */
  aspect: number;
  /** Per-dab flow, 0..1. */
  alpha: number;
}

/** Parameters of the single phase-2 brush. */
export interface BrushParams {
  /** Diameter at full pressure, document pixels. */
  size: number;
  /** Stroke opacity cap, 0..1. */
  opacity: number;
  /** 0 = fully soft edge, 1 = hard edge. */
  hardness: number;
  /** Distance between dabs as a fraction of the dab diameter. */
  spacing: number;
  /** Diameter at zero pressure as a fraction of `size`. */
  minSizeRatio: number;
  /** Flow at zero pressure; flow at full pressure is `maxFlow`. */
  minFlow: number;
  maxFlow: number;
  /** How strongly tilt widens, elongates and lightens the dab, 0..1. */
  tiltInfluence: number;
}
