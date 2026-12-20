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
  ) {}

  get(index: number): TileRef | null {
    return this.tiles.get(index) ?? null;
  }

  set(index: number, ref: TileRef | null): void {
    const previous = this.tiles.get(index);
    if (previous === ref) return;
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
