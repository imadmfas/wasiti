import { describe, expect, it } from 'vitest';
import { createRandom } from '../src/core/math/random';
import { recognizeShape, resample, shapePath, pathLength } from '../src/core/shapes/recognize';
import type { Point } from '../src/core/view/viewport';

/** Adds a hand wobble of up to `amount` pixels. */
function wobble(points: Point[], amount: number, seed = 3): Point[] {
  const random = createRandom(seed);
  let dx = 0;
  let dy = 0;
  return points.map((p) => {
    dx += ((random() - 0.5) * 2 * amount - dx) * 0.35;
    dy += ((random() - 0.5) * 2 * amount - dy) * 0.35;
    return { x: p.x + dx, y: p.y + dy };
  });
}

function along(vertices: Point[], closed: boolean, step = 4): Point[] {
  const out: Point[] = [];
  const n = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < n; i++) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    const count = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
    for (let k = 0; k < count; k++) out.push({ x: a.x + ((b.x - a.x) * k) / count, y: a.y + ((b.y - a.y) * k) / count });
  }
  out.push(closed ? vertices[0]! : vertices[vertices.length - 1]!);
  return out;
}

function ring(cx: number, cy: number, rx: number, ry: number, rotation = 0, from = 0, sweep = Math.PI * 2): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = from + (i / 120) * sweep;
    const u = Math.cos(t) * rx;
    const v = Math.sin(t) * ry;
    out.push({ x: cx + u * Math.cos(rotation) - v * Math.sin(rotation), y: cy + u * Math.sin(rotation) + v * Math.cos(rotation) });
  }
  return out;
}

describe('resampling', () => {
  it('spaces points evenly and keeps the ends', () => {
    const out = resample([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 100, y: 0 }], 11);
    expect(out.length).toBe(11);
    expect(out[0]).toEqual({ x: 0, y: 0 });
    expect(out[10]).toEqual({ x: 100, y: 0 });
    expect(out[5]!.x).toBeCloseTo(50);
  });
});

describe('shape recognition', () => {
  it('straightens a wobbly line', () => {
    const shape = recognizeShape(wobble(along([{ x: 20, y: 30 }, { x: 420, y: 230 }], false), 5));
    expect(shape?.kind).toBe('line');
  });

  it('levels a nearly horizontal line', () => {
    const shape = recognizeShape(wobble(along([{ x: 20, y: 100 }, { x: 420, y: 106 }], false), 3));
    expect(shape?.kind).toBe('line');
    if (shape?.kind === 'line') expect(shape.b.y).toBeCloseTo(shape.a.y);
  });

  it('turns a rough round loop into a circle', () => {
    const shape = recognizeShape(wobble(ring(300, 300, 150, 140, 0, 0.4, Math.PI * 2 + 0.15), 5));
    expect(shape?.kind).toBe('circle');
    if (shape?.kind === 'circle') {
      expect(shape.cx).toBeGreaterThan(285);
      expect(shape.cx).toBeLessThan(315);
      expect(shape.rx).toBeGreaterThan(135);
      expect(shape.rx).toBeLessThan(160);
    }
  });

  it('keeps an oval an ellipse, with its tilt', () => {
    const shape = recognizeShape(wobble(ring(300, 300, 200, 90, 0.5), 4));
    expect(shape?.kind).toBe('ellipse');
    if (shape?.kind === 'ellipse') {
      expect(shape.rotation).toBeCloseTo(0.5, 1);
      expect(shape.rx).toBeGreaterThan(185);
      expect(shape.ry).toBeLessThan(105);
    }
  });

  it('squares up a hand-drawn rectangle started in the middle of an edge', () => {
    const drawn = wobble(
      along([{ x: 200, y: 100 }, { x: 402, y: 104 }, { x: 398, y: 300 }, { x: 98, y: 296 }, { x: 102, y: 100 }, { x: 196, y: 102 }], false),
      4,
    );
    const shape = recognizeShape(drawn);
    expect(shape?.kind).toBe('rectangle');
    if (shape?.kind === 'rectangle') {
      const xs = shape.points.map((p) => Math.round(p.x)).sort((a, b) => a - b);
      const ys = shape.points.map((p) => Math.round(p.y)).sort((a, b) => a - b);
      // Axis aligned: two distinct x values and two distinct y values.
      expect(xs[0]).toBe(xs[1]);
      expect(xs[2]).toBe(xs[3]);
      expect(ys[0]).toBe(ys[1]);
      expect(Math.abs(xs[0]! - 100)).toBeLessThan(10);
      expect(Math.abs(xs[3]! - 400)).toBeLessThan(10);
    }
  });

  it('recognises a tilted rectangle without levelling it', () => {
    const rot = (p: Point): Point => ({ x: 300 + p.x * Math.cos(0.5) - p.y * Math.sin(0.5), y: 300 + p.x * Math.sin(0.5) + p.y * Math.cos(0.5) });
    const drawn = wobble(along([{ x: -150, y: -80 }, { x: 150, y: -80 }, { x: 150, y: 80 }, { x: -150, y: 80 }].map(rot), true), 3);
    const shape = recognizeShape(drawn);
    expect(shape?.kind).toBe('rectangle');
    if (shape?.kind === 'rectangle') {
      const [a, b] = shape.points as [Point, Point];
      const angle = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) % (Math.PI / 2);
      expect(Math.min(angle, Math.PI / 2 - angle)).toBeGreaterThan(0.3);
    }
  });

  it('recognises a triangle', () => {
    const shape = recognizeShape(wobble(along([{ x: 100, y: 300 }, { x: 250, y: 60 }, { x: 400, y: 300 }], true), 4));
    expect(shape?.kind).toBe('triangle');
  });

  it('keeps a lopsided four-sided figure as drawn, with straight sides', () => {
    const shape = recognizeShape(wobble(along([{ x: 150, y: 100 }, { x: 350, y: 100 }, { x: 450, y: 300 }, { x: 50, y: 300 }], true), 3));
    expect(shape?.kind).toBe('quad');
  });

  it('leaves freehand curves alone', () => {
    const wave: Point[] = [];
    for (let i = 0; i <= 100; i++) wave.push({ x: i * 4, y: 200 + Math.sin(i / 8) * 60 });
    expect(recognizeShape(wave)).toBeNull();
    const spiral: Point[] = [];
    for (let i = 0; i <= 200; i++) spiral.push({ x: 300 + Math.cos(i / 10) * i, y: 300 + Math.sin(i / 10) * i });
    expect(recognizeShape(spiral)).toBeNull();
    const arc = ring(300, 300, 150, 150, 0, 0, Math.PI);
    expect(recognizeShape(arc)).toBeNull();
  });

  it('ignores dots and tiny marks', () => {
    expect(recognizeShape([{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 6 }])).toBeNull();
  });
});

describe('shape outlines', () => {
  it('walks a rectangle all the way round at the asked spacing', () => {
    const path = shapePath({ kind: 'rectangle', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] }, 2);
    expect(path[0]).toEqual(path[path.length - 1]);
    expect(pathLength(path)).toBeCloseTo(300);
    for (let i = 1; i < path.length; i++) {
      expect(Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y)).toBeLessThanOrEqual(2.0001);
    }
  });

  it('closes a circle and stays on its radius', () => {
    const path = shapePath({ kind: 'circle', cx: 50, cy: 50, rx: 40, ry: 40, rotation: 0 }, 2);
    expect(path[0]!.x).toBeCloseTo(path[path.length - 1]!.x);
    for (const p of path) expect(Math.hypot(p.x - 50, p.y - 50)).toBeCloseTo(40);
  });
});
