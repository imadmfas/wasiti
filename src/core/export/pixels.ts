/** Premultiplied RGBA to straight RGBA, in place. */
export function unpremultiply(pixels: Uint8Array | Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3]!;
    if (a === 0 || a === 255) continue;
    const k = 255 / a;
    pixels[i] = Math.min(255, Math.round(pixels[i]! * k));
    pixels[i + 1] = Math.min(255, Math.round(pixels[i + 1]! * k));
    pixels[i + 2] = Math.min(255, Math.round(pixels[i + 2]! * k));
  }
}

/** Straight RGBA to premultiplied RGBA, in place. */
export function premultiply(pixels: Uint8Array | Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3]!;
    if (a === 255) continue;
    pixels[i] = Math.round((pixels[i]! * a) / 255);
    pixels[i + 1] = Math.round((pixels[i + 1]! * a) / 255);
    pixels[i + 2] = Math.round((pixels[i + 2]! * a) / 255);
  }
}

/** Lays straight RGBA over white, in place; the result is opaque. */
export function overWhite(pixels: Uint8Array | Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3]!;
    if (a === 255) continue;
    const inv = 255 - a;
    pixels[i] = Math.round((pixels[i]! * a + 255 * inv) / 255);
    pixels[i + 1] = Math.round((pixels[i + 1]! * a + 255 * inv) / 255);
    pixels[i + 2] = Math.round((pixels[i + 2]! * a + 255 * inv) / 255);
    pixels[i + 3] = 255;
  }
}

/** Size that fits within `maxSide` on its longer side, keeping the proportions. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
