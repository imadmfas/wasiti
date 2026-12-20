import { clamp } from '../math/curve';
import { lerpSample } from './spacing';
import type { StrokeSample } from './types';

/** Time constant at full strength, milliseconds. */
const MAX_TAU_MS = 140;

/**
 * Stroke stabiliser: the drawn point follows the pen through a low-pass
 * filter whose time constant grows with `strength`. Because the filter works
 * in time rather than per event, the result does not depend on how many
 * events per second the device reports.
 *
 * The drawn point trails the pen while it moves; `finish` returns the
 * catch-up path so the stroke always ends exactly where the pen lifted, and
 * the caller previews the gap between `current` and the pen tip meanwhile.
 */
export class Stabilizer {
  private state: StrokeSample | null = null;
  private target: StrokeSample | null = null;

  /** @param strength 0 (off) .. 1 (heaviest smoothing). */
  constructor(private readonly strength: number) {}

  get enabled(): boolean {
    return this.strength > 0.001;
  }

  /** Feeds a raw sample; returns the stabilised sample to draw. */
  push(sample: StrokeSample): StrokeSample {
    const previousTarget = this.target;
    this.target = sample;
    if (!this.enabled || this.state === null || previousTarget === null) {
      this.state = sample;
      return sample;
    }
    const tau = clamp(this.strength, 0, 1) * MAX_TAU_MS;
    // Several samples can share one timestamp; treat them as 1 ms apart.
    const dt = Math.max(1, sample.t - previousTarget.t);
    const decay = Math.exp(-dt / tau);
    const next = lerpSample(this.state, sample, 1 - decay);
    // Position uses the exact response to a pen moving in a straight line
    // during the step, which is what makes the result independent of how
    // often the device reports.
    const follow = (from: number, to: number, state: number): number => {
      const lag = ((to - from) / dt) * tau;
      return to - lag + (state - from + lag) * decay;
    };
    next.x = follow(previousTarget.x, sample.x, this.state.x);
    next.y = follow(previousTarget.y, sample.y, this.state.y);
    next.t = sample.t;
    this.state = next;
    return next;
  }

  /** The point the stroke has reached so far. */
  get current(): StrokeSample | null {
    return this.state;
  }

  /** The latest raw pen position. */
  get penTip(): StrokeSample | null {
    return this.target;
  }

  /** Ends the stroke; returns the samples that carry it to the pen tip. */
  finish(): StrokeSample[] {
    const from = this.state;
    const to = this.target;
    this.state = null;
    this.target = null;
    if (!from || !to || !this.enabled) return [];
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance < 0.01) return [];
    const steps = Math.max(1, Math.min(8, Math.ceil(distance / 6)));
    const out: StrokeSample[] = [];
    for (let i = 1; i <= steps; i++) out.push(lerpSample(from, to, i / steps));
    return out;
  }
}
