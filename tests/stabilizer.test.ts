import { describe, expect, it } from 'vitest';
import { PaintReservoir } from '../src/core/brush/mixing';
import { Stabilizer } from '../src/core/brush/stabilizer';
import { evalCurve, monotoneCurve } from '../src/core/math/curve';
import { sample } from './helpers';

/** A horizontal line with a vertical zigzag of the given amplitude, one sample every 8 ms. */
function zigzag(amplitude: number, count = 60) {
  return Array.from({ length: count }, (_, i) => sample(i * 5, i % 2 === 0 ? amplitude : -amplitude, { t: i * 8 }));
}

const wobble = (ys: number[]): number => {
  let sum = 0;
  for (let i = 1; i < ys.length; i++) sum += Math.abs(ys[i]! - ys[i - 1]!);
  return sum / (ys.length - 1);
};

describe('Stabilizer', () => {
  it('passes samples through unchanged at zero strength', () => {
    const s = new Stabilizer(0);
    for (const p of zigzag(4, 10)) expect(s.push(p)).toBe(p);
    expect(s.finish()).toEqual([]);
  });

  it('removes most hand wobble at light and heavy strength', () => {
    const input = zigzag(4);
    const run = (strength: number): number => {
      const s = new Stabilizer(strength);
      return wobble(input.map((p) => s.push(p).y).slice(10));
    };
    const raw = wobble(input.map((p) => p.y));
    expect(run(0.1)).toBeLessThan(raw * 0.5);
    expect(run(0.3)).toBeLessThan(raw * 0.1);
    expect(run(1)).toBeLessThan(raw * 0.1);
  });

  it('lags further behind the pen at higher strength', () => {
    const lag = (strength: number): number => {
      const s = new Stabilizer(strength);
      let out = sample(0, 0);
      for (let i = 0; i <= 60; i++) out = s.push(sample(i * 10, 0, { t: i * 8 }));
      return 600 - out.x;
    };
    expect(lag(0.2)).toBeGreaterThan(0);
    expect(lag(1)).toBeGreaterThan(lag(0.2) * 3);
  });

  it('trails the pen while moving and catches up exactly on finish', () => {
    const s = new Stabilizer(0.8);
    let last = sample(0, 0);
    for (let i = 0; i <= 30; i++) last = s.push(sample(i * 10, 0, { t: i * 8 }));
    expect(last.x).toBeLessThan(300);
    expect(s.penTip).toMatchObject({ x: 300, y: 0 });
    const tail = s.finish();
    expect(tail.length).toBeGreaterThan(0);
    expect(tail[tail.length - 1]).toMatchObject({ x: 300, y: 0 });
    for (let i = 1; i < tail.length; i++) expect(tail[i]!.x).toBeGreaterThan(tail[i - 1]!.x);
  });

  it('gives the same path whatever the event rate', () => {
    const at = (stepMs: number): number => {
      const s = new Stabilizer(0.6);
      let out = sample(0, 0);
      for (let t = 0; t <= 240; t += stepMs) out = s.push(sample(t, 0, { t }));
      return out.x;
    };
    expect(at(4)).toBeCloseTo(at(16), 0);
  });

  it('settles on a pen that stops moving', () => {
    const s = new Stabilizer(1);
    s.push(sample(0, 0, { t: 0 }));
    let out = sample(0, 0);
    for (let i = 1; i <= 200; i++) out = s.push(sample(50, 20, { t: i * 8 }));
    expect(out.x).toBeCloseTo(50, 1);
    expect(out.y).toBeCloseTo(20, 1);
  });
});

describe('PaintReservoir', () => {
  const empty = { r: 0, g: 0, b: 0, a: 0 };
  const blue = { r: 0, g: 0, b: 1, a: 1 };

  it('lays down the brush colour on an empty canvas', () => {
    const r = new PaintReservoir([1, 0, 0], 0.4, 1);
    const dab = r.dab(empty);
    expect(dab.r).toBeCloseTo(1);
    expect(dab.b).toBeCloseTo(0);
    expect(dab.a).toBeGreaterThan(0.5);
  });

  it('drifts toward the canvas colour while painting over it', () => {
    const r = new PaintReservoir([1, 0, 0], 0.4, 0.5);
    let dab = r.dab(blue);
    const firstBlue = dab.b;
    for (let i = 0; i < 20; i++) dab = r.dab(blue);
    expect(firstBlue).toBeGreaterThan(0);
    expect(dab.b).toBeGreaterThan(firstBlue);
    expect(dab.r).toBeGreaterThan(0);
  });

  it('returns to its own colour after leaving the paint', () => {
    const r = new PaintReservoir([1, 0, 0], 0.4, 0.8);
    for (let i = 0; i < 10; i++) r.dab(blue);
    let dab = r.dab(empty);
    for (let i = 0; i < 40; i++) dab = r.dab(empty);
    expect(dab.b).toBeLessThan(0.02);
    expect(dab.r).toBeGreaterThan(0.98);
  });

  it('as a smudge tool, lays nothing on an empty canvas', () => {
    const r = new PaintReservoir([1, 0, 0], 0.7, 0);
    for (let i = 0; i < 5; i++) expect(r.dab(empty).a).toBe(0);
  });

  it('as a smudge tool, carries picked-up colour and fades it out', () => {
    const r = new PaintReservoir([1, 0, 0], 0.7, 0);
    for (let i = 0; i < 6; i++) r.dab(blue);
    const first = r.dab(empty);
    expect(first.b).toBeCloseTo(1);
    expect(first.r).toBeCloseTo(0);
    expect(first.a).toBeGreaterThan(0.2);
    let later = first;
    for (let i = 0; i < 6; i++) later = r.dab(empty);
    expect(later.a).toBeLessThan(first.a * 0.01);
  });

  it('keeps every component within range', () => {
    const r = new PaintReservoir([0.3, 0.9, 0.1], 0.9, 0.6);
    for (let i = 0; i < 100; i++) {
      const dab = r.dab(i % 3 === 0 ? blue : { r: 1, g: 1, b: 0, a: 0.5 });
      for (const v of [dab.r, dab.g, dab.b, dab.a]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});

describe('monotoneCurve', () => {
  it('passes through its control points', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.6 },
      { x: 0.75, y: 0.7 },
      { x: 1, y: 1 },
    ];
    const lut = monotoneCurve(pts, 41);
    for (const p of pts) expect(evalCurve(lut, p.x)).toBeCloseTo(p.y, 2);
  });

  it('never overshoots or runs backwards', () => {
    const lut = monotoneCurve(
      [
        { x: 0, y: 0 },
        { x: 0.1, y: 0.9 },
        { x: 0.9, y: 0.95 },
        { x: 1, y: 1 },
      ],
      65,
    );
    for (let i = 1; i < lut.length; i++) {
      expect(lut[i]!.y).toBeGreaterThanOrEqual(lut[i - 1]!.y - 1e-9);
      expect(lut[i]!.y).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('is the identity for points on the diagonal', () => {
    const lut = monotoneCurve([0, 1 / 3, 2 / 3, 1].map((v) => ({ x: v, y: v })));
    for (const x of [0.1, 0.5, 0.83]) expect(evalCurve(lut, x)).toBeCloseTo(x, 5);
  });

  it('holds flat segments flat', () => {
    const lut = monotoneCurve([
      { x: 0, y: 0 },
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
      { x: 1, y: 1 },
    ]);
    expect(evalCurve(lut, 0.5)).toBeCloseTo(0.5, 5);
  });
});
