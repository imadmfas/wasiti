import type { TileCodec, TileRef } from './tile-ref';

export interface TileChange {
  /** Pixel surface the tile belongs to (a layer or a layer mask). */
  surface: string;
  index: number;
  /** Tile before the action; null means it was empty. */
  before: TileRef | null;
  /** Tile after the action; null means it became empty. */
  after: TileRef | null;
}

/**
 * One undoable action. `D` is the document-structure snapshot type; an entry
 * carries snapshots only when the action changed the layer tree.
 */
export interface HistoryEntry<D = unknown> {
  changes: TileChange[];
  docBefore?: D;
  docAfter?: D;
}

/** Entries this close to the top of the undo stack stay unpacked for instant undo. */
const KEEP_RAW = 3;

/**
 * Linear undo/redo of tile changes. Each entry stores only the tiles an
 * action changed. Entries deeper than a few steps are packed in the
 * background, which is what makes a long history affordable.
 */
export class History<D = unknown> {
  private undoStack: HistoryEntry<D>[] = [];
  private redoStack: HistoryEntry<D>[] = [];

  constructor(
    readonly maxSteps: number,
    private readonly codec: TileCodec | null = null,
  ) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  /** Records a finished action. Anything that had been undone can no longer be redone. */
  push(entry: HistoryEntry<D>): void {
    if (entry.changes.length === 0 && entry.docAfter === undefined) return;
    this.undoStack.push(entry);
    this.redoStack = [];
    if (this.undoStack.length > this.maxSteps) this.undoStack.splice(0, this.undoStack.length - this.maxSteps);
    this.packOlder();
  }

  /** Returns the entry to revert (apply each change's `before`), or null. */
  undo(): HistoryEntry<D> | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    return entry;
  }

  /** Returns the entry to re-apply (apply each change's `after`), or null. */
  redo(): HistoryEntry<D> | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    return entry;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  /** Memory currently held by tiles that are not on the canvas. */
  get bytes(): number {
    const seen = new Set<TileRef>();
    let total = 0;
    for (const entry of [...this.undoStack, ...this.redoStack]) {
      for (const change of entry.changes) {
        for (const ref of [change.before, change.after]) {
          if (ref && !ref.live && !seen.has(ref)) {
            seen.add(ref);
            total += ref.bytes;
          }
        }
      }
    }
    return total;
  }

  private packOlder(): void {
    if (!this.codec) return;
    const codec = this.codec;
    const limit = this.undoStack.length - KEEP_RAW;
    for (let i = Math.max(0, limit - 2); i < limit; i++) {
      for (const change of this.undoStack[i]!.changes) {
        for (const ref of [change.before, change.after]) {
          if (ref && !ref.live && !ref.isPacked) void ref.pack(codec).catch(() => undefined);
        }
      }
    }
  }
}
