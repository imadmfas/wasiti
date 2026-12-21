import { apply3, invert3, squareToQuad, rectQuad, type Quad } from '../transform/homography';
import type { Point } from '../view/viewport';

/**
 * What a text layer was set from. While a layer carries this, its text can
 * be typed again: the layer is redrawn from here, in the same place.
 */
export interface TextSource {
  content: string;
  /** Text height in document pixels, before any scaling of the block. */
  size: number;
  weight: number;
  align: 'right' | 'center' | 'left';
  /** Colour, each channel 0..1. */
  color: [number, number, number];
  /** Size of the text block as set at `size`, document pixels. */
  w: number;
  h: number;
  /** Where the block's corners sit on the paper: top-left, top-right, bottom-right, bottom-left. */
  quad: Quad;
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const len = (p: Point): number => Math.hypot(p.x, p.y);

/** True when opposite sides are equal and parallel, so a plain 2D transform reproduces the shape. */
export function isParallelogram(q: Quad, tolerance = 0.75): boolean {
  const [a, b, c, d] = q;
  return Math.abs(a.x + c.x - b.x - d.x) <= tolerance && Math.abs(a.y + c.y - b.y - d.y) <= tolerance;
}

/**
 * The text block after the layer's pixels in `source` were moved onto
 * `quad`. Returns null when the move bent the block (a free distort), after
 * which the text can no longer be set straight and stops being editable.
 */
export function movedText(text: TextSource, source: { x: number; y: number; w: number; h: number }, quad: Quad): TextSource | null {
  const to = squareToQuad(quad);
  const from = invert3(squareToQuad(rectQuad(source.x, source.y, source.w, source.h)));
  if (!from) return null;
  const moved = text.quad.map((p) => {
    const unit = apply3(from, p.x, p.y);
    return apply3(to, unit.x, unit.y);
  }) as Quad;
  if (moved.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)) || !isParallelogram(moved)) return null;
  const [a, b, , d] = moved;
  if (len(sub(b, a)) < 0.5 || len(sub(d, a)) < 0.5) return null;
  return { ...text, quad: moved };
}

/**
 * Where a block of a new size goes when the text is retyped: same centre,
 * same turn, same scaling (and mirroring) as the block it replaces.
 */
export function refitQuad(text: TextSource, w: number, h: number): Quad {
  const [a, b, c, d] = text.quad;
  const kx = w / Math.max(1, text.w);
  const ky = h / Math.max(1, text.h);
  const u = { x: ((b.x - a.x) * kx) / 2, y: ((b.y - a.y) * kx) / 2 };
  const v = { x: ((d.x - a.x) * ky) / 2, y: ((d.y - a.y) * ky) / 2 };
  const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
  return [
    { x: m.x - u.x - v.x, y: m.y - u.y - v.y },
    { x: m.x + u.x - v.x, y: m.y + u.y - v.y },
    { x: m.x + u.x + v.x, y: m.y + u.y + v.y },
    { x: m.x - u.x + v.x, y: m.y - u.y + v.y },
  ];
}

/** How much larger than `size` the text appears on the paper (the greater of its two directions). */
export function textScale(text: TextSource): number {
  const [a, b, , d] = text.quad;
  return Math.max(len(sub(b, a)) / Math.max(1, text.w), len(sub(d, a)) / Math.max(1, text.h));
}

/** The same text after everything on the paper moved by (dx, dy), as when the canvas is resized. */
export function shiftedText(text: TextSource, dx: number, dy: number): TextSource {
  return { ...text, quad: text.quad.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad };
}
