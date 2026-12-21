/** Colour adjustment of a layer. Every field is neutral at 0. */
export interface Adjustment {
  /** -1 (black) .. 1 (white). */
  brightness: number;
  /** -1 (flat grey) .. 1 (hard). */
  contrast: number;
  /** -1 (grey) .. 1 (vivid). */
  saturation: number;
  /** Degrees round the colour wheel, -180 .. 180. */
  hue: number;
}

export const NO_ADJUSTMENT: Adjustment = { brightness: 0, contrast: 0, saturation: 0, hue: 0 };

export function isNeutral(a: Adjustment): boolean {
  return a.brightness === 0 && a.contrast === 0 && a.saturation === 0 && a.hue === 0;
}

const LUMA = [0.299, 0.587, 0.114] as const;

/** 3x3 row-major matrix turning hue and scaling saturation while keeping luma. */
function colourMatrix(saturation: number, hueDegrees: number): number[] {
  const s = saturation >= 0 ? 1 + saturation * 1.5 : 1 + saturation;
  const angle = (hueDegrees * Math.PI) / 180;
  const c = Math.cos(angle) * s;
  const n = Math.sin(angle) * s;
  const [lr, lg, lb] = LUMA;
  // The standard luma-preserving hue rotation, with the chroma part scaled by `s`.
  return [
    lr + c * (1 - lr) + n * -lr, lg + c * -lg + n * -lg, lb + c * -lb + n * (1 - lb),
    lr + c * -lr + n * 0.143, lg + c * (1 - lg) + n * 0.14, lb + c * -lb + n * -0.283,
    lr + c * -lr + n * -(1 - lr), lg + c * -lg + n * lg, lb + c * (1 - lb) + n * lb,
  ];
}

/** Contrast then brightness, as a table over 0..255. */
function toneTable(brightness: number, contrast: number): Uint8Array {
  const k = contrast >= 0 ? 1 + contrast * 1.5 : 1 + contrast;
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const v = ((i / 255 - 0.5) * k + 0.5 + brightness) * 255;
    table[i] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
  }
  return table;
}

/**
 * Writes the adjusted copy of `source` (RGBA) into `out`. Opacity is never
 * changed, so clear pixels stay clear.
 */
export function adjustColors(source: Uint8Array, out: Uint8Array, premultiplied: boolean, a: Adjustment): void {
  const m = colourMatrix(a.saturation, a.hue);
  const tone = toneTable(a.brightness, a.contrast);
  const chroma = a.saturation !== 0 || a.hue !== 0;
  for (let i = 0; i < source.length; i += 4) {
    const alpha = source[i + 3]!;
    if (alpha === 0) {
      out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
      continue;
    }
    const un = premultiplied ? 255 / alpha : 1;
    let r = Math.min(255, source[i]! * un);
    let g = Math.min(255, source[i + 1]! * un);
    let b = Math.min(255, source[i + 2]! * un);
    if (chroma) {
      const r2 = m[0]! * r + m[1]! * g + m[2]! * b;
      const g2 = m[3]! * r + m[4]! * g + m[5]! * b;
      const b2 = m[6]! * r + m[7]! * g + m[8]! * b;
      r = r2 < 0 ? 0 : r2 > 255 ? 255 : r2;
      g = g2 < 0 ? 0 : g2 > 255 ? 255 : g2;
      b = b2 < 0 ? 0 : b2 > 255 ? 255 : b2;
    }
    const re = premultiplied ? alpha / 255 : 1;
    out[i] = Math.round(tone[Math.round(r)]! * re);
    out[i + 1] = Math.round(tone[Math.round(g)]! * re);
    out[i + 2] = Math.round(tone[Math.round(b)]! * re);
    out[i + 3] = alpha;
  }
}

/** One box-blur pass along rows (step 4) or columns (step `width * 4`). */
function boxPass(src: Uint8Array, dst: Uint8Array, count: number, length: number, step: number, lineStep: number, radius: number): void {
  const window = radius * 2 + 1;
  const half = window >> 1;
  for (let line = 0; line < count; line++) {
    const base = line * lineStep;
    for (let ch = 0; ch < 4; ch++) {
      let sum = 0;
      // Outside the picture counts as clear, so edges fade out instead of smearing.
      for (let k = 0; k <= radius && k < length; k++) sum += src[base + k * step + ch]!;
      for (let k = 0; k < length; k++) {
        dst[base + k * step + ch] = ((sum + half) / window) | 0;
        const add = k + radius + 1;
        const drop = k - radius;
        if (add < length) sum += src[base + add * step + ch]!;
        if (drop >= 0) sum -= src[base + drop * step + ch]!;
      }
    }
  }
}

/** How far, in pixels, a blur of this radius spreads paint. */
export function blurReach(radius: number): number {
  return Math.max(0, Math.round(radius)) * 3;
}

/**
 * Soft blur of an RGBA picture in place: three box passes, close to a
 * Gaussian. Works on premultiplied colour so clear pixels add no fringe.
 */
export function blurPixels(pixels: Uint8Array, width: number, height: number, premultiplied: boolean, radius: number): void {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || width === 0 || height === 0) return;
  // Bytes, not floats: a full 2048 x 2048 layer would otherwise need 128 MB of scratch.
  const a = pixels;
  const b = new Uint8Array(pixels.length);
  if (!premultiplied) {
    for (let i = 0; i < a.length; i += 4) {
      const k = a[i + 3]! / 255;
      a[i] = Math.round(a[i]! * k);
      a[i + 1] = Math.round(a[i + 1]! * k);
      a[i + 2] = Math.round(a[i + 2]! * k);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, height, width, 4, width * 4, r);
    boxPass(b, a, width, height, width * 4, 4, r);
  }
  for (let i = 0; i < a.length; i += 4) {
    const alpha = a[i + 3]!;
    if (alpha === 0) {
      a[i] = a[i + 1] = a[i + 2] = 0;
    } else if (premultiplied) {
      // Rounding may leave colour a hair above its opacity.
      if (a[i]! > alpha) a[i] = alpha;
      if (a[i + 1]! > alpha) a[i + 1] = alpha;
      if (a[i + 2]! > alpha) a[i + 2] = alpha;
    } else {
      const k = 255 / alpha;
      a[i] = Math.min(255, Math.round(a[i]! * k));
      a[i + 1] = Math.min(255, Math.round(a[i + 1]! * k));
      a[i + 2] = Math.min(255, Math.round(a[i + 2]! * k));
    }
  }
}

/**
 * Blends `changed` over `original` by a selection mask (0..255 per pixel of
 * the tile), in place in `changed`. Both must be premultiplied or both straight.
 */
export function keepInside(changed: Uint8Array, original: Uint8Array | null, mask: Uint8Array): void {
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    const m = mask[p]!;
    if (m === 255) continue;
    for (let ch = 0; ch < 4; ch++) {
      const from = original ? original[i + ch]! : 0;
      changed[i + ch] = Math.round(from + ((changed[i + ch]! - from) * m) / 255);
    }
  }
}
