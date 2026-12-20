import { describe, expect, it } from 'vitest';
import { StrokeSmoother } from '../src/core/brush/smoothing';
import { DEFAULT_PREDICT, predictPoints } from '../src/core/brush/predict';
import { lerpAngle, tiltFromEvent } from '../src/core/math/tilt';
import type { StrokeSample } from '../src/core/brush/types';
import { sample as pt } from './helpers';

function run(points: StrokeSample[]): StrokeSample[] {
  const s = new StrokeSmoother(2);
  const out: StrokeSample[] = [];
  for (const p of points) out.push(...s.push(p));
  out.push(...s.finish());
  return out;
}

describe('StrokeSmoother', () => {
  it('starts and ends exactly on the first and last input points', () => {
    const out = run([pt(0, 0), pt(10, 0), pt(10, 10), pt(30, 12)]);
    expect(out[0]).toMatchObject({ x: 0, y: 0 });
    expect(out[out.length - 1]).toMatchObject({ x: 30, y: 12 });
  });

  it('keeps a straight line straight', () => {
    const out = run([pt(0, 0), pt(10, 5), pt(20, 10), pt(30, 15)]);
    for (const p of out) expect(p.y).toBeCloseTo(p.x / 2, 6);
  });

  it('passes through every input point, corners included', () => {
    const input = [pt(0, 0), pt(20, 0), pt(20, 20), pt(55, 21), pt(60, -8)];
    const out = run(input);
    for (const p of input) expect(out.some((o) => o.x === p.x && o.y === p.y)).toBe(true);
  });

  it('stays close to the drawn path and does not loop on uneven spacing', () => {
    const input = [pt(0, 0), pt(100, 0), pt(101, 0), pt(101, 100)];
    for (const p of run(input)) {
      expect(p.x).toBeGreaterThan(-3);
      expect(p.x).toBeLessThan(104);
      expect(p.y).toBeGreaterThan(-3);
      expect(p.y).toBeLessThan(103);
    }
  });

  it('produces pieces no longer than about the step', () => {
    const out = run([pt(0, 0), pt(40, 0), pt(40, 40), pt(0, 40)]);
    for (let i = 1; i < out.length; i++) {
      expect(Math.hypot(out[i]!.x - out[i - 1]!.x, out[i]!.y - out[i - 1]!.y)).toBeLessThan(3);
    }
  });

  it('never revises points it already returned', () => {
    const s = new StrokeSmoother(2);
    const a = [...s.push(pt(0, 0)), ...s.push(pt(10, 0)), ...s.push(pt(10, 10))];
    const snapshot = JSON.stringify(a);
    s.push(pt(-50, 80));
    expect(JSON.stringify(a)).toBe(snapshot);
  });

  it('exposes the unfinished tail up to the pen tip', () => {
    const s = new StrokeSmoother(2);
    s.push(pt(0, 0));
    expect(s.tail()).toEqual([]);
    s.push(pt(10, 0));
    const tail = s.tail();
    expect(tail[tail.length - 1]).toMatchObject({ x: 10, y: 0 });
  });

  it('adds no length for a stationary pen and yields one point for a tap', () => {
    const s = new StrokeSmoother(2);
    expect(s.push(pt(5, 5)).length).toBe(1);
    expect(s.push(pt(5, 5)).length).toBe(0);
    expect(s.finish().length).toBe(0);
  });
});

describe('predictPoints', () => {
  it('extends a steady motion along its direction', () => {
    const history = [0, 1, 2, 3].map((i) => ({ x: i * 8, y: i * 4, t: i * 8 }));
    const out = predictPoints(history);
    expect(out.length).toBe(DEFAULT_PREDICT.steps);
    const last = out[out.length - 1]!;
    expect(last.x).toBeCloseTo(24 + 16, 5);
    expect(last.y).toBeCloseTo(12 + 8, 5);
  });
  it('returns nothing for a resting pen or too little history', () => {
    expect(predictPoints([{ x: 0, y: 0, t: 0 }])).toEqual([]);
    expect(predictPoints([0, 1, 2].map((i) => ({ x: 5, y: 5, t: i * 8 })))).toEqual([]);
  });
  it('caps the predicted distance', () => {
    const history = [0, 1, 2].map((i) => ({ x: i * 400, y: 0, t: i * 8 }));
    const out = predictPoints(history);
    expect(out[out.length - 1]!.x - 800).toBeLessThanOrEqual(DEFAULT_PREDICT.maxDistance + 1e-9);
  });
  it('ignores samples with non-increasing timestamps', () => {
    const out = predictPoints([
      { x: 0, y: 0, t: 0 },
      { x: 10, y: 0, t: 0 },
    ]);
    expect(out).toEqual([]);
  });
});

describe('tilt', () => {
  it('is upright at zero tilt', () => {
    expect(tiltFromEvent(0, 0).magnitude).toBe(0);
  });
  it('derives magnitude and direction from tiltX/tiltY', () => {
    const right = tiltFromEvent(45, 0);
    expect(right.magnitude).toBeCloseTo(Math.PI / 4);
    expect(right.azimuth).toBeCloseTo(0);
    const down = tiltFromEvent(0, 30);
    expect(down.magnitude).toBeCloseTo(Math.PI / 6);
    expect(down.azimuth).toBeCloseTo(Math.PI / 2);
  });
  it('prefers altitude and azimuth angles when present', () => {
    const t = tiltFromEvent(0, 0, Math.PI / 3, 2);
    expect(t.magnitude).toBeCloseTo(Math.PI / 6);
    expect(t.azimuth).toBe(2);
  });
  it('interpolates angles along the short arc', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
  });
});
