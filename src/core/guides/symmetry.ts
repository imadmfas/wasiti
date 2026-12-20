import type { Stamp } from '../brush/types';
import type { Point } from '../view/viewport';

/** x' = a x + c y + e, y' = b x + d y + f */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export type SymmetryMode = 'none' | 'vertical' | 'horizontal' | 'quad' | 'radial';

const rotation = (angle: number, centre: Point): Affine => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    e: centre.x - cos * centre.x + sin * centre.y,
    f: centre.y - sin * centre.x - cos * centre.y,
  };
};

const mirrorX = (centre: Point): Affine => ({ a: -1, b: 0, c: 0, d: 1, e: 2 * centre.x, f: 0 });
const mirrorY = (centre: Point): Affine => ({ a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * centre.y });

/** `first` then `second`. */
export function compose(first: Affine, second: Affine): Affine {
  return {
    a: second.a * first.a + second.c * first.b,
    b: second.b * first.a + second.d * first.b,
    c: second.a * first.c + second.c * first.d,
    d: second.b * first.c + second.d * first.d,
    e: second.a * first.e + second.c * first.f + second.e,
    f: second.b * first.e + second.d * first.f + second.f,
  };
}

export function applyAffine(t: Affine, p: Point): Point {
  return { x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f };
}

/**
 * The extra copies a stroke gets under a symmetry mode (the stroke itself is
 * not included). `vertical` mirrors across a vertical axis, `horizontal`
 * across a horizontal one, `quad` across both. `radial` repeats the stroke
 * around the centre in `segments` sectors, optionally mirrored within each.
 */
export function symmetryTransforms(mode: SymmetryMode, centre: Point, segments: number, mirror: boolean): Affine[] {
  if (mode === 'vertical') return [mirrorX(centre)];
  if (mode === 'horizontal') return [mirrorY(centre)];
  if (mode === 'quad') return [mirrorX(centre), mirrorY(centre), rotation(Math.PI, centre)];
  if (mode !== 'radial') return [];
  const n = Math.max(2, Math.min(24, Math.round(segments)));
  const out: Affine[] = [];
  for (let k = 1; k < n; k++) out.push(rotation((k / n) * Math.PI * 2, centre));
  if (mirror) {
    const flip = mirrorX(centre);
    for (let k = 0; k < n; k++) out.push(compose(flip, rotation((k / n) * Math.PI * 2, centre)));
  }
  return out;
}

/** A dab moved by the transform, with its own rotation following along. */
export function transformStamp(stamp: Stamp, t: Affine): Stamp {
  const cos = Math.cos(stamp.angle);
  const sin = Math.sin(stamp.angle);
  return {
    ...stamp,
    x: t.a * stamp.x + t.c * stamp.y + t.e,
    y: t.b * stamp.x + t.d * stamp.y + t.f,
    angle: Math.atan2(t.b * cos + t.d * sin, t.a * cos + t.c * sin),
  };
}

/** Axis lines that show the symmetry on the paper, as rays from the centre (unit directions). */
export function symmetryAxes(mode: SymmetryMode, segments: number): Point[] {
  if (mode === 'vertical') return [{ x: 0, y: 1 }, { x: 0, y: -1 }];
  if (mode === 'horizontal') return [{ x: 1, y: 0 }, { x: -1, y: 0 }];
  if (mode === 'quad') return [{ x: 0, y: 1 }, { x: 0, y: -1 }, { x: 1, y: 0 }, { x: -1, y: 0 }];
  if (mode !== 'radial') return [];
  const n = Math.max(2, Math.min(24, Math.round(segments)));
  const out: Point[] = [];
  for (let k = 0; k < n; k++) {
    const angle = -Math.PI / 2 + (k / n) * Math.PI * 2;
    out.push({ x: Math.cos(angle), y: Math.sin(angle) });
  }
  return out;
}
