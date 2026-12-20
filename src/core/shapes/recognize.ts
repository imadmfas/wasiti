import type { Point } from '../view/viewport';

/** A clean shape recognised in a hand-drawn stroke. */
export type Shape =
  | { kind: 'line'; a: Point; b: Point }
  | { kind: 'circle' | 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotation: number }
  | { kind: 'triangle' | 'rectangle' | 'quad'; points: Point[] };

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export function pathLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += dist(points[i - 1]!, points[i]!);
  return length;
}

/** `count` points evenly spaced along the path, first and last kept. */
export function resample(points: readonly Point[], count: number): Point[] {
  const total = pathLength(points);
  if (points.length < 2 || total === 0) return points.slice(0, 1);
  const step = total / (count - 1);
  const out: Point[] = [points[0]!];
  let travelled = 0;
  let next = step;
  for (let i = 1; i < points.length && out.length < count - 1; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = dist(a, b);
    while (d > 0 && travelled + d >= next && out.length < count - 1) {
      const t = (next - travelled) / d;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      next += step;
    }
    travelled += d;
  }
  out.push(points[points.length - 1]!);
  return out;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

/** Ramer-Douglas-Peucker on points[from..to]; pushes kept indices after `from`. */
function simplify(points: readonly Point[], from: number, to: number, epsilon: number, keep: number[]): void {
  let worst = 0;
  let index = -1;
  for (let i = from + 1; i < to; i++) {
    const d = distanceToSegment(points[i]!, points[from]!, points[to]!);
    if (d > worst) {
      worst = d;
      index = i;
    }
  }
  if (index >= 0 && worst > epsilon) {
    simplify(points, from, index, epsilon, keep);
    keep.push(index);
    simplify(points, index, to, epsilon, keep);
  }
}

/** Interior angle at b, radians (pi = straight). */
function angleAt(a: Point, b: Point, c: Point): number {
  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu === 0 || lv === 0) return Math.PI;
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv))));
}

/** Corners of a closed loop: simplified, with flat and doubled corners removed. */
function corners(loop: readonly Point[], diagonal: number): Point[] {
  const n = loop.length;
  let far = 0;
  let farDistance = 0;
  for (let i = 1; i < n; i++) {
    const d = dist(loop[0]!, loop[i]!);
    if (d > farDistance) {
      farDistance = d;
      far = i;
    }
  }
  const closed = [...loop, loop[0]!];
  const keep = [0];
  simplify(closed, 0, far, diagonal * 0.05, keep);
  keep.push(far);
  simplify(closed, far, n, diagonal * 0.05, keep);
  let vertices = keep.map((i) => closed[i]!);
  // The stroke's start is always kept by the split above; drop it (and any
  // other vertex) when it lies along an edge or doubles a neighbour.
  let changed = true;
  while (changed && vertices.length > 3) {
    changed = false;
    for (let i = 0; i < vertices.length; i++) {
      const prev = vertices[(i + vertices.length - 1) % vertices.length]!;
      const next = vertices[(i + 1) % vertices.length]!;
      const here = vertices[i]!;
      if (dist(here, next) < diagonal * 0.1) {
        // Two close vertices are one rounded corner: keep the point where the
        // neighbouring edges would meet, approximated by their midpoint.
        const merged = { x: (here.x + next.x) / 2, y: (here.y + next.y) / 2 };
        vertices = vertices.filter((_, k) => k !== i && k !== (i + 1) % vertices.length);
        vertices.splice(Math.min(i, vertices.length), 0, merged);
        changed = true;
        break;
      }
      if (angleAt(prev, here, next) > (150 * Math.PI) / 180) {
        vertices = vertices.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return vertices;
}

function polygonError(loop: readonly Point[], vertices: readonly Point[]): number {
  let sum = 0;
  for (const p of loop) {
    let best = Infinity;
    for (let i = 0; i < vertices.length; i++) {
      best = Math.min(best, distanceToSegment(p, vertices[i]!, vertices[(i + 1) % vertices.length]!));
    }
    sum += best;
  }
  return sum / loop.length;
}

interface EllipseFit {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number;
  /** Mean distance of the points from the ellipse, roughly, in pixels. */
  error: number;
}

function fitEllipse(loop: readonly Point[]): EllipseFit | null {
  let mx = 0;
  let my = 0;
  for (const p of loop) {
    mx += p.x;
    my += p.y;
  }
  mx /= loop.length;
  my /= loop.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of loop) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  let rotation = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Nearly level or upright: make it exactly so.
  const snap = (8 * Math.PI) / 180;
  if (Math.abs(rotation) < snap) rotation = 0;
  else if (Math.abs(Math.abs(rotation) - Math.PI / 2) < snap) rotation = Math.PI / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const p of loop) {
    const u = (p.x - mx) * cos + (p.y - my) * sin;
    const v = -(p.x - mx) * sin + (p.y - my) * cos;
    uMin = Math.min(uMin, u);
    uMax = Math.max(uMax, u);
    vMin = Math.min(vMin, v);
    vMax = Math.max(vMax, v);
  }
  const rx = (uMax - uMin) / 2;
  const ry = (vMax - vMin) / 2;
  if (rx < 1 || ry < 1) return null;
  const uc = (uMax + uMin) / 2;
  const vc = (vMax + vMin) / 2;
  let deviation = 0;
  for (const p of loop) {
    const u = (p.x - mx) * cos + (p.y - my) * sin - uc;
    const v = -(p.x - mx) * sin + (p.y - my) * cos - vc;
    deviation += Math.abs(Math.hypot(u / rx, v / ry) - 1);
  }
  return {
    cx: mx + uc * cos - vc * sin,
    cy: my + uc * sin + vc * cos,
    rx,
    ry,
    rotation,
    error: (deviation / loop.length) * Math.min(rx, ry),
  };
}

/** A hand-drawn four-sided figure with square corners becomes a true rectangle. */
function squareUp(v: readonly Point[]): Point[] | null {
  const tolerance = (20 * Math.PI) / 180;
  for (let i = 0; i < 4; i++) {
    if (Math.abs(angleAt(v[(i + 3) % 4]!, v[i]!, v[(i + 1) % 4]!) - Math.PI / 2) > tolerance) return null;
  }
  // Average edge direction modulo a quarter turn.
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < 4; i++) {
    const a = v[i]!;
    const b = v[(i + 1) % 4]!;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const length = dist(a, b);
    sx += Math.cos(angle * 4) * length;
    sy += Math.sin(angle * 4) * length;
  }
  let theta = Math.atan2(sy, sx) / 4;
  if (Math.abs(theta) < (4 * Math.PI) / 180) theta = 0;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const us = v.map((p) => p.x * cos + p.y * sin).sort((a, b) => a - b);
  const vs = v.map((p) => -p.x * sin + p.y * cos).sort((a, b) => a - b);
  const u0 = (us[0]! + us[1]!) / 2;
  const u1 = (us[2]! + us[3]!) / 2;
  const v0 = (vs[0]! + vs[1]!) / 2;
  const v1 = (vs[2]! + vs[3]!) / 2;
  const back = (u: number, w: number): Point => ({ x: u * cos - w * sin, y: u * sin + w * cos });
  return [back(u0, v0), back(u1, v0), back(u1, v1), back(u0, v1)];
}

