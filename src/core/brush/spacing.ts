import { lerp } from '../math/curve';
import { lerpAngle } from '../math/tilt';
import type { StrokeSample } from './types';

export function lerpSample(a: StrokeSample, b: StrokeSample, t: number): StrokeSample {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    pressure: lerp(a.pressure, b.pressure, t),
    tilt: lerp(a.tilt, b.tilt, t),
    azimuth: lerpAngle(a.azimuth, b.azimuth, t),
    t: lerp(a.t, b.t, t),
  };
}

/**
 * Places dabs at even arc-length intervals along a polyline that arrives
 * piece by piece. The leftover distance is carried between calls, so the
 * spacing stays even across input events and no gaps open at their seams.
 */
export class StampSpacer {
  private started = false;
  private untilNext = 0;
  private last: StrokeSample | null = null;

  /** @param spacingAt distance to the following dab, given the dab just placed. */
  constructor(private readonly spacingAt: (s: StrokeSample) => number) {}

  /** Independent copy; used to lay out a preview without disturbing the stroke. */
  clone(): StampSpacer {
    const c = new StampSpacer(this.spacingAt);
    c.started = this.started;
    c.untilNext = this.untilNext;
    c.last = this.last;
    return c;
  }

  /** Feeds the next polyline vertices and emits the dabs that fall on them. */
  feed(points: readonly StrokeSample[], emit: (s: StrokeSample) => void): void {
    for (const p of points) {
      if (!this.started || this.last === null) {
        this.started = true;
        this.last = p;
        emit(p);
        this.untilNext = this.spacingAt(p);
        continue;
      }
      const a = this.last;
      const length = Math.hypot(p.x - a.x, p.y - a.y);
      let travelled = 0;
      while (length > 0 && travelled + this.untilNext <= length) {
        travelled += this.untilNext;
        const s = lerpSample(a, p, travelled / length);
        emit(s);
        this.untilNext = this.spacingAt(s);
      }
      this.untilNext -= length - travelled;
      this.last = p;
    }
  }
}
