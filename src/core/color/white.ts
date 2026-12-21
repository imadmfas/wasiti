/**
 * Turns a white background transparent. A pixel loses opacity by how close
 * it is to white: pure white goes fully clear, and anything further from
 * white than `range` is left exactly as it was. In between, the white that
 * was mixed into the colour is taken back out, so soft edges keep their own
 * colour instead of a pale fringe. Works in place; returns true when
 * anything changed.
 *
 * @param range how far from white (0..1, on the darkest channel) the effect reaches
 */
export function whiteToAlpha(pixels: Uint8Array, premultiplied: boolean, range = 0.2): boolean {
  const reach = Math.max(1 / 255, Math.min(1, range));
  let changed = false;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]!;
    if (alpha === 0) continue;
    const k = premultiplied ? 255 / alpha : 1;
    const r = Math.min(255, pixels[i]! * k) / 255;
    const g = Math.min(255, pixels[i + 1]! * k) / 255;
    const b = Math.min(255, pixels[i + 2]! * k) / 255;
    // How much of the pixel is "not white".
    const keep = Math.min(1, (1 - Math.min(r, g, b)) / reach);
    if (keep >= 1 - 1e-6) continue;
    changed = true;
    const a = (alpha / 255) * keep;
    if (a < 0.5 / 255) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = pixels[i + 3] = 0;
      continue;
    }
    // colour = keep * own + (1 - keep) * white  =>  own = (colour - (1 - keep)) / keep
    const own = (c: number): number => Math.max(0, Math.min(1, (c - (1 - keep)) / keep));
    // Rounded down, so that a second pass sees nothing left to do.
    const alphaOut = Math.round(a * 255);
    const unit = premultiplied ? alphaOut : 255;
    pixels[i] = Math.floor(own(r) * unit + 1e-6);
    pixels[i + 1] = Math.floor(own(g) * unit + 1e-6);
    pixels[i + 2] = Math.floor(own(b) * unit + 1e-6);
    pixels[i + 3] = alphaOut;
  }
  return changed;
}
