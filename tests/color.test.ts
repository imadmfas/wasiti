import { describe, expect, it } from 'vitest';
import type { Rgb } from '../src/core/brush/types';
import { harmony, HARMONIES, hexToRgb, hsbToRgb, pushRecent, rgbToHex, rgbToHsb, sameColor } from '../src/core/color/convert';
import { extractPalette } from '../src/core/color/extract';

describe('colour conversion', () => {
  it('converts primaries to HSB', () => {
    expect(rgbToHsb([1, 0, 0])).toEqual({ h: 0, s: 1, b: 1 });
    expect(rgbToHsb([0, 1, 0]).h).toBeCloseTo(120);
    expect(rgbToHsb([0, 0, 1]).h).toBeCloseTo(240);
    expect(rgbToHsb([0.5, 0.5, 0.5])).toEqual({ h: 0, s: 0, b: 0.5 });
    expect(rgbToHsb([0, 0, 0])).toEqual({ h: 0, s: 0, b: 0 });
  });

  it('round-trips RGB through HSB', () => {
    const colors: Rgb[] = [
      [0.14, 0.36, 0.76],
      [0.93, 0.47, 0.12],
      [1, 1, 1],
      [0.2, 0.9, 0.55],
      [0.7, 0.1, 0.95],
    ];
    for (const c of colors) {
      const back = hsbToRgb(rgbToHsb(c));
      back.forEach((v, i) => expect(v).toBeCloseTo(c[i]!, 6));
    }
  });

  it('wraps hue outside 0..360', () => {
    hsbToRgb({ h: 480, s: 1, b: 1 }).forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0][i]!, 6));
    hsbToRgb({ h: -120, s: 1, b: 1 }).forEach((v, i) => expect(v).toBeCloseTo([0, 0, 1][i]!, 6));
  });

  it('formats and parses HEX', () => {
    expect(rgbToHex([1, 0.5, 0])).toBe('#FF8000');
    expect(hexToRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb('F80')).toEqual([1, 136 / 255, 0]);
    expect(hexToRgb('  #0a0B0c ')).toEqual([10 / 255, 11 / 255, 12 / 255]);
    for (const bad of ['', '#12', '#12345', 'gggggg', '#1234567']) expect(hexToRgb(bad)).toBeNull();
  });

  it('keeps recent colours unique, newest first and capped', () => {
    let recent: Rgb[] = [];
    for (let i = 0; i < 20; i++) recent = pushRecent(recent, [i / 255, 0, 0]);
    expect(recent.length).toBe(16);
    expect(recent[0]).toEqual([19 / 255, 0, 0]);
    recent = pushRecent(recent, [10 / 255, 0, 0]);
    expect(recent.length).toBe(16);
    expect(recent[0]).toEqual([10 / 255, 0, 0]);
    expect(recent.filter((c) => sameColor(c, [10 / 255, 0, 0])).length).toBe(1);
  });

  it('builds harmonies at the expected hue offsets with the same saturation and brightness', () => {
    const base: Rgb = [0.8, 0.3, 0.2];
    const hsb = rgbToHsb(base);
    const hueOf = (c: Rgb): number => rgbToHsb(c).h;
    const diff = (c: Rgb): number => Math.round((((hueOf(c) - hsb.h) % 360) + 360) % 360);
    expect(harmony(base, 'complementary').map(diff)).toEqual([180]);
    expect(harmony(base, 'analogous').map(diff)).toEqual([330, 30]);
    expect(harmony(base, 'triadic').map(diff)).toEqual([120, 240]);
    expect(harmony(base, 'split').map(diff)).toEqual([150, 210]);
    expect(harmony(base, 'tetradic').map(diff)).toEqual([90, 180, 270]);
    for (const id of HARMONIES) {
      for (const c of harmony(base, id)) {
        expect(rgbToHsb(c).s).toBeCloseTo(hsb.s, 6);
        expect(rgbToHsb(c).b).toBeCloseTo(hsb.b, 6);
      }
    }
  });
});

