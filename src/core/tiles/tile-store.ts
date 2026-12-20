import type { CanvasColor } from '../brush/mixing';
import type { TileRef } from '../undo/tile-ref';
import type { TileGrid } from './tile-grid';

/**
 * CPU-side copy of one layer as sparse tiles: empty tiles take no memory.
 * It is the source for undo snapshots and for sampling the canvas colour
 * under a wet brush without reading back from the GPU mid-stroke.
 */
export class TileStore {
  private readonly tiles = new Map<number, TileRef>();

  /** @param premultiplied whether tile bytes hold premultiplied colour (WebGL) or straight colour (Canvas 2D). */
  constructor(
    readonly grid: TileGrid,
    readonly premultiplied: boolean,
    /** Told the index of every tile that is replaced or removed. */
    private readonly onChange?: (index: number) => void,
  ) {}

  get(index: number): TileRef | null {
    return this.tiles.get(index) ?? null;
  }

  set(index: number, ref: TileRef | null): void {
    const previous = this.tiles.get(index);
    if (previous === ref) return;
    this.onChange?.(index);
    if (previous) previous.live = false;
    if (ref) {
      ref.live = true;
      this.tiles.set(index, ref);
    } else {
      this.tiles.delete(index);
    }
  }

  entries(): IterableIterator<[number, TileRef]> {
    return this.tiles.entries();
  }

  get size(): number {
    return this.tiles.size;
  }

  private pixel(x: number, y: number, out: CanvasColor): void {
    const grid = this.grid;
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= grid.width || py >= grid.height) return;
    const col = Math.floor(px / grid.tileSize);
    const row = Math.floor(py / grid.tileSize);
    const raw = this.tiles.get(row * grid.cols + col)?.rawNow;
    if (!raw) return;
    const tileWidth = Math.min(grid.tileSize, grid.width - col * grid.tileSize);
    const i = ((py - row * grid.tileSize) * tileWidth + (px - col * grid.tileSize)) * 4;
    const a = raw[i + 3]! / 255;
    const k = this.premultiplied ? 1 / 255 : a / 255;
    out.r += raw[i]! * k;
    out.g += raw[i + 1]! * k;
    out.b += raw[i + 2]! * k;
    out.a += a;
  }

  /** Smallest rectangle containing every pixel with any paint, or null when the surface is empty. */
  contentBounds(): { x: number; y: number; w: number; h: number } | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (const [index, ref] of this.tiles) {
      const raw = ref.rawNow;
      if (!raw) continue;
      const r = this.grid.rect(index);
      for (let y = 0; y < r.h; y++) {
        const row = y * r.w * 4;
        for (let x = 0; x < r.w; x++) {
          if (raw[row + x * 4 + 3] === 0) continue;
          if (r.x + x < x0) x0 = r.x + x;
          if (r.x + x > x1) x1 = r.x + x;
          if (r.y + y < y0) y0 = r.y + y;
          if (r.y + y > y1) y1 = r.y + y;
        }
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /** Average straight-alpha colour of a small patch of the given radius around a point. */
  sample(x: number, y: number, radius: number): CanvasColor {
    const sum: CanvasColor = { r: 0, g: 0, b: 0, a: 0 };
    const d = Math.max(0.5, radius * 0.45);
    this.pixel(x, y, sum);
    this.pixel(x - d, y, sum);
    this.pixel(x + d, y, sum);
    this.pixel(x, y - d, sum);
    this.pixel(x, y + d, sum);
    const a = sum.a / 5;
    if (a < 1e-4) return { r: 0, g: 0, b: 0, a: 0 };
    // `sum.rgb` is premultiplied here; divide by total alpha to get straight colour.
    return { r: sum.r / sum.a, g: sum.g / sum.a, b: sum.b / sum.a, a };
  }
}
