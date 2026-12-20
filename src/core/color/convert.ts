import type { Rgb } from '../brush/types';

/** Hue in degrees [0, 360), saturation and brightness 0..1. */
export interface Hsb {
  h: number;
  s: number;
  b: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export function rgbToHsb([r, g, b]: Rgb): Hsb {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 1e-9) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max <= 1e-9 ? 0 : delta / max, b: max };
}

export function hsbToRgb({ h, s, b }: Hsb): Rgb {
  const hue = (((h % 360) + 360) % 360) / 60;
  const c = clamp01(b) * clamp01(s);
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = clamp01(b) - c;
  const sector = Math.floor(hue);
  const [r, g, bl] =
    sector === 0 ? [c, x, 0] : sector === 1 ? [x, c, 0] : sector === 2 ? [0, c, x] : sector === 3 ? [0, x, c] : sector === 4 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, bl + m];
}

const byte = (v: number): number => Math.round(clamp01(v) * 255);

/** `#RRGGBB`, upper case. */
export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((v) => byte(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Accepts `RGB` or `RRGGBB`, with or without `#`; returns null for anything else. */
export function hexToRgb(text: string): Rgb | null {
  const hex = text.trim().replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null;
  const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as unknown as Rgb;
}

export const sameColor = (a: Rgb, b: Rgb): boolean => byte(a[0]) === byte(b[0]) && byte(a[1]) === byte(b[1]) && byte(a[2]) === byte(b[2]);

/** Puts `color` first in a most-recent-first list without duplicates, capped at `limit`. */
export function pushRecent(recent: readonly Rgb[], color: Rgb, limit = 16): Rgb[] {
  return [color, ...recent.filter((c) => !sameColor(c, color))].slice(0, limit);
}

export type HarmonyId = 'complementary' | 'analogous' | 'triadic' | 'split' | 'tetradic';

/** Hue offsets, in degrees, of the colours each scheme adds to the base colour. */
const HARMONY_OFFSETS: Record<HarmonyId, number[]> = {
  complementary: [180],
  analogous: [-30, 30],
  triadic: [120, 240],
  split: [150, 210],
  tetradic: [90, 180, 270],
};

export const HARMONIES = Object.keys(HARMONY_OFFSETS) as HarmonyId[];

/** Colours that go with `base` under the given scheme (the base itself excluded). */
export function harmony(base: Rgb, id: HarmonyId): Rgb[] {
  const hsb = rgbToHsb(base);
  return HARMONY_OFFSETS[id].map((offset) => hsbToRgb({ ...hsb, h: hsb.h + offset }));
}
