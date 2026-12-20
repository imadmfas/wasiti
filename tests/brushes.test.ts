import { describe, expect, it } from 'vitest';
import { BRUSH_LIMITS, editableCurve, normalizeBrush, normalizeCustomBrushes, type NumericBrushKey } from '../src/core/brush/custom';
import { makeStamp } from '../src/core/brush/dynamics';
import { BRUSH_CATEGORIES, BRUSH_PRESETS, brushCategory, findBrush } from '../src/core/brush/presets';
import { evalCurve } from '../src/core/math/curve';
import { createRandom } from '../src/core/math/random';
import { BRUSH_LABELS, CATEGORY_LABELS } from '../src/ui/brush-labels';
import { sample } from './helpers';

describe('brush library', () => {
  it('holds forty distinct brushes, five in each of eight categories', () => {
    expect(BRUSH_PRESETS.length).toBe(40);
    expect(new Set(BRUSH_PRESETS.map((b) => b.id)).size).toBe(40);
    expect(BRUSH_CATEGORIES.length).toBe(8);
    for (const category of BRUSH_CATEGORIES) {
      expect(BRUSH_PRESETS.filter((b) => brushCategory(b.id) === category).length).toBe(5);
    }
  });

  it('gives every brush and category a name', () => {
    for (const brush of BRUSH_PRESETS) expect(BRUSH_LABELS[brush.id]).toBeDefined();
    for (const category of BRUSH_CATEGORIES) expect(CATEGORY_LABELS[category]).toBeDefined();
  });

  it('keeps every setting of every brush within the editor limits', () => {
    for (const brush of BRUSH_PRESETS) {
      for (const key of Object.keys(BRUSH_LIMITS) as NumericBrushKey[]) {
        const [lo, hi] = BRUSH_LIMITS[key];
        expect(brush[key], `${brush.id}.${key}`).toBeGreaterThanOrEqual(lo);
        expect(brush[key], `${brush.id}.${key}`).toBeLessThanOrEqual(hi);
      }
      // A library brush passes through normalisation unchanged.
      expect(normalizeBrush(brush, brush.id)).toEqual(brush);
    }
  });

  it('no two brushes are the same settings under different names', () => {
    const seen = new Set(BRUSH_PRESETS.map((b) => JSON.stringify({ ...b, id: '' })));
    expect(seen.size).toBe(40);
  });

  it('every brush lays a visible dab at full pressure and never an invalid one', () => {
    for (const brush of BRUSH_PRESETS) {
      const random = createRandom(11);
      for (const pressure of [0, 0.5, 1]) {
        const stamp = makeStamp(sample(100, 100, { pressure, velocity: 0.5 }), brush, brush.size, { r: 0, g: 0, b: 0, amount: 1 }, random);
        for (const v of [stamp.x, stamp.y, stamp.size, stamp.alpha, stamp.angle, stamp.roundness]) expect(Number.isFinite(v)).toBe(true);
        expect(stamp.size).toBeGreaterThan(0);
        if (pressure === 1) expect(stamp.alpha, brush.id).toBeGreaterThan(0.015);
      }
    }
  });

  it('keeps the calligraphy reeds at the agreed nib angle', () => {
    for (const id of ['reed', 'reedFine', 'reedBroad', 'reedDry']) {
      expect(findBrush(id).angle).toBeCloseTo((-62 * Math.PI) / 180);
    }
  });
});

describe('custom brushes', () => {
  it('pulls stored numbers into range and drops what it does not know', () => {
    const brush = normalizeBrush({ size: 9999, flow: -3, hardness: 'x', shape: 'star', grain: 'canvas', extra: 1, angle: 7 }, 'custom-1');
    expect(brush.size).toBe(240);
    expect(brush.flow).toBe(0.01);
    expect(brush.hardness).toBe(0.8);
    expect(brush.shape).toBe('round');
    expect(brush.grain).toBe('canvas');
    expect(brush.angle).toBeCloseTo(Math.PI / 2);
    expect('extra' in brush).toBe(false);
    expect(brush.id).toBe('custom-1');
  });

  it('keeps valid dynamics and discards broken curves', () => {
    const brush = normalizeBrush(
      {
        dynamics: {
          size: [{ input: 'pressure', curve: [{ x: 1, y: 2 }, { x: 0, y: -1 }] }, { input: 'smell', curve: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
          flow: [{ input: 'tilt', curve: [{ x: 0, y: 0 }] }],
          colour: [{ input: 'pressure', curve: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
        },
      },
      'custom-2',
    );
    expect(brush.dynamics.size).toEqual([{ input: 'pressure', curve: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }]);
    expect(brush.dynamics.flow).toBeUndefined();
    expect(Object.keys(brush.dynamics)).toEqual(['size']);
  });

  it('survives anything at all in storage', () => {
    expect(normalizeCustomBrushes('nonsense')).toEqual([]);
    const list = normalizeCustomBrushes([null, 3, { name: 'x' }, { name: '  قلمي  ', def: { id: 'custom-4', size: 20 } }, { name: 'dup', def: { id: 'custom-4' } }, { def: { id: 'ink' } }]);
    expect(list.length).toBe(1);
    expect(list[0]!.name).toBe('قلمي');
    expect(list[0]!.def.size).toBe(20);
  });

  it('gives a straight response a bendable middle without changing it', () => {
    const curve = editableCurve([{ x: 0, y: 0.2 }, { x: 1, y: 1 }]);
    expect(curve.length).toBe(3);
    for (const x of [0, 0.25, 0.5, 0.75, 1]) expect(evalCurve(curve, x)).toBeCloseTo(0.2 + 0.8 * x);
  });
});
