import { describe, expect, it } from 'vitest';
import { makeGrain, makeShape, TEXTURE_GRAINS, TEXTURE_SHAPES } from '../src/core/brush/shapes';
import { extractTile, isBlank, TileGrid } from '../src/core/tiles/tile-grid';
import { TileStore } from '../src/core/tiles/tile-store';
import { History, type TileChange } from '../src/core/undo/history';
import { TileRef, type TileCodec } from '../src/core/undo/tile-ref';

const tile = (value: number, length = 16): TileRef => new TileRef(new Uint8Array(length).fill(value));

/** Toy codec: stores one byte of the (uniform) tile; counts its calls. */
function fakeCodec(): TileCodec & { packs: number; unpacks: number } {
  const codec = {
    packs: 0,
    unpacks: 0,
    pack: (raw: Uint8Array) => {
      codec.packs++;
      return Promise.resolve(raw.slice(0, 1));
    },
    unpack: (packed: Uint8Array, rawLength: number) => {
      codec.unpacks++;
      return Promise.resolve(new Uint8Array(rawLength).fill(packed[0]!));
    },
  };
  return codec;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Minimal document: applies history entries to a TileStore the way the painter does. */
class Doc {
  readonly store = new TileStore(new TileGrid(1024, 1024), true);
  readonly history: History;
  constructor(maxSteps: number, codec: TileCodec | null = null) {
    this.history = new History(maxSteps, codec);
  }
  paint(index: number, value: number | null): void {
    const before = this.store.get(index);
    const after = value === null ? null : tile(value);
    this.store.set(index, after);
    this.history.push({ changes: [{ surface: 'layer', index, before, after }] });
  }
  undo(): boolean {
    const entry = this.history.undo();
    entry?.changes.forEach((c) => this.store.set(c.index, c.before));
    return entry !== null;
  }
  redo(): boolean {
    const entry = this.history.redo();
    entry?.changes.forEach((c) => this.store.set(c.index, c.after));
    return entry !== null;
  }
  value(index: number): number | null {
    return this.store.get(index)?.rawNow?.[0] ?? null;
  }
}

describe('History', () => {
  it('undoes and redoes tile changes in order', () => {
    const doc = new Doc(10);
    doc.paint(0, 1);
    doc.paint(0, 2);
    doc.paint(3, 9);
    expect([doc.value(0), doc.value(3)]).toEqual([2, 9]);
    doc.undo();
    expect([doc.value(0), doc.value(3)]).toEqual([2, null]);
    doc.undo();
    expect(doc.value(0)).toBe(1);
    doc.undo();
    expect(doc.value(0)).toBe(null);
    expect(doc.undo()).toBe(false);
    doc.redo();
    doc.redo();
    doc.redo();
    expect([doc.value(0), doc.value(3)]).toEqual([2, 9]);
    expect(doc.redo()).toBe(false);
  });

  it('drops the redo branch when a new action is recorded', () => {
    const doc = new Doc(10);
    doc.paint(0, 1);
    doc.paint(0, 2);
    doc.undo();
    expect(doc.history.canRedo).toBe(true);
    doc.paint(0, 5);
    expect(doc.history.canRedo).toBe(false);
    doc.undo();
    expect(doc.value(0)).toBe(1);
  });

  it('keeps at least 100 steps and discards only the oldest beyond the limit', () => {
    const doc = new Doc(128);
    for (let i = 1; i <= 150; i++) doc.paint(0, i % 250);
    expect(doc.history.undoCount).toBe(128);
    let steps = 0;
    while (doc.undo()) steps++;
    expect(steps).toBe(128);
    expect(doc.value(0)).toBe(22);
  });

  it('ignores entries that change neither pixels nor structure', () => {
    const history = new History<string>(10);
    history.push({ changes: [] });
    expect(history.canUndo).toBe(false);
  });

  it('records structure-only entries with their snapshots', () => {
    const history = new History<string>(10);
    history.push({ changes: [], docBefore: 'one layer', docAfter: 'two layers' });
    expect(history.undo()).toMatchObject({ docBefore: 'one layer', docAfter: 'two layers' });
    expect(history.redo()?.docAfter).toBe('two layers');
  });

  it('shares unchanged tiles between entries instead of copying them', () => {
    const doc = new Doc(10);
    doc.paint(0, 1);
    doc.paint(0, 2);
    const second = doc.history.undo()!;
    const first = doc.history.undo()!;
    expect(second.changes[0]!.before).toBe(first.changes[0]!.after);
  });

  it('erasing to empty and back restores the tile', () => {
    const doc = new Doc(10);
    doc.paint(2, 7);
    doc.paint(2, null);
    expect(doc.value(2)).toBe(null);
    doc.undo();
    expect(doc.value(2)).toBe(7);
  });

  it('packs tiles of older entries but never the live canvas', async () => {
    const codec = fakeCodec();
    const doc = new Doc(128, codec);
    for (let i = 1; i <= 12; i++) doc.paint(0, i);
    await flush();
    expect(codec.packs).toBeGreaterThan(0);
    expect(doc.store.get(0)!.isPacked).toBe(false);
    expect(doc.value(0)).toBe(12);
    const rawBytes = 16 * 11;
    expect(doc.history.bytes).toBeLessThan(rawBytes);
  });

  it('restores packed tiles on undo', async () => {
    const codec = fakeCodec();
    const doc = new Doc(128, codec);
    for (let i = 1; i <= 12; i++) doc.paint(0, i);
    await flush();
    for (let i = 11; i >= 1; i--) {
      const entry = doc.history.undo()!;
      const change = entry.changes[0] as TileChange;
      const raw = await change.before!.raw(codec);
      doc.store.set(0, change.before);
      expect(raw[0]).toBe(i);
      expect(raw.length).toBe(16);
    }
    expect(codec.unpacks).toBeGreaterThan(0);
  });
});

describe('TileRef', () => {
  it('does not pack a live tile and keeps data if it goes live mid-pack', async () => {
    const codec = fakeCodec();
    const live = tile(3);
    live.live = true;
    await live.pack(codec);
    expect(live.isPacked).toBe(false);

    const racing = tile(4);
    const packing = racing.pack(codec);
    racing.live = true;
    await packing;
    expect(racing.isPacked).toBe(false);
    expect(racing.rawNow![0]).toBe(4);
  });

  it('reports the memory it holds', async () => {
    const codec = fakeCodec();
    const ref = tile(5, 64);
    expect(ref.bytes).toBe(64);
    await ref.pack(codec);
    expect(ref.bytes).toBe(1);
    expect((await ref.raw(codec)).length).toBe(64);
    expect(ref.bytes).toBe(64);
  });
});

describe('TileGrid', () => {
  const grid = new TileGrid(600, 300, 256);

  it('covers the document with partial tiles at the edges', () => {
    expect([grid.cols, grid.rows]).toEqual([3, 2]);
    expect(grid.rect(0)).toEqual({ x: 0, y: 0, w: 256, h: 256 });
    expect(grid.rect(5)).toEqual({ x: 512, y: 256, w: 88, h: 44 });
  });

  it('finds the tiles a dab touches and ignores dabs outside the document', () => {
    const into = new Set<number>();
    const stamp = { x: 256, y: 256, size: 20, roundness: 1, angle: 0, alpha: 1, r: 0, g: 0, b: 0 };
    grid.addTilesForStamp(stamp, into);
    expect([...into].sort()).toEqual([0, 1, 3, 4]);
    const outside = new Set<number>();
    grid.addTilesForStamp({ ...stamp, x: -500, y: -500 }, outside);
    expect(outside.size).toBe(0);
  });

  it('bounds a set of tiles and extracts one tile from a block', () => {
    const block = grid.bounds([1, 5])!;
    expect(block).toEqual({ x: 256, y: 0, w: 344, h: 300 });
    const pixels = new Uint8Array(block.w * block.h * 4);
    const r = grid.rect(5);
    const firstPixel = ((r.y - block.y) * block.w + (r.x - block.x)) * 4;
    pixels[firstPixel + 3] = 200;
    const out = extractTile(pixels, block, r);
    expect(out.length).toBe(88 * 44 * 4);
    expect(out[3]).toBe(200);
    expect(isBlank(out)).toBe(false);
    expect(isBlank(extractTile(pixels, block, grid.rect(1)))).toBe(true);
    expect(grid.bounds([])).toBe(null);
  });
});

describe('TileStore sampling', () => {
  it('returns transparent for empty areas and the stored colour elsewhere', () => {
    const grid = new TileGrid(512, 512, 256);
    const premultiplied = new TileStore(grid, true);
    const straight = new TileStore(grid, false);
    const fill = (rgba: number[]): TileRef => {
      const raw = new Uint8Array(256 * 256 * 4);
      for (let i = 0; i < raw.length; i += 4) raw.set(rgba, i);
      return new TileRef(raw);
    };
    // Half-transparent pure red in both encodings.
    premultiplied.set(3, fill([128, 0, 0, 128]));
    straight.set(3, fill([255, 0, 0, 128]));
    for (const store of [premultiplied, straight]) {
      expect(store.sample(100, 100, 5).a).toBe(0);
      const c = store.sample(400, 400, 5);
      expect(c.r).toBeCloseTo(1, 1);
      expect(c.g).toBe(0);
      expect(c.a).toBeCloseTo(0.5, 1);
      expect(store.sample(-10, 900, 5).a).toBe(0);
    }
  });

  it('marks tiles live while they are on the canvas', () => {
    const store = new TileStore(new TileGrid(512, 512, 256), true);
    const a = tile(1);
    const b = tile(2);
    store.set(0, a);
    expect(a.live).toBe(true);
    store.set(0, b);
    expect([a.live, b.live]).toEqual([false, true]);
    store.set(0, null);
    expect(b.live).toBe(false);
    expect(store.size).toBe(0);
  });
});

describe('brush artwork', () => {
  it('is generated identically every time and is not blank', () => {
    for (const id of TEXTURE_SHAPES) {
      const a = makeShape(id);
      expect(a).toEqual(makeShape(id));
      expect(Math.max(...a)).toBeGreaterThan(200);
      // Corners of a dab shape are empty so dabs have no square outline.
      expect(a[0]).toBeLessThan(40);
    }
    for (const id of TEXTURE_GRAINS) {
      const g = makeGrain(id);
      expect(g).toEqual(makeGrain(id));
      const mean = g.reduce((sum, v) => sum + v, 0) / g.length;
      expect(mean).toBeGreaterThan(40);
      expect(mean).toBeLessThan(215);
    }
  });
});
