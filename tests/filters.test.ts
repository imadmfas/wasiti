import { describe, expect, it } from 'vitest';
import { NO_ADJUSTMENT, adjustColors, blurPixels, blurReach, isNeutral, keepInside } from '../src/core/filters/adjust';

const run = (px: number[], a: Partial<typeof NO_ADJUSTMENT>, premultiplied = false): number[] => {
  const src = Uint8Array.from(px);
  const out = new Uint8Array(src.length);
  adjustColors(src, out, premultiplied, { ...NO_ADJUSTMENT, ...a });
  return [...out];
};

describe('colour adjustment', () => {
  it('changes nothing when neutral', () => {
    expect(isNeutral(NO_ADJUSTMENT)).toBe(true);
    const px = [10, 200, 90, 255, 255, 255, 255, 255, 0, 0, 0, 255, 60, 30, 20, 128];
    expect(run(px, {})).toEqual(px);
    expect(run(px, {}, true)).toEqual(px);
  });

  it('brightness lightens and darkens, opacity untouched', () => {
    expect(run([100, 100, 100, 200], { brightness: 0.4 })).toEqual([202, 202, 202, 200]);
    expect(run([100, 100, 100, 200], { brightness: -1 })).toEqual([0, 0, 0, 200]);
  });

  it('contrast pushes values away from mid grey and can flatten them', () => {
    const [lo, , , , hi] = run([64, 64, 64, 255, 192, 192, 192, 255], { contrast: 0.5 });
    expect(lo).toBeLessThan(64);
    expect(hi).toBeGreaterThan(192);
    expect(run([10, 10, 10, 255, 240, 240, 240, 255], { contrast: -1 })).toEqual([128, 128, 128, 255, 128, 128, 128, 255]);
  });

  it('saturation -1 gives grey of the same luma; greys stay grey under any hue', () => {
    const [r, g, b] = run([200, 40, 40, 255], { saturation: -1 });
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(Math.abs(r! - Math.round(0.299 * 200 + 0.587 * 40 + 0.114 * 40))).toBeLessThanOrEqual(1);
    const grey = run([120, 120, 120, 255], { hue: 97, saturation: 0.6 });
    expect(Math.max(...grey.slice(0, 3)) - Math.min(...grey.slice(0, 3))).toBeLessThanOrEqual(1);
  });

  it('a third of a turn moves red to green, a full half moves it to cyan', () => {
    const [r, g, b] = run([255, 0, 0, 255], { hue: 120 });
    expect(g).toBeGreaterThan(r!);
    expect(g).toBeGreaterThan(b!);
    const [r2, g2, b2] = run([255, 0, 0, 255], { hue: 180 });
    expect(r2).toBeLessThan(g2!);
    expect(r2).toBeLessThan(b2!);
  });

  it('keeps clear pixels clear and premultiplied colour within its opacity', () => {
    expect(run([0, 0, 0, 0], { brightness: 1 }, true)).toEqual([0, 0, 0, 0]);
    const out = run([60, 30, 20, 128], { brightness: 1 }, true);
    expect(out).toEqual([128, 128, 128, 128]);
  });
});

describe('blur', () => {
  const dot = (premultiplied: boolean): Uint8Array => {
    const px = new Uint8Array(21 * 21 * 4);
    const i = (10 * 21 + 10) * 4;
    px.set([255, 0, 0, 255], i);
    blurPixels(px, 21, 21, premultiplied, 2);
    return px;
  };

  it('spreads a dot evenly, keeps its paint, and stays inside its reach', () => {
    for (const premultiplied of [true, false]) {
      const px = dot(premultiplied);
      const alpha = (x: number, y: number): number => px[(y * 21 + x) * 4 + 3]!;
      expect(alpha(10, 10)).toBeGreaterThan(alpha(12, 10));
      expect(alpha(12, 10)).toBe(alpha(8, 10));
      expect(alpha(10, 12)).toBe(alpha(12, 10));
      expect(alpha(10 + blurReach(2) + 1, 10)).toBe(0);
      let total = 0;
      for (let p = 3; p < px.length; p += 4) total += px[p]!;
      expect(Math.abs(total - 255)).toBeLessThan(40);
    }
  });

  it('leaves no dark or pale fringe: straight colour stays pure red', () => {
    const px = dot(false);
    const i = (10 * 21 + 12) * 4;
    expect(px[i]).toBe(255);
    expect(px[i + 1]).toBe(0);
  });

  it('radius 0 changes nothing', () => {
    const px = Uint8Array.of(1, 2, 3, 4);
    blurPixels(px, 1, 1, true, 0);
    expect([...px]).toEqual([1, 2, 3, 4]);
  });
});

describe('selection limit', () => {
  it('keeps the original outside, the change inside, and mixes at soft edges', () => {
    const changed = Uint8Array.of(200, 0, 0, 255, 200, 0, 0, 255, 200, 0, 0, 255);
    const original = Uint8Array.of(0, 0, 100, 255, 0, 0, 100, 255, 0, 0, 100, 255);
    keepInside(changed, original, Uint8Array.of(0, 255, 51));
    expect([...changed]).toEqual([0, 0, 100, 255, 200, 0, 0, 255, 40, 0, 80, 255]);
    const spread = Uint8Array.of(50, 50, 50, 50);
    keepInside(spread, null, Uint8Array.of(0));
    expect([...spread]).toEqual([0, 0, 0, 0]);
  });
});
