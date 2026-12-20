import { isBlank, TileGrid } from './tile-grid';

/**
 * Moves a surface's tiles onto a canvas of another size. The old picture's
 * top-left corner lands at (`dx`, `dy`) on the new canvas; whatever falls
 * outside is cut off, and newly exposed area is empty. Pixels are copied
 * exactly, never resampled.
 */
export function retile(
  tiles: ReadonlyMap<number, Uint8Array>,
  from: TileGrid,
  to: TileGrid,
  dx: number,
  dy: number,
): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (const [index, pixels] of tiles) {
    const src = from.rect(index);
    // Where this tile sits on the new canvas, clipped to it.
    const x0 = Math.max(0, src.x + dx);
    const y0 = Math.max(0, src.y + dy);
    const x1 = Math.min(to.width, src.x + dx + src.w);
    const y1 = Math.min(to.height, src.y + dy + src.h);
    if (x1 <= x0 || y1 <= y0) continue;
    const touched = new Set<number>();
    to.addTilesInBox(x0, y0, x1 - 1, y1 - 1, touched);
    for (const target of touched) {
      const dst = to.rect(target);
      let buffer = out.get(target);
      if (!buffer) out.set(target, (buffer = new Uint8Array(dst.w * dst.h * 4)));
      const ax = Math.max(x0, dst.x);
      const bx = Math.min(x1, dst.x + dst.w);
      const ay = Math.max(y0, dst.y);
      const by = Math.min(y1, dst.y + dst.h);
      for (let y = ay; y < by; y++) {
        const fromRow = ((y - dy - src.y) * src.w + (ax - dx - src.x)) * 4;
        buffer.set(pixels.subarray(fromRow, fromRow + (bx - ax) * 4), ((y - dst.y) * dst.w + (ax - dst.x)) * 4);
      }
    }
  }
  for (const [index, buffer] of out) if (isBlank(buffer)) out.delete(index);
  return out;
}

/** The nine places a picture can be pinned to while its canvas changes size. */
export type Anchor = 'nw' | 'n' | 'ne' | 'w' | 'c' | 'e' | 'sw' | 's' | 'se';

/** Offset of the old picture on the new canvas for a given anchor. */
export function anchorOffset(anchor: Anchor, oldW: number, oldH: number, newW: number, newH: number): { dx: number; dy: number } {
  const horizontal = anchor.includes('w') ? 0 : anchor.includes('e') ? 1 : 0.5;
  const vertical = anchor.startsWith('n') ? 0 : anchor.startsWith('s') ? 1 : 0.5;
  return { dx: Math.round((newW - oldW) * horizontal), dy: Math.round((newH - oldH) * vertical) };
}
