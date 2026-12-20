import { describe, expect, it } from 'vitest';
import { evalCurve, resolvePressure, softnessCurve } from '../src/core/math/curve';

describe('evalCurve', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 0.5, y: 0.8 },
    { x: 1, y: 1 },
  ];
  it('interpolates between control points', () => {
    expect(evalCurve(pts, 0.25)).toBeCloseTo(0.4);
    expect(evalCurve(pts, 0.75)).toBeCloseTo(0.9);
  });
  it('clamps outside the defined range', () => {
    expect(evalCurve(pts, -1)).toBe(0);
    expect(evalCurve(pts, 2)).toBe(1);
  });
  it('returns the input for an empty curve', () => {
    expect(evalCurve([], 0.3)).toBe(0.3);
  });
});

describe('softnessCurve', () => {
  it('is linear at zero softness', () => {
    const c = softnessCurve(0);
    for (const x of [0, 0.2, 0.5, 0.9, 1]) expect(evalCurve(c, x)).toBeCloseTo(x, 5);
  });
  it('lifts the response when soft and lowers it when firm', () => {
    expect(evalCurve(softnessCurve(0.8), 0.3)).toBeGreaterThan(0.3);
    expect(evalCurve(softnessCurve(-0.8), 0.3)).toBeLessThan(0.3);
  });
  it('is monotonic and keeps the end points', () => {
    for (const s of [-1, -0.4, 0.4, 1]) {
      const c = softnessCurve(s);
      expect(c[0]!.y).toBe(0);
      expect(c[c.length - 1]!.y).toBe(1);
      for (let i = 1; i < c.length; i++) expect(c[i]!.y).toBeGreaterThanOrEqual(c[i - 1]!.y);
    }
  });
});

describe('resolvePressure', () => {
  const opts = { curve: softnessCurve(0), defaultPressure: 0.6 };
  it('uses the default for mouse and touch', () => {
    expect(resolvePressure(0.5, 'mouse', opts)).toBe(0.6);
    expect(resolvePressure(0, 'touch', opts)).toBe(0.6);
    expect(resolvePressure(1, 'touch', opts)).toBe(0.6);
  });
  it('uses the default for a pen that reports no pressure', () => {
    expect(resolvePressure(0, 'pen', opts)).toBe(0.6);
  });
  it('passes real pen pressure through the curve', () => {
    expect(resolvePressure(0.25, 'pen', opts)).toBeCloseTo(0.25);
    expect(resolvePressure(0.25, 'pen', { ...opts, curve: softnessCurve(1) })).toBeGreaterThan(0.25);
    expect(resolvePressure(3, 'pen', opts)).toBe(1);
  });
});
