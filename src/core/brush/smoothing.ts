import { lerpSample } from './spacing';
import type { StrokeSample } from './types';

const mid = (a: StrokeSample, b: StrokeSample): StrokeSample => lerpSample(a, b, 0.5);

/** Flattens the quadratic Bezier a -> c (control b) into line vertices, excluding `a`. */
function flattenQuad(a: StrokeSample, b: StrokeSample, c: StrokeSample, step: number): StrokeSample[] {
  const approxLength = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y);
  const n = Math.max(1, Math.min(64, Math.ceil(approxLength / step)));
  const out: StrokeSample[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push(lerpSample(lerpSample(a, b, t), lerpSample(b, c, t), t));
  }
  return out;
}

/**
 * Rounds the corners of the raw input polyline as it arrives: each raw point
 * becomes the control point of a quadratic curve joining the midpoints of its
 * two neighbouring segments. The curve passes through every midpoint with a
 * continuous tangent, and it is final as soon as the next point arrives, so
 * committed ink never changes afterwards.
 *
 * The stretch between the last midpoint and the pen tip is not final yet;
 * `tail()` returns it so it can be drawn as a temporary preview.
 */
export class StrokeSmoother {
  private prev: StrokeSample | null = null;
  private cur: StrokeSample | null = null;

  /** @param step maximum length of a flattened piece, document pixels. */
  constructor(private readonly step = 2) {}

  /** Adds a raw sample; returns newly final polyline vertices. */
  push(s: StrokeSample): StrokeSample[] {
    if (this.cur === null) {
      this.cur = s;
      return [s];
    }
    if (s.x === this.cur.x && s.y === this.cur.y) {
      // Stationary pen: keep the newest pressure and tilt without adding length.
      this.cur = { ...s };
      return [];
    }
    let out: StrokeSample[];
    if (this.prev === null) {
      out = [mid(this.cur, s)];
    } else {
      out = flattenQuad(mid(this.prev, this.cur), this.cur, mid(this.cur, s), this.step);
    }
    this.prev = this.cur;
    this.cur = s;
    return out;
  }

  /** Vertices from the last final point to the pen tip (not final). */
  tail(): StrokeSample[] {
    if (this.cur === null || this.prev === null) return [];
    return [this.cur];
  }

  /** Ends the stroke; returns the closing vertices up to the pen tip. */
  finish(): StrokeSample[] {
    const out = this.tail();
    this.prev = null;
    this.cur = null;
    return out;
  }
}
