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
    velocity: lerp(a.velocity, b.velocity, t),
    direction: lerpAngle(a.direction, b.direction, t),
    t: lerp(a.t, b.t, t),
  };
}

/**
 * Places dabs at even arc-length intervals along a polyline that arrives
 * piece by piece. The leftover distance is carried between calls, so the
 * spacing stays even across input events and no gaps open at their seams.
 *
 * Every emitted sample carries the direction of travel. The very first dab
 * has no direction until the pen moves, so it is held back until the second
 * vertex arrives (or `finish` is called for a tap).
 */
export class StampSpacer {
  private untilNext = 0;
  private last: StrokeSample | null = null;
  private pendingFirst: StrokeSample | null = null;

  /** @param spacingAt distance to the following dab, given the dab just placed. */
  constructor(private readonly spacingAt: (s: StrokeSample) => number) {}

  /** Independent copy; used to lay out a preview without disturbing the stroke. */
  clone(): StampSpacer {
    const c = new StampSpacer(this.spacingAt);
    c.untilNext = this.untilNext;
    c.last = this.last;
    c.pendingFirst = this.pendingFirst;
    return c;
  }

  /** Feeds the next polyline vertices and emits the dabs that fall on them. */
  feed(points: readonly StrokeSample[], emit: (s: StrokeSample) => void): void {
    for (const p of points) {
      if (this.last === null) {
        this.last = p;
        this.pendingFirst = p;
        continue;
      }
      const a = this.last;
      const length = Math.hypot(p.x - a.x, p.y - a.y);
      if (length <= 0) {
        this.last = { ...p, direction: a.direction };
        continue;
      }
      const direction = Math.atan2(p.y - a.y, p.x - a.x);
      if (this.pendingFirst) {
        const first = { ...this.pendingFirst, direction };
        this.pendingFirst = null;
        emit(first);
        this.untilNext = this.spacingAt(first);
      }
      let travelled = 0;
      while (travelled + this.untilNext <= length) {
        travelled += this.untilNext;
        const s = lerpSample(a, p, travelled / length);
        s.direction = direction;
        emit(s);
        this.untilNext = this.spacingAt(s);
      }
      this.untilNext -= length - travelled;
      this.last = { ...p, direction };
    }
  }

  /** Emits the held-back first dab when the stroke ended without moving. */
  finish(emit: (s: StrokeSample) => void): void {
    if (this.pendingFirst) {
      const first = this.pendingFirst;
      this.pendingFirst = null;
      emit(first);
    }
  }
}
