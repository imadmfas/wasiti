import type { Rgb } from '../brush/types';
import type { Point } from '../view/viewport';

export type GradientKind = 'linear' | 'radial';

/** Premultiplied RGBA pixels of a solid colour laid through a coverage mask. */
export function coverageToPixels(coverage: Uint8Array, color: Rgb): Uint8Array {
  const out = new Uint8Array(coverage.length * 4);
  const [r, g, b] = color;
  for (let i = 0, p = 0; i < coverage.length; i++, p += 4) {
    const a = coverage[i]!;
    if (a === 0) continue;
    out[p] = Math.round(r * a);
    out[p + 1] = Math.round(g * a);
    out[p + 2] = Math.round(b * a);
    out[p + 3] = a;
  }
  return out;
}

/**
 * Premultiplied RGBA pixels of a gradient running from `from` at point `a`
 * to `to` at point `b` (`to` = null fades to transparent). A linear gradient
 * varies along the line a-b; a radial one with distance from `a`, reaching
 * its end colour at the distance of `b`. Beyond the ends the end colours
 * continue.
 */
export function gradientPixels(
  width: number,
  height: number,
  a: Point,
  b: Point,
  kind: GradientKind,
  from: Rgb,
  to: Rgb | null,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = Math.max(1e-6, dx * dx + dy * dy);
  const length = Math.sqrt(lengthSq);
  const end = to ?? from;
  const endAlpha = to ? 1 : 0;
  for (let y = 0, p = 0; y < height; y++) {
    const py = y + 0.5 - a.y;
    for (let x = 0; x < width; x++, p += 4) {
      const px = x + 0.5 - a.x;
      let t = kind === 'linear' ? (px * dx + py * dy) / lengthSq : Math.sqrt(px * px + py * py) / length;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const alpha = 1 + (endAlpha - 1) * t;
      out[p] = Math.round((from[0] + (end[0] - from[0]) * t) * alpha * 255);
      out[p + 1] = Math.round((from[1] + (end[1] - from[1]) * t) * alpha * 255);
      out[p + 2] = Math.round((from[2] + (end[2] - from[2]) * t) * alpha * 255);
      out[p + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}
