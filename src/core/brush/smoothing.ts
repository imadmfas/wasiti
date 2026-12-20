import { lerp } from '../math/curve';
import { lerpSample } from './spacing';
import type { StrokeSample } from './types';

const KNOT_EPSILON = 1e-4;

/** Centripetal knot interval between two points: the square root of their distance. */
const interval = (a: StrokeSample, b: StrokeSample): number =>
  Math.max(KNOT_EPSILON, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));

/**
 * Flattens the centripetal Catmull-Rom segment p1 -> p2 (neighbours p0 and
 * p3) into line vertices, excluding p1 and ending exactly on p2. Pressure,
 * tilt and the other attributes are interpolated linearly along the segment.
 */
function flattenSegment(
  p0: StrokeSample,
  p1: StrokeSample,
  p2: StrokeSample,
  p3: StrokeSample,
  step: number,
): StrokeSample[] {
  const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const count = Math.max(1, Math.min(64, Math.ceil(length / step)));
  const t0 = 0;
  const t1 = t0 + interval(p0, p1);
  const t2 = t1 + interval(p1, p2);
  const t3 = t2 + interval(p2, p3);
  const out: StrokeSample[] = [];
  for (let i = 1; i <= count; i++) {
    const f = i / count;
    const s = lerpSample(p1, p2, f);
    if (i === count) {
      s.x = p2.x;
      s.y = p2.y;
    } else {
      const t = lerp(t1, t2, f);
      const axis = (a: number, b: number, c: number, d: number): number => {
        const a1 = lerp(a, b, (t - t0) / (t1 - t0));
        const a2 = lerp(b, c, (t - t1) / (t2 - t1));
        const a3 = lerp(c, d, (t - t2) / (t3 - t2));
        const b1 = lerp(a1, a2, (t - t0) / (t2 - t0));
        const b2 = lerp(a2, a3, (t - t1) / (t3 - t1));
        return lerp(b1, b2, (t - t1) / (t2 - t1));
      };
      s.x = axis(p0.x, p1.x, p2.x, p3.x);
      s.y = axis(p0.y, p1.y, p2.y, p3.y);
    }
    out.push(s);
  }
  return out;
}

/**
 * Joins the raw input points with a smooth curve that passes through every
 * one of them, so the ink is exactly where the pen or finger went: corners
 * stay where they were drawn and nothing is pulled inward. The centripetal
 * form does not overshoot or loop when points are unevenly spaced.
 *
 * A segment is final once the point after it is known, and committed ink
 * never changes afterwards. The newest segment is not final yet; `tail()`
 * returns it so it can be drawn as a temporary preview.
 */
export class StrokeSmoother {
  private readonly points: StrokeSample[] = [];

  /** @param step maximum length of a flattened piece, document pixels. */
  constructor(private readonly step = 2) {}

  /** Adds a raw sample; returns newly final polyline vertices. */
  push(s: StrokeSample): StrokeSample[] {
    const pts = this.points;
    const n = pts.length;
    if (n === 0) {
      pts.push(s);
      return [s];
    }
    const last = pts[n - 1]!;
    if (s.x === last.x && s.y === last.y) {
      // Stationary pen: keep the newest pressure and tilt without adding length.
      pts[n - 1] = { ...s };
      return [];
    }
    pts.push(s);
    if (pts.length > 4) pts.shift();
    const m = pts.length;
    if (m < 3) return [];
    // The segment before the newest one now has both neighbours.
    return flattenSegment(pts[m - 4] ?? pts[m - 3]!, pts[m - 3]!, pts[m - 2]!, pts[m - 1]!, this.step);
  }

  private lastSegment(): StrokeSample[] {
    const pts = this.points;
    const m = pts.length;
    if (m < 2) return [];
    return flattenSegment(pts[m - 3] ?? pts[m - 2]!, pts[m - 2]!, pts[m - 1]!, pts[m - 1]!, this.step);
  }

  /** Vertices from the last final point to the pen tip (not final). */
  tail(): StrokeSample[] {
    return this.lastSegment();
  }

  /** Ends the stroke; returns the closing vertices up to the pen tip. */
  finish(): StrokeSample[] {
    const out = this.lastSegment();
    this.points.length = 0;
    return out;
  }
}
