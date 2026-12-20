/** A response curve defined by control points in the unit square. */
export interface CurvePoint {
  x: number;
  y: number;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Evaluates a piecewise-linear curve. Points must be sorted by x.
 * Input outside the first/last point is clamped to the end values.
 */
export function evalCurve(points: readonly CurvePoint[], x: number): number {
  const n = points.length;
  if (n === 0) return x;
  const first = points[0]!;
  const last = points[n - 1]!;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  for (let i = 1; i < n; i++) {
    const b = points[i]!;
    if (x <= b.x) {
      const a = points[i - 1]!;
      const span = b.x - a.x;
      return span <= 0 ? b.y : lerp(a.y, b.y, (x - a.x) / span);
    }
  }
  return last.y;
}

/**
 * Builds a pressure curve from a single "softness" value in [-1, 1].
 * 0 is linear; positive values reach full output with a lighter hand,
 * negative values demand a firmer hand.
 */
export function softnessCurve(softness: number, samples = 17): CurvePoint[] {
  const exponent = Math.pow(4, -clamp(softness, -1, 1));
  const points: CurvePoint[] = [];
  for (let i = 0; i < samples; i++) {
    const x = i / (samples - 1);
    points.push({ x, y: Math.pow(x, exponent) });
  }
  return points;
}

export interface PressureOptions {
  curve: readonly CurvePoint[];
  /** Used when the device reports no usable pressure. */
  defaultPressure: number;
}

/**
 * Turns a raw PointerEvent pressure into the value the brush uses.
 * Mouse and touch never report real pressure (the spec gives 0.5 or 0),
 * and a pen that is down but reports exactly 0 has no pressure sensor.
 * The fallback value is used as-is; the curve only shapes real readings.
 */
export function resolvePressure(raw: number, pointerType: string, opts: PressureOptions): number {
  const hasPressure = pointerType === 'pen' && raw > 0;
  if (!hasPressure) return clamp(opts.defaultPressure, 0, 1);
  return clamp(evalCurve(opts.curve, clamp(raw, 0, 1)), 0, 1);
}
