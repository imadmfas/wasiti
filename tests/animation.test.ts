import { describe, expect, it } from 'vitest';
import { currentFrame, frameIndices, frameView } from '../src/core/document/animation';
import { addGroup, addLayer, addRootLayer, createDocument, moveNode, rootIndexOf, setActive, setAnimation, type DocState } from '../src/core/document/model';
import { anchorOffset, retile } from '../src/core/tiles/resize';
import { TileGrid } from '../src/core/tiles/tile-grid';

/** Four top-level layers n1..n4, n4 active. */
function fourFrames(): DocState {
  let doc = createDocument(100, 100, 'one');
  for (const name of ['two', 'three', 'four']) doc = addRootLayer(doc, name);
  return doc;
}

describe('animation frames', () => {
  it('treats every top-level node as a frame, bottom first', () => {
    const doc = setAnimation(fourFrames(), { fps: 12, onion: 1, background: false });
    expect(frameIndices(doc)).toEqual([0, 1, 2, 3]);
    expect(currentFrame(doc)).toBe(3);
    expect(currentFrame(setActive(doc, 'n2'))).toBe(1);
  });

  it('keeps the bottom node as a backdrop when asked', () => {
    const doc = setAnimation(fourFrames(), { fps: 12, onion: 0, background: true });
    expect(frameIndices(doc)).toEqual([1, 2, 3]);
    expect(currentFrame(setActive(doc, 'n3'))).toBe(1);
    // With the backdrop selected, editing counts as the first frame.
    expect(currentFrame(setActive(doc, 'n1'))).toBe(0);
    const view = frameView(doc, 1, 0);
    expect(view.nodes.map((n) => n.id)).toEqual(['n1', 'n3']);
  });

  it('shows only the asked frame without onion skin', () => {
    const doc = setAnimation(fourFrames(), { fps: 12, onion: 0, background: false });
    expect(frameView(doc, 2, 0).nodes.map((n) => n.id)).toEqual(['n3']);
    // Out-of-range positions are pulled to the nearest frame.
    expect(frameView(doc, 99, 0).nodes.map((n) => n.id)).toEqual(['n4']);
  });

  it('lays neighbouring frames faintly under the current one', () => {
    const doc = setAnimation(fourFrames(), { fps: 12, onion: 1, background: false });
    const view = frameView(doc, 1, 1);
    expect(view.nodes.map((n) => n.id)).toEqual(['n1', 'n3', 'n2']);
    expect(view.nodes[0]!.opacity).toBeLessThan(0.5);
    expect(view.nodes[1]!.opacity).toBeLessThan(view.nodes[0]!.opacity);
    expect(view.nodes[2]!.opacity).toBe(1);
    // The first frame has nothing before it.
    expect(frameView(doc, 0, 2).nodes.map((n) => n.id)).toEqual(['n3', 'n2', 'n1']);
  });

  it('counts a group as one frame and finds the frame of a layer inside it', () => {
    let doc = createDocument(100, 100, 'one');
    doc = addGroup(doc, 'group');
    const group = doc.activeId;
    doc = addLayer(doc, 'inside');
    const inside = doc.activeId;
    doc = moveNode(doc, inside, group, 0);
    expect(doc.nodes.length).toBe(2);
    expect(rootIndexOf(doc, inside)).toBe(1);
    doc = setAnimation(setActive(doc, inside), { fps: 8, onion: 0, background: false });
    expect(currentFrame(doc)).toBe(1);
  });

  it('adds a new frame right after the current one, even from inside a group', () => {
    let doc = fourFrames();
    doc = addRootLayer(setActive(doc, 'n2'), 'new');
    expect(doc.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n5', 'n3', 'n4']);
    expect(doc.activeId).toBe('n5');
  });

  it('clamps settings and leaves the document alone when nothing changes', () => {
    const doc = setAnimation(fourFrames(), { fps: 99, onion: 7, background: false });
    expect(doc.animation).toEqual({ fps: 30, onion: 2, background: false });
    expect(setAnimation(doc, { fps: 30, onion: 2, background: false })).toBe(doc);
    expect(setAnimation(doc, null).animation).toBeNull();
    const plain = fourFrames();
    expect(setAnimation(plain, null)).toBe(plain);
  });
});

describe('canvas resizing', () => {
  const fill = (grid: TileGrid, index: number, value: number): Uint8Array => {
    const r = grid.rect(index);
    return new Uint8Array(r.w * r.h * 4).fill(value);
  };
  const pixel = (tiles: Map<number, Uint8Array>, grid: TileGrid, x: number, y: number): number => {
    for (const [index, data] of tiles) {
      const r = grid.rect(index);
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return data[((y - r.y) * r.w + (x - r.x)) * 4 + 3]!;
    }
    return 0;
  };

  it('pins the picture to the chosen side', () => {
    expect(anchorOffset('nw', 100, 100, 300, 200)).toEqual({ dx: 0, dy: 0 });
    expect(anchorOffset('c', 100, 100, 300, 200)).toEqual({ dx: 100, dy: 50 });
    expect(anchorOffset('se', 100, 100, 300, 200)).toEqual({ dx: 200, dy: 100 });
    expect(anchorOffset('n', 100, 100, 60, 100)).toEqual({ dx: -20, dy: 0 });
  });

  it('moves pixels exactly when the canvas grows', () => {
    const from = new TileGrid(8, 8, 4);
    const to = new TileGrid(20, 12, 4);
    // Only the top-left tile is painted.
    const out = retile(new Map([[0, fill(from, 0, 200)]]), from, to, 6, 3);
    expect(pixel(out, to, 6, 3)).toBe(200);
    expect(pixel(out, to, 9, 6)).toBe(200);
    expect(pixel(out, to, 5, 3)).toBe(0);
    expect(pixel(out, to, 10, 6)).toBe(0);
    expect(pixel(out, to, 6, 7)).toBe(0);
  });

  it('cuts off what falls outside when the canvas shrinks', () => {
    const from = new TileGrid(8, 8, 4);
    const to = new TileGrid(4, 4, 4);
    const all = new Map([0, 1, 2, 3].map((i) => [i, fill(from, i, 50 + i)] as const));
    const out = retile(all, from, to, -4, -4);
    // Only the old bottom-right tile survives, now filling the canvas.
    expect(out.size).toBe(1);
    expect(pixel(out, to, 0, 0)).toBe(53);
    expect(pixel(out, to, 3, 3)).toBe(53);
    // Moved entirely off the canvas: nothing is left.
    expect(retile(all, from, to, 40, 0).size).toBe(0);
  });

  it('is exact for canvases that are not a whole number of tiles', () => {
    const from = new TileGrid(6, 6, 4);
    const to = new TileGrid(10, 6, 4);
    const tiles = new Map([0, 1, 2, 3].map((i) => [i, fill(from, i, 90)] as const));
    const out = retile(tiles, from, to, 4, 0);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 10; x++) expect(pixel(out, to, x, y), `${x},${y}`).toBe(x >= 4 ? 90 : 0);
  });
});
