import { describe, expect, it } from 'vitest';
import { clipSegment, createSnapper, guideSegments } from '../src/core/guides/snap';
import { applyAffine, symmetryAxes, symmetryTransforms, transformStamp } from '../src/core/guides/symmetry';
import type { Stamp } from '../src/core/brush/types';

const stamp = (x: number, y: number, angle = 0): Stamp => ({ x, y, size: 10, roundness: 0.5, angle, alpha: 1, r: 0, g: 0, b: 0 });

describe('guide snapping', () => {
  it('keeps strokes parallel to the ruler wherever they start', () => {
    const snap = createSnapper({ kind: 'ruler', a: { x: 0, y: 0 }, b: { x: 10, y: 10 } }, { x: 100, y: 0 }, 5);
    const p = snap({ x: 120, y: 0 });
    expect(p.x).toBeCloseTo(110);
    expect(p.y).toBeCloseTo(10);
  });

  it('holds at the start, then locks a grid stroke to the axis it set out along', () => {
    const snap = createSnapper({ kind: 'grid', angle: 0, spacing: 50 }, { x: 10, y: 10 }, 6);
    expect(snap({ x: 12, y: 11 })).toEqual({ x: 10, y: 10 });
    expect(snap({ x: 30, y: 14 })).toEqual({ x: 30, y: 10 });
    // Once chosen, the direction stays even if the hand drifts the other way.
    expect(snap({ x: 40, y: 90 })).toEqual({ x: 40, y: 10 });
  });

  it('follows a rotated grid', () => {
    const snap = createSnapper({ kind: 'grid', angle: Math.PI / 4, spacing: 50 }, { x: 0, y: 0 }, 2);
    const p = snap({ x: 10, y: 8 });
    expect(p.x).toBeCloseTo(9);
    expect(p.y).toBeCloseTo(9);
  });

  it('pulls a perspective stroke onto the line to the vanishing point', () => {
    const vp = { x: 500, y: 100 };
    const start = { x: 100, y: 300 };
    const snap = createSnapper({ kind: 'perspective', points: [vp] }, start, 4);
    const p = snap({ x: 200, y: 240 });
    // p, start and the vanishing point are in line.
    const cross = (p.x - start.x) * (vp.y - start.y) - (p.y - start.y) * (vp.x - start.x);
    expect(Math.abs(cross)).toBeLessThan(1e-6);
    expect(p.x).toBeGreaterThan(start.x);
  });

  it('keeps uprights upright in perspective', () => {
    const snap = createSnapper({ kind: 'perspective', points: [{ x: 500, y: 100 }, { x: -300, y: 100 }] }, { x: 100, y: 300 }, 4);
    expect(snap({ x: 104, y: 380 })).toEqual({ x: 100, y: 380 });
  });
});

describe('guide drawing', () => {
  it('clips segments to the paper', () => {
    expect(clipSegment({ x: -50, y: 50 }, { x: 150, y: 50 }, 100, 100)).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
    expect(clipSegment({ x: -50, y: -10 }, { x: 150, y: -10 }, 100, 100)).toBeNull();
  });

  it('draws grid lines at the chosen spacing, all inside the paper', () => {
    const lines = guideSegments({ kind: 'grid', angle: 0, spacing: 50 }, 200, 200);
    // x = 0, 50 ... 200 and y = 0, 50 ... 200
    expect(lines.length).toBe(10);
    for (const [a, b] of lines) {
      for (const p of [a, b]) {
        expect(p.x).toBeGreaterThanOrEqual(-1e-6);
        expect(p.x).toBeLessThanOrEqual(200 + 1e-6);
      }
    }
  });

  it('draws rays and a horizon for perspective', () => {
    const lines = guideSegments({ kind: 'perspective', points: [{ x: 100, y: 100 }] }, 200, 200);
    expect(lines.length).toBe(25);
  });
});

describe('symmetry', () => {
  const centre = { x: 100, y: 50 };

  it('mirrors left and right for a vertical axis', () => {
    const [t] = symmetryTransforms('vertical', centre, 0, false);
    expect(applyAffine(t!, { x: 130, y: 20 })).toEqual({ x: 70, y: 20 });
  });

  it('gives three copies for quadrant symmetry', () => {
    const copies = symmetryTransforms('quad', centre, 0, false).map((t) => applyAffine(t, { x: 130, y: 20 }));
    expect(copies).toEqual([
      { x: 70, y: 20 },
      { x: 130, y: 80 },
      expect.objectContaining({ x: expect.closeTo(70), y: expect.closeTo(80) }),
    ]);
  });

  it('spreads radial copies evenly around the centre', () => {
    const ts = symmetryTransforms('radial', centre, 6, false);
    expect(ts.length).toBe(5);
    const p = { x: 140, y: 50 };
    for (const t of ts) {
      const q = applyAffine(t, p);
      expect(Math.hypot(q.x - centre.x, q.y - centre.y)).toBeCloseTo(40);
    }
    const q = applyAffine(ts[0]!, p);
    expect(q.x).toBeCloseTo(100 + 40 * Math.cos(Math.PI / 3));
    expect(q.y).toBeCloseTo(50 + 40 * Math.sin(Math.PI / 3));
  });

  it('doubles radial copies when mirroring within each sector', () => {
    expect(symmetryTransforms('radial', centre, 6, true).length).toBe(11);
    expect(symmetryTransforms('none', centre, 6, true).length).toBe(0);
  });

  it('turns the dab with a rotation and flips it with a mirror', () => {
    const quarter = symmetryTransforms('radial', centre, 4, false)[0]!;
    expect(transformStamp(stamp(120, 50, 0.3), quarter).angle).toBeCloseTo(0.3 + Math.PI / 2);
    const mirror = symmetryTransforms('vertical', centre, 0, false)[0]!;
    expect(transformStamp(stamp(120, 50, 0.3), mirror).angle).toBeCloseTo(Math.PI - 0.3);
  });

  it('lists one axis ray per radial sector', () => {
    expect(symmetryAxes('radial', 8).length).toBe(8);
    expect(symmetryAxes('vertical', 8).length).toBe(2);
  });
});
