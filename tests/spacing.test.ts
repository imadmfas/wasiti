import { describe, expect, it } from 'vitest';
import { dabSize, dabSpacing, dynamic, makeStamp } from '../src/core/brush/dynamics';
import { BRUSH_PRESETS, findBrush, smudgeVariant } from '../src/core/brush/presets';
import { StampSpacer } from '../src/core/brush/spacing';
import type { StrokeSample } from '../src/core/brush/types';
import { createRandom } from '../src/core/math/random';
import { plainBrush, sample as pt } from './helpers';

function collect(spacer: StampSpacer, points: StrokeSample[], finish = false): StrokeSample[] {
  const out: StrokeSample[] = [];
  spacer.feed(points, (s) => out.push(s));
  if (finish) spacer.finish((s) => out.push(s));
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

  it('holds the first dab until the direction is known', () => {
    const spacer = new StampSpacer(() => 10);
    expect(collect(spacer, [pt(5, 5)])).toEqual([]);
    const dabs = collect(spacer, [pt(5, 25)]);
    expect(dabs[0]).toMatchObject({ x: 5, y: 5 });
    expect(dabs[0]!.direction).toBeCloseTo(Math.PI / 2);
  });

  it('emits a single dab for a tap when finished', () => {
    const spacer = new StampSpacer(() => 10);
    const dabs = collect(spacer, [pt(5, 5), pt(5, 5)], true);
    expect(dabs.length).toBe(1);
    expect(collect(spacer, [], true).length).toBe(0);
  });

  it('reports the direction of travel on every dab', () => {
    const dabs = collect(new StampSpacer(() => 10), [pt(0, 0), pt(30, 0), pt(30, 30)]);
    expect(dabs[1]!.direction).toBeCloseTo(0);
    expect(dabs[dabs.length - 1]!.direction).toBeCloseTo(Math.PI / 2);
  });

  it('interpolates pressure along the segment', () => {
    const dabs = collect(new StampSpacer(() => 50), [pt(0, 0, { pressure: 0 }), pt(100, 0, { pressure: 1 })]);
    expect(dabs.map((d) => d.pressure)).toEqual([0, 0.5, 1]);
  });

  it('leaves no gap wider than the spacing for every starter brush', () => {
    for (const brush of BRUSH_PRESETS) {
      const spacer = new StampSpacer((s) => dabSpacing(s, brush, brush.size));
      const pts: StrokeSample[] = [];
      for (let i = 0; i <= 40; i++) pts.push(pt(i * 9, Math.sin(i / 3) * 30, { pressure: 0.1 + (0.9 * i) / 40 }));
      const dabs = collect(spacer, pts);
      expect(dabs.length).toBeGreaterThan(10);
      for (let i = 1; i < dabs.length; i++) {
        const gap = Math.hypot(dabs[i]!.x - dabs[i - 1]!.x, dabs[i]!.y - dabs[i - 1]!.y);
        expect(gap).toBeLessThanOrEqual(dabSpacing(dabs[i - 1]!, brush, brush.size) + 1e-6);
      }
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
  const paint = { r: 0.2, g: 0.4, b: 0.6, amount: 1 };
  const still = (): number => 0;
  const line = (y0: number, y1: number) => [
    { x: 0, y: y0 },
    { x: 1, y: y1 },
  ];

  it('returns 1 for a property with no mapping', () => {
    expect(dynamic(plainBrush(), 'size', pt(0, 0, { pressure: 0.3 }))).toBe(1);
  });

  it('maps a property through its curve for each input', () => {
    const brush = plainBrush({
      dynamics: {
        size: [{ input: 'pressure', curve: line(0.2, 1) }],
        flow: [{ input: 'velocity', curve: line(1, 0.5) }],
        roundness: [{ input: 'tilt', curve: line(1, 0.4) }],
      },
    });
    expect(dabSize(pt(0, 0, { pressure: 0 }), brush, 20)).toBeCloseTo(4);
    expect(dabSize(pt(0, 0, { pressure: 1 }), brush, 20)).toBeCloseTo(20);
    expect(makeStamp(pt(0, 0, { velocity: 1 }), brush, 20, paint, still).alpha).toBeCloseTo(0.5);
    expect(makeStamp(pt(0, 0, { tilt: Math.PI / 3 }), brush, 20, paint, still).roundness).toBeCloseTo(0.4);
  });

  it('multiplies several mappings on one property', () => {
    const brush = plainBrush({
      dynamics: {
        size: [
          { input: 'pressure', curve: line(0, 1) },
          { input: 'tilt', curve: line(0.5, 1) },
        ],
      },
    });
    expect(dabSize(pt(0, 0, { pressure: 0.5, tilt: 0 }), brush, 40)).toBeCloseTo(10);
  });

  it('rotates with the stroke direction or the tilt when asked', () => {
    const s = pt(0, 0, { direction: 1.2, azimuth: 0.7 });
    expect(makeStamp(s, plainBrush({ rotation: 'fixed', angle: 0.3 }), 20, paint, still).angle).toBeCloseTo(0.3);
    expect(makeStamp(s, plainBrush({ rotation: 'direction', angle: 0.3 }), 20, paint, still).angle).toBeCloseTo(1.5);
    expect(makeStamp(s, plainBrush({ rotation: 'tilt' }), 20, paint, still).angle).toBeCloseTo(0.7);
  });

  it('scatters and jitters within bounds and replays from a seed', () => {
    const brush = plainBrush({ scatter: 0.5, jitter: 1 });
    const a = createRandom(42);
    const b = createRandom(42);
    for (let i = 0; i < 200; i++) {
      const stamp = makeStamp(pt(100, 100), brush, 20, paint, a);
      expect(Math.abs(stamp.x - 100)).toBeLessThanOrEqual(10 + 1e-9);
      expect(Math.abs(stamp.y - 100)).toBeLessThanOrEqual(10 + 1e-9);
      expect(stamp.size).toBeGreaterThanOrEqual(10);
      expect(stamp.size).toBeLessThanOrEqual(20);
      expect(stamp).toEqual(makeStamp(pt(100, 100), brush, 20, paint, b));
    }
  });

  it('carries the paint colour and scales alpha by the amount carried', () => {
    const stamp = makeStamp(pt(0, 0), plainBrush({ flow: 0.8 }), 20, { ...paint, amount: 0.5 }, still);
    expect([stamp.r, stamp.g, stamp.b]).toEqual([0.2, 0.4, 0.6]);
    expect(stamp.alpha).toBeCloseTo(0.4);
  });

  it('spaces a flat nib by its thin side', () => {
    const reed = findBrush('reed');
    const wide = dabSize(pt(0, 0), reed, reed.size);
    expect(dabSpacing(pt(0, 0), reed, reed.size)).toBeLessThan(wide * reed.roundness);
  });

  it('never returns a zero-size dab', () => {
    const brush = plainBrush({ dynamics: { size: [{ input: 'pressure', curve: line(0, 1) }] } });
    expect(dabSize(pt(0, 0, { pressure: 0 }), brush, 0.1)).toBeGreaterThan(0);
  });

  it('turns any brush into a paintless smudge variant', () => {
    const smudge = smudgeVariant(findBrush('chalk'));
    expect(smudge.wetLoad).toBe(0);
    expect(smudge.wetPickup).toBeGreaterThan(0);
    expect(smudge.shape).toBe('chalk');
  });
});
