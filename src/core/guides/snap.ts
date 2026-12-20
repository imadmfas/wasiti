import type { Point } from '../view/viewport';

/** A drawing guide the stroke can follow, in document coordinates. */
export type Guide =
  | { kind: 'ruler'; a: Point; b: Point }
  /** Two families of parallel lines at right angles; `angle` in radians. */
  | { kind: 'grid'; angle: number; spacing: number }
  /** One or two vanishing points. */
  | { kind: 'perspective'; points: Point[] };

const unit = (x: number, y: number): Point | null => {
  const length = Math.hypot(x, y);
  return length < 1e-6 ? null : { x: x / length, y: y / length };
};

/** Directions a stroke starting at `start` may run along, as unit vectors. */
export function guideDirections(guide: Guide, start: Point): Point[] {
  if (guide.kind === 'ruler') {
    return [unit(guide.b.x - guide.a.x, guide.b.y - guide.a.y) ?? { x: 1, y: 0 }];
  }
  if (guide.kind === 'grid') {
    const c = Math.cos(guide.angle);
    const s = Math.sin(guide.angle);
    return [
      { x: c, y: s },
      { x: -s, y: c },
    ];
  }
  const out: Point[] = [];
  for (const vp of guide.points) {
    const d = unit(vp.x - start.x, vp.y - start.y);
    if (d) out.push(d);
  }
  // Uprights stay upright; with a single vanishing point, widths stay level too.
  out.push({ x: 0, y: 1 });
  if (guide.points.length < 2) out.push({ x: 1, y: 0 });
  return out;
}

/**
 * Returns a function that pulls stroke points onto the guide. When the guide
 * offers several directions, the stroke holds at its start until it has
 * travelled `lockDistance`, then keeps the direction it set out in.
 */
export function createSnapper(guide: Guide, start: Point, lockDistance: number): (p: Point) => Point {
  const directions = guideDirections(guide, start);
  let chosen: Point | null = directions.length === 1 ? directions[0]! : null;
  return (p) => {
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    if (!chosen) {
      if (Math.hypot(dx, dy) < lockDistance) return { x: start.x, y: start.y };
      let best = -1;
      for (const d of directions) {
        const along = Math.abs(dx * d.x + dy * d.y);
        if (along > best) {
          best = along;
          chosen = d;
        }
      }
    }
    const d = chosen!;
    const along = dx * d.x + dy * d.y;
    return { x: start.x + d.x * along, y: start.y + d.y * along };
  };
}

export type Segment = [Point, Point];

/** Clips a segment to the rectangle 0..width, 0..height (Liang-Barsky). */
export function clipSegment(a: Point, b: Point, width: number, height: number): Segment | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dx, a.x],
    [dx, width - a.x],
    [-dy, a.y],
    [dy, height - a.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    { x: a.x + dx * t0, y: a.y + dy * t0 },
    { x: a.x + dx * t1, y: a.y + dy * t1 },
  ];
}

/** Rays drawn from each vanishing point. */
const RAYS = 24;

/** Lines that show the guide on the paper, clipped to the document. */
export function guideSegments(guide: Guide, width: number, height: number): Segment[] {
  const reach = 4 * (width + height);
  const out: Segment[] = [];
  const add = (a: Point, b: Point): void => {
    const clipped = clipSegment(a, b, width, height);
    if (clipped) out.push(clipped);
  };
  if (guide.kind === 'ruler') {
    const d = guideDirections(guide, guide.a)[0]!;
    add({ x: guide.a.x - d.x * reach, y: guide.a.y - d.y * reach }, { x: guide.b.x + d.x * reach, y: guide.b.y + d.y * reach });
    return out;
  }
  if (guide.kind === 'grid') {
    const spacing = Math.max(4, guide.spacing);
    const cx = width / 2;
    const cy = height / 2;
    const half = Math.hypot(width, height) / 2;
    const count = Math.ceil(half / spacing);
    for (const d of guideDirections(guide, { x: cx, y: cy })) {
      const n = { x: -d.y, y: d.x };
      for (let k = -count; k <= count; k++) {
        const ox = cx + n.x * k * spacing;
        const oy = cy + n.y * k * spacing;
        add({ x: ox - d.x * reach, y: oy - d.y * reach }, { x: ox + d.x * reach, y: oy + d.y * reach });
      }
    }
    return out;
  }
  for (const vp of guide.points) {
    for (let i = 0; i < RAYS; i++) {
      const angle = (i / RAYS) * Math.PI * 2;
      add(vp, { x: vp.x + Math.cos(angle) * reach, y: vp.y + Math.sin(angle) * reach });
    }
  }
  // Horizon: through both points, or level through the only one.
  const first = guide.points[0];
  if (first) {
    const second = guide.points[1] ?? { x: first.x + 1, y: first.y };
    const d = unit(second.x - first.x, second.y - first.y) ?? { x: 1, y: 0 };
    add({ x: first.x - d.x * reach, y: first.y - d.y * reach }, { x: first.x + d.x * reach, y: first.y + d.y * reach });
  }
  return out;
}
