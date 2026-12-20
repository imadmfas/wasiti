import type { Stamp } from '../brush/types';

export const TILE_SIZE = 256;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Divides a document into square tiles; tiles on the right and bottom edges may be smaller. */
export class TileGrid {
  readonly cols: number;
  readonly rows: number;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly tileSize = TILE_SIZE,
  ) {
    this.cols = Math.ceil(width / tileSize);
    this.rows = Math.ceil(height / tileSize);
  }

  get count(): number {
    return this.cols * this.rows;
  }

  rect(index: number): Rect {
    const col = index % this.cols;
    const row = Math.floor(index / this.cols);
    const x = col * this.tileSize;
    const y = row * this.tileSize;
    return { x, y, w: Math.min(this.tileSize, this.width - x), h: Math.min(this.tileSize, this.height - y) };
  }

  /** Adds every tile overlapping the box (document pixels) to `into`. */
  addTilesInBox(x0: number, y0: number, x1: number, y1: number, into: Set<number>): void {
    if (x1 < 0 || y1 < 0 || x0 >= this.width || y0 >= this.height) return;
    const c0 = Math.max(0, Math.floor(x0 / this.tileSize));
    const c1 = Math.min(this.cols - 1, Math.floor(x1 / this.tileSize));
    const r0 = Math.max(0, Math.floor(y0 / this.tileSize));
    const r1 = Math.min(this.rows - 1, Math.floor(y1 / this.tileSize));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) into.add(r * this.cols + c);
    }
  }

  /** Adds the tiles a dab can touch (its bounding circle plus an antialiasing margin). */
  addTilesForStamp(stamp: Stamp, into: Set<number>): void {
    const radius = Math.max(stamp.size, 1) / 2 + 2;
    this.addTilesInBox(stamp.x - radius, stamp.y - radius, stamp.x + radius, stamp.y + radius, into);
  }

  /** Smallest pixel rectangle covering the given tiles. */
  bounds(indices: Iterable<number>): Rect | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const index of indices) {
      const r = this.rect(index);
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.w);
      y1 = Math.max(y1, r.y + r.h);
    }
    return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
}

/** Copies one tile's pixels out of a larger RGBA block that starts at `block.x, block.y`. */
export function extractTile(pixels: Uint8Array, block: Rect, tile: Rect): Uint8Array {
  const out = new Uint8Array(tile.w * tile.h * 4);
  const rowBytes = tile.w * 4;
  for (let row = 0; row < tile.h; row++) {
    const start = ((tile.y - block.y + row) * block.w + (tile.x - block.x)) * 4;
    out.set(pixels.subarray(start, start + rowBytes), row * rowBytes);
  }
  return out;
}

export function isBlank(pixels: Uint8Array): boolean {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 0) return false;
  return true;
}
