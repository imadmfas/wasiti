import type { Rgb } from '../brush/types';

interface Box {
  /** Indices into the pixel list. */
  items: number[];
}

/**
 * Picks up to `count` representative colours from RGBA pixels by median cut:
 * the set of pixels is repeatedly split in two, near its median, along the
 * colour channel it spreads over most, and each final group contributes its
 * average colour.
 * Transparent pixels are ignored. Results are ordered from most to least
 * common.
 */
export function extractPalette(pixels: Uint8Array | Uint8ClampedArray, count: number): Rgb[] {
  const all: number[] = [];
  for (let i = 0; i + 3 < pixels.length; i += 4) if (pixels[i + 3]! >= 128) all.push(i);
  if (all.length === 0 || count < 1) return [];

  const range = (box: Box, channel: number): number => {
    let lo = 255;
    let hi = 0;
    for (const i of box.items) {
      const v = pixels[i + channel]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  };

  const boxes: Box[] = [{ items: all }];
  while (boxes.length < count) {
    // Split the box with the widest spread; stop when nothing can be split.
    let best = -1;
    let bestChannel = 0;
    let bestRange = 0;
    boxes.forEach((box, index) => {
      if (box.items.length < 2) return;
      for (let channel = 0; channel < 3; channel++) {
        const r = range(box, channel);
        if (r > bestRange) {
          bestRange = r;
          best = index;
          bestChannel = channel;
        }
      }
    });
    if (best < 0) break;
    const box = boxes[best]!;
    box.items.sort((a, b) => pixels[a + bestChannel]! - pixels[b + bestChannel]!);
    // Cut at the change of value nearest the median, so pixels of one exact
    // colour are never divided between two groups.
    const items = box.items;
    const median = items.length >> 1;
    let cut = -1;
    for (let offset = 0; offset < items.length && cut < 0; offset++) {
      for (const k of [median - offset, median + offset]) {
        if (k > 0 && k < items.length && pixels[items[k - 1]! + bestChannel] !== pixels[items[k]! + bestChannel]) {
          cut = k;
          break;
        }
      }
    }
    boxes.splice(best, 1, { items: items.slice(0, cut) }, { items: items.slice(cut) });
  }

  return boxes
    .sort((a, b) => b.items.length - a.items.length)
    .map((box) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const i of box.items) {
        r += pixels[i]!;
        g += pixels[i + 1]!;
        b += pixels[i + 2]!;
      }
      const n = box.items.length * 255;
      return [r / n, g / n, b / n] as Rgb;
    });
}
