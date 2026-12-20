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

/**
 * Samples a smooth monotone curve through the control points (Fritsch-Carlson
 * cubic interpolation) into a piecewise-linear lookup curve. The result never
 * overshoots its control points, so a pressure curve stays within 0..1 and
 * never runs backwards.
 */
export function monotoneCurve(points: readonly CurvePoint[], samples = 33): CurvePoint[] {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const n = pts.length;
  if (n < 2) return pts.map((p) => ({ ...p }));
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = Math.max(1e-6, pts[i + 1]!.x - pts[i]!.x);
    dx.push(h);
    slope.push((pts[i + 1]!.y - pts[i]!.y) / h);
  }
  const tangent: number[] = [slope[0]!];
  for (let i = 1; i < n - 1; i++) {
    tangent.push(slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2);
  }
  tangent.push(slope[n - 2]!);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i]! / slope[i]!;
    const b = tangent[i + 1]! / slope[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      tangent[i] = k * a * slope[i]!;
      tangent[i + 1] = k * b * slope[i]!;
    }
  }
  const x0 = pts[0]!.x;
  const x1 = pts[n - 1]!.x;
  const out: CurvePoint[] = [];
  let seg = 0;
  for (let i = 0; i < samples; i++) {
    const x = lerp(x0, x1, i / (samples - 1));
    while (seg < n - 2 && x > pts[seg + 1]!.x) seg++;
    const h = dx[seg]!;
    const t = clamp((x - pts[seg]!.x) / h, 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * pts[seg]!.y +
      (t3 - 2 * t2 + t) * h * tangent[seg]! +
      (-2 * t3 + 3 * t2) * pts[seg + 1]!.y +
      (t3 - t2) * h * tangent[seg + 1]!;
    out.push({ x, y });
  }
  return out;
}
