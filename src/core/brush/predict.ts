export interface TimedPoint {
  x: number;
  y: number;
  t: number;
}

export interface PredictOptions {
  /** How far ahead to predict, milliseconds. */
  horizonMs: number;
  /** Number of points returned along the predicted path. */
  steps: number;
  /** Speeds below this (px/ms) return no prediction. */
  minSpeed: number;
  /** Upper bound on the predicted distance, pixels. */
  maxDistance: number;
}

export const DEFAULT_PREDICT: PredictOptions = {
  horizonMs: 16,
  steps: 2,
  minSpeed: 0.05,
  maxDistance: 48,
};

/**
 * Short look-ahead from pen speed and direction, for browsers that do not
 * supply predicted pointer events. Velocity is a recency-weighted average of
 * the last few segments, which keeps the direction steady without lagging
 * behind turns; the result is only ever drawn as a temporary preview.
 */
export function predictPoints(history: readonly TimedPoint[], opts: PredictOptions = DEFAULT_PREDICT): TimedPoint[] {
  const n = history.length;
  if (n < 2) return [];
  let vx = 0;
  let vy = 0;
  let weightSum = 0;
  const first = Math.max(1, n - 4);
  for (let i = first; i < n; i++) {
    const a = history[i - 1]!;
    const b = history[i]!;
    const dt = b.t - a.t;
    if (dt <= 0) continue;
    const w = i - first + 1;
    vx += ((b.x - a.x) / dt) * w;
    vy += ((b.y - a.y) / dt) * w;
    weightSum += w;
  }
  if (weightSum === 0) return [];
  vx /= weightSum;
  vy /= weightSum;
  const speed = Math.hypot(vx, vy);
  if (speed < opts.minSpeed) return [];
  const last = history[n - 1]!;
  const reach = Math.min(speed * opts.horizonMs, opts.maxDistance);
  const out: TimedPoint[] = [];
  for (let i = 1; i <= opts.steps; i++) {
    const f = i / opts.steps;
    out.push({
      x: last.x + (vx / speed) * reach * f,
      y: last.y + (vy / speed) * reach * f,
      t: last.t + opts.horizonMs * f,
    });
  }
  return out;
}