/**
 * Recognises a line, circle, ellipse, triangle or four-sided shape in a
 * stroke. Returns null when the stroke is none of these, so freehand
 * drawing is left alone.
 */
export function recognizeShape(input: readonly Point[]): Shape | null {
  if (input.length < 3) return null;
  const points = resample(input, 96);
  if (points.length < 3) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const diagonal = Math.hypot(x1 - x0, y1 - y0);
  if (diagonal < 8) return null;
  const length = pathLength(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const gap = dist(first, last);

  if (gap < diagonal * 0.25 && length > diagonal * 1.8) {
    const loop = points.slice(0, -1);
    const vertices = corners(loop, diagonal);
    const ellipse = fitEllipse(loop);
    const polygon = vertices.length === 3 || vertices.length === 4 ? polygonError(loop, vertices) : Infinity;
    const limit = diagonal * 0.045;
    if (ellipse && ellipse.error <= polygon && ellipse.error < limit) {
      const { cx, cy, rx, ry, rotation } = ellipse;
      if (Math.min(rx, ry) / Math.max(rx, ry) > 0.88) {
        const r = (rx + ry) / 2;
        return { kind: 'circle', cx, cy, rx: r, ry: r, rotation: 0 };
      }
      return { kind: 'ellipse', cx, cy, rx, ry, rotation };
    }
    if (polygon < limit) {
      if (vertices.length === 3) return { kind: 'triangle', points: vertices };
      const square = squareUp(vertices);
      return square ? { kind: 'rectangle', points: square } : { kind: 'quad', points: vertices };
    }
    return null;
  }

  // Open stroke: a straight line or nothing.
  if (gap < 8 || length / gap > 1.15) return null;
  let deviation = 0;
  for (const p of points) deviation = Math.max(deviation, distanceToSegment(p, first, last));
  if (deviation / gap > 0.09) return null;
  let b = last;
  // Nearly level or upright lines become exactly so.
  const angle = Math.atan2(last.y - first.y, last.x - first.x);
  const quarter = Math.PI / 2;
  const nearest = Math.round(angle / quarter) * quarter;
  if (Math.abs(angle - nearest) < (2.5 * Math.PI) / 180) {
    b = { x: first.x + Math.cos(nearest) * gap, y: first.y + Math.sin(nearest) * gap };
  }
  return { kind: 'line', a: first, b };
}

/** The shape's outline as closely spaced points, ready to be drawn with a brush. */
export function shapePath(shape: Shape, step: number): Point[] {
  const out: Point[] = [];
  const edge = (a: Point, b: Point): void => {
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let i = 0; i < n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
  };
  if (shape.kind === 'line') {
    edge(shape.a, shape.b);
    out.push(shape.b);
    return out;
  }
  if ('cx' in shape) {
    const { cx, cy, rx, ry, rotation } = shape;
    const n = Math.max(24, Math.ceil((Math.PI * 2 * Math.max(rx, ry)) / step));
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      const u = Math.cos(t) * rx;
      const v = Math.sin(t) * ry;
      out.push({ x: cx + u * cos - v * sin, y: cy + u * sin + v * cos });
    }
    return out;
  }
  const v = shape.points;
  for (let i = 0; i < v.length; i++) edge(v[i]!, v[(i + 1) % v.length]!);
  out.push(v[0]!);
  return out;
}