describe('palette extraction', () => {
  const image = (blocks: Array<[number[], number]>): Uint8Array => {
    const out: number[] = [];
    for (const [rgba, count] of blocks) for (let i = 0; i < count; i++) out.push(...rgba);
    return new Uint8Array(out);
  };

  it('finds the distinct colours of a flat image, most common first', () => {
    const palette = extractPalette(
      image([
        [[255, 0, 0, 255], 60],
        [[0, 0, 255, 255], 30],
        [[0, 255, 0, 255], 10],
      ]),
      3,
    );
    expect(palette.map((c) => c.map((v) => Math.round(v)))).toEqual([
      [1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ]);
  });

  it('ignores transparent pixels and returns nothing for an empty image', () => {
    const palette = extractPalette(image([[[255, 0, 0, 0], 50], [[0, 0, 255, 255], 5]]), 4);
    expect(palette.length).toBe(1);
    expect(palette[0]![2]).toBeCloseTo(1);
    expect(extractPalette(new Uint8Array(0), 4)).toEqual([]);
    expect(extractPalette(image([[[1, 2, 3, 0], 10]]), 4)).toEqual([]);
  });

  it('never returns more colours than asked or than exist', () => {
    const one = image([[[10, 20, 30, 255], 40]]);
    expect(extractPalette(one, 6).length).toBe(1);
    const noisy = new Uint8Array(4 * 500);
    for (let i = 0; i < 500; i++) noisy.set([(i * 7) % 256, (i * 13) % 256, (i * 29) % 256, 255], i * 4);
    expect(extractPalette(noisy, 6).length).toBe(6);
  });
});

describe('white background removal', () => {
  it('clears pure white and leaves colour and dark pixels untouched', async () => {
    const { whiteToAlpha } = await import('../src/core/color/white');
    const px = Uint8Array.of(255, 255, 255, 255, 200, 30, 30, 255, 0, 0, 0, 255, 120, 120, 120, 255);
    expect(whiteToAlpha(px, false)).toBe(true);
    expect([...px.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    expect([...px.subarray(4, 8)]).toEqual([200, 30, 30, 255]);
    expect([...px.subarray(8, 12)]).toEqual([0, 0, 0, 255]);
    expect([...px.subarray(12, 16)]).toEqual([120, 120, 120, 255]);
  });

  it('fades near-white and takes the white back out of the colour', async () => {
    const { whiteToAlpha } = await import('../src/core/color/white');
    // Black line edge at 10% strength over white: 90% white.
    const px = Uint8Array.of(230, 230, 230, 255);
    whiteToAlpha(px, false);
    // Half way through the 20% range: half opaque, and the colour underneath comes back darker than it looked.
    expect(px[3]).toBeGreaterThan(110);
    expect(px[3]).toBeLessThan(140);
    expect(px[0]).toBeLessThan(215);
    // Laid back over white it looks the same as before.
    const a = px[3]! / 255;
    expect(Math.abs(px[0]! * a + 255 * (1 - a) - 230)).toBeLessThan(3);
  });

  it('handles premultiplied pixels and reports when nothing changes', async () => {
    const { whiteToAlpha } = await import('../src/core/color/white');
    const white = Uint8Array.of(128, 128, 128, 128); // half-transparent white, premultiplied
    expect(whiteToAlpha(white, true)).toBe(true);
    expect([...white]).toEqual([0, 0, 0, 0]);
    const red = Uint8Array.of(100, 0, 0, 128, 0, 0, 0, 0);
    expect(whiteToAlpha(red, true)).toBe(false);
    expect([...red]).toEqual([100, 0, 0, 128, 0, 0, 0, 0]);
  });

  it('leaves nothing for a second pass', async () => {
    const { whiteToAlpha } = await import('../src/core/color/white');
    for (const premultiplied of [true, false]) {
      const px = new Uint8Array(4 * 256 * 8);
      let seed = 7;
      const next = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 255;
      for (let i = 0; i < px.length; i += 4) {
        const a = next();
        px[i + 3] = a;
        for (let c = 0; c < 3; c++) px[i + c] = premultiplied ? Math.round(((200 + (next() % 56)) * a) / 255) : 200 + (next() % 56);
      }
      whiteToAlpha(px, premultiplied);
      expect(whiteToAlpha(px, premultiplied)).toBe(false);
    }
  });
});
