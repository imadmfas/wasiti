/**
 * Flood fill and the mask helpers it shares with the magic wand.
 * All images are row-major; masks hold one byte per pixel (0..255).
 */

export interface FloodOptions {
  /** 0 = exact colour only, 1 = everything. */
  tolerance: number;
  /** Openings up to this many pixels wide are treated as closed. */
  gap: number;
  /** Optional selection (0 = outside): the fill stays inside and treats its edge as a wall. */
  within?: Uint8Array | null;
}

/** Colour difference between a pixel and the seed, 0..1, on premultiplied or straight RGBA alike. */
function difference(pixels: Uint8Array, i: number, seed: readonly number[]): number {
  return (
    Math.max(
      Math.abs(pixels[i]! - seed[0]!),
      Math.abs(pixels[i + 1]! - seed[1]!),
      Math.abs(pixels[i + 2]! - seed[2]!),
      Math.abs(pixels[i + 3]! - seed[3]!),
    ) / 255
  );
}

/** Grows the non-zero area of a mask by `radius` pixels (square neighbourhood), in place. */
export function dilate(mask: Uint8Array, width: number, height: number, radius: number): void {
  if (radius < 1) return;
  const temp = new Uint8Array(mask.length);
  // Horizontal pass into temp, vertical pass back; each is a running window.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x < Math.min(radius, width); x++) if (mask[row + x]) count++;
    for (let x = 0; x < width; x++) {
      if (x + radius < width && mask[row + x + radius]) count++;
      if (x - radius - 1 >= 0 && mask[row + x - radius - 1]) count--;
      temp[row + x] = count > 0 ? 255 : 0;
    }
  }
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(radius, height); y++) if (temp[y * width + x]) count++;
    for (let y = 0; y < height; y++) {
      if (y + radius < height && temp[(y + radius) * width + x]) count++;
      if (y - radius - 1 >= 0 && temp[(y - radius - 1) * width + x]) count--;
      mask[y * width + x] = count > 0 ? 255 : 0;
    }
  }
}

/** Scanline flood of the pixels where `open[i]` is non-zero, starting at the seed; returns the filled mask. */
function floodOpen(open: Uint8Array, width: number, height: number, seedX: number, seedY: number): Uint8Array {
  const filled = new Uint8Array(open.length);
  if (!open[seedY * width + seedX]) return filled;
  const stack: number[] = [seedX, seedY];
  while (stack.length > 0) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    const row = y * width;
    if (filled[row + x] || !open[row + x]) continue;
    while (x > 0 && open[row + x - 1] && !filled[row + x - 1]) x--;
    let above = false;
    let below = false;
    for (; x < width && open[row + x] && !filled[row + x]; x++) {
      filled[row + x] = 255;
      if (y > 0) {
        const up = open[row - width + x] && !filled[row - width + x];
        if (up && !above) stack.push(x, y - 1);
        above = Boolean(up);
      }
      if (y < height - 1) {
        const down = open[row + width + x] && !filled[row + width + x];
        if (down && !below) stack.push(x, y + 1);
        below = Boolean(down);
      }
    }
  }
  return filled;
}

/**
 * Selects the connected area around the seed whose colour is within
 * `tolerance` of the seed pixel. With `gap` > 0 the fill does not leak
 * through openings narrower than the gap: boundaries are thickened before
 * flooding and the result is then grown back to meet the real boundaries.
 * Returns a mask of 0 / 255, or null when the seed is outside the image.
 */
export function floodFill(
  pixels: Uint8Array,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  options: FloodOptions,
): Uint8Array | null {
  const sx = Math.floor(seedX);
  const sy = Math.floor(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return null;
  const s = (sy * width + sx) * 4;
  const seed = [pixels[s]!, pixels[s + 1]!, pixels[s + 2]!, pixels[s + 3]!];
  const limit = Math.min(1, Math.max(0, options.tolerance));

  /** 255 where the colour matches the seed. */
  const similar = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < similar.length; i++, p += 4) {
    if (difference(pixels, p, seed) <= limit) similar[i] = 255;
  }
  // A selection walls the fill in: it never travels through unselected pixels.
  const within = options.within;
  if (within) {
    if (!within[sy * width + sx]) return null;
    for (let i = 0; i < similar.length; i++) if (!within[i]) similar[i] = 0;
  }
  const gap = Math.max(0, Math.round(options.gap));
  if (gap === 0) return floodOpen(similar, width, height, sx, sy);

  // Thicken the boundaries so gaps close, flood what is left ...
  const radius = Math.ceil(gap / 2);
  const barrier = new Uint8Array(similar.length);
  for (let i = 0; i < barrier.length; i++) barrier[i] = similar[i] ? 0 : 255;
  dilate(barrier, width, height, radius);
  const open = new Uint8Array(similar.length);
  for (let i = 0; i < open.length; i++) open[i] = barrier[i] ? 0 : 255;
  if (!open[sy * width + sx]) {
    // The seed sits in a passage narrower than the gap; fall back to a plain fill.
    return floodOpen(similar, width, height, sx, sy);
  }
  const core = floodOpen(open, width, height, sx, sy);
  // ... then grow back out to the true boundaries without crossing them.
  dilate(core, width, height, radius);
  for (let i = 0; i < core.length; i++) if (!similar[i]) core[i] = 0;
  return core;
}

/** Grows a 0/255 fill by one pixel so it tucks under antialiased line edges. */
export function expandUnderLines(mask: Uint8Array, width: number, height: number): void {
  dilate(mask, width, height, 1);
}

/** Bounding box of the non-zero pixels of a mask, or null when it is empty. */
export function maskBounds(
  mask: Uint8Array,
  width: number,
  height: number,
): { x: number; y: number; w: number; h: number } | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
