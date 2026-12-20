import type { CanvasColor } from '../core/brush/mixing';
import { isBlank, TileGrid } from '../core/tiles/tile-grid';
import { TileStore } from '../core/tiles/tile-store';
import { History, type HistoryEntry, type TileChange } from '../core/undo/history';
import { TileRef, type TileCodec } from '../core/undo/tile-ref';
import type { Renderer } from '../render/renderer';

/** Undo depth. The requirement is at least 100 steps. */
export const MAX_UNDO_STEPS = 128;

const IDENTITY_CODEC: TileCodec = {
  pack: (raw) => Promise.resolve(raw),
  unpack: (packed) => Promise.resolve(packed),
};

export interface PainterState {
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Owns the document's pixels on the CPU side and its undo history, and
 * keeps both in step with the renderer.
 *
 * Bookkeeping runs through one ordered queue. A stroke is merged on the GPU
 * at once; its changed tiles are read back without blocking, and the result
 * is recorded when it arrives. Undo and redo wait in the same queue, so they
 * always see every earlier stroke fully recorded.
 */
export class Painter {
  readonly grid: TileGrid;
  readonly store: TileStore;
  private readonly history: History;
  private readonly codec: TileCodec;
  private queue: Promise<void> = Promise.resolve();
  private restoring = 0;

  constructor(
    private readonly renderer: Renderer,
    tileSize: number,
    codec: TileCodec | null,
    private readonly onState: (state: PainterState) => void,
    private readonly onRepaint: () => void,
  ) {
    this.grid = new TileGrid(renderer.docWidth, renderer.docHeight, tileSize);
    this.store = new TileStore(this.grid, renderer.premultipliedTiles);
    this.history = new History(MAX_UNDO_STEPS, codec);
    this.codec = codec ?? IDENTITY_CODEC;
  }

  /** True while undo or redo is rewriting the canvas; new strokes must wait. */
  get blocked(): boolean {
    return this.restoring > 0;
  }

  /** Colour of the canvas as it was before the stroke in progress. */
  readonly sampleCanvas = (x: number, y: number, radius: number): CanvasColor => this.store.sample(x, y, radius);

  private enqueue(task: () => Promise<void> | void): void {
    this.queue = this.queue
      .then(task)
      .catch((err) => console.warn('Painter task failed:', err))
      .then(() => this.onState({ canUndo: this.history.canUndo, canRedo: this.history.canRedo }));
  }

  /** Records a stroke the renderer has just merged; `touched` are the tiles it may have changed. */
  commitStroke(touched: ReadonlySet<number>): void {
    if (touched.size === 0) return;
    const pending = this.renderer.readTiles([...touched]);
    // Avoid an unhandled rejection if the read fails before its turn in the queue.
    pending.catch(() => undefined);
    this.enqueue(async () => {
      const tiles = await pending;
      const changes: TileChange[] = [];
      for (const [index, pixels] of tiles) {
        const before = this.store.get(index);
        const after = isBlank(pixels) ? null : new TileRef(pixels);
        if (!before && !after) continue;
        this.store.set(index, after);
        changes.push({ index, before, after });
      }
      this.history.push({ changes });
    });
  }

  private async apply(entry: HistoryEntry, side: 'before' | 'after'): Promise<void> {
    const pixels = await Promise.all(entry.changes.map((c) => c[side]?.raw(this.codec) ?? null));
    entry.changes.forEach((change, i) => {
      this.renderer.writeTile(change.index, pixels[i] ?? null);
      this.store.set(change.index, change[side]);
    });
    this.onRepaint();
  }

  private step(direction: 'undo' | 'redo'): void {
    this.restoring++;
    this.enqueue(async () => {
      try {
        const entry = direction === 'undo' ? this.history.undo() : this.history.redo();
        if (entry) await this.apply(entry, direction === 'undo' ? 'before' : 'after');
      } finally {
        this.restoring--;
      }
    });
  }

  undo(): void {
    this.step('undo');
  }

  redo(): void {
    this.step('redo');
  }

  /** Erases the whole canvas as one undoable step. */
  clear(): void {
    this.renderer.clearDocument();
    this.onRepaint();
    this.enqueue(() => {
      const changes: TileChange[] = [];
      for (const [index, before] of [...this.store.entries()]) {
        changes.push({ index, before, after: null });
        this.store.set(index, null);
      }
      this.history.push({ changes });
    });
  }

  /** Repaints the layer from the CPU copy after the renderer lost its surface. */
  restoreSurface(): void {
    this.enqueue(() => {
      for (const [index, ref] of this.store.entries()) this.renderer.writeTile(index, ref.rawNow);
      this.onRepaint();
    });
  }
}
