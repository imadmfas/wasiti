import { describe, expect, it } from 'vitest';
import { StampSpacer } from '../src/core/brush/spacing';
import { DEFAULT_BRUSH, stampFromSample, stampSize, stampSpacing } from '../src/core/brush/dynamics';
import type { StrokeSample } from '../src/core/brush/types';

const pt = (x: number, y: number, pressure = 1): StrokeSample => ({ x, y, pressure, tilt: 0, azimuth: 0, t: 0 });

function collect(spacer: StampSpacer, points: StrokeSample[]): StrokeSample[] {
  const out: StrokeSample[] = [];
  spacer.feed(points, (s) => out.push(s));
  return out;
}

describe('StampSpacer', () => {
  it('places dabs at even intervals along a line', () => {
    const dabs = collect(new StampSpacer(() => 10), [pt(0, 0), pt(100, 0)]);
    expect(dabs.map((d) => d.x)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  });

  it('gives the same dabs however the line is split into events', () => {
    const whole = collect(new StampSpacer(() => 7), [pt(0, 0), pt(100, 0)]);
    const spacer = new StampSpacer(() => 7);
    const pieces = [
      ...collect(spacer, [pt(0, 0), pt(3, 0)]),
      ...collect(spacer, [pt(11, 0)]),
      ...collect(spacer, [pt(11.5, 0), pt(64, 0)]),
      ...collect(spacer, [pt(100, 0)]),
    ];
    expect(pieces.length).toBe(whole.length);
    pieces.forEach((d, i) => expect(d.x).toBeCloseTo(whole[i]!.x, 6));
  });

  it('carries distance around corners', () => {
    const dabs = collect(new StampSpacer(() => 10), [pt(0, 0), pt(15, 0), pt(15, 15)]);
    expect(dabs.length).toBe(4);
    expect(dabs[2]!.x).toBeCloseTo(15);
    expect(dabs[2]!.y).toBeCloseTo(5);
    expect(dabs[3]!.y).toBeCloseTo(15);
  });

  it('emits a single dab for a tap', () => {
    expect(collect(new StampSpacer(() => 10), [pt(5, 5)]).length).toBe(1);
  });

  it('interpolates pressure along the segment', () => {
    const dabs = collect(new StampSpacer(() => 50), [pt(0, 0, 0), pt(100, 0, 1)]);
    expect(dabs.map((d) => d.pressure)).toEqual([0, 0.5, 1]);
  });

  it('leaves no gap wider than the spacing', () => {
    const spacer = new StampSpacer((s) => stampSpacing(s, DEFAULT_BRUSH));
    const pts: StrokeSample[] = [];
    for (let i = 0; i <= 40; i++) pts.push(pt(i * 9, Math.sin(i / 3) * 30, 0.1 + (0.9 * i) / 40));
    const dabs = collect(spacer, pts);
    for (let i = 1; i < dabs.length; i++) {
      const gap = Math.hypot(dabs[i]!.x - dabs[i - 1]!.x, dabs[i]!.y - dabs[i - 1]!.y);
      expect(gap).toBeLessThanOrEqual(stampSpacing(dabs[i - 1]!, DEFAULT_BRUSH) + 1e-6);
    }
  });

  it('clone previews without advancing the original', () => {
    const spacer = new StampSpacer(() => 10);
    collect(spacer, [pt(0, 0), pt(14, 0)]);
    const preview = collect(spacer.clone(), [pt(40, 0)]);
    const real = collect(spacer, [pt(40, 0)]);
    expect(preview.map((d) => d.x)).toEqual(real.map((d) => d.x));
  });
});

describe('brush dynamics', () => {
  it('grows width and flow with pressure', () => {
    const light = stampFromSample(pt(0, 0, 0.1), DEFAULT_BRUSH);
    const heavy = stampFromSample(pt(0, 0, 0.9), DEFAULT_BRUSH);
    expect(heavy.size).toBeGreaterThan(light.size);
    expect(heavy.alpha).toBeGreaterThan(light.alpha);
  });
  it('widens, stretches and lightens the dab with tilt', () => {
    const upright = stampFromSample(pt(0, 0, 0.5), DEFAULT_BRUSH);
    const leaning = stampFromSample({ ...pt(0, 0, 0.5), tilt: Math.PI / 4, azimuth: 1 }, DEFAULT_BRUSH);
    expect(upright.aspect).toBe(1);
    expect(leaning.aspect).toBeGreaterThan(1);
    expect(leaning.size).toBeGreaterThan(upright.size);
    expect(leaning.alpha).toBeLessThan(upright.alpha);
    expect(leaning.angle).toBe(1);
  });
  it('never returns a zero-size dab', () => {
    expect(stampSize(pt(0, 0, 0), { ...DEFAULT_BRUSH, size: 0.1 })).toBeGreaterThan(0);
  });
});
