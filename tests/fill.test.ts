import { describe, expect, it } from 'vitest';
import { dilate, floodFill, maskBounds } from '../src/core/fill/flood';
import { combine, ellipseMask, feather, invert, polygonMask, rectMask } from '../src/core/selection/mask';
import {
  apply3,
  flipQuad,
  invert3,
  isConvex,
  quadBounds,
  quadCenter,
  rectQuad,
  scaleRotateQuad,
  squareToQuad,
  translateQuad,
  type Quad,
} from '../src/core/transform/homography';

/** Builds an RGBA image from rows of characters: '.' empty, '#' black line, 'r' red. */
function picture(rows: string[]): { pixels: Uint8Array; w: number; h: number } {
  const h = rows.length;
  const w = rows[0]!.length;
  const pixels = new Uint8Array(w * h * 4);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const rgba = ch === '#' ? [0, 0, 0, 255] : ch === 'r' ? [255, 0, 0, 255] : [0, 0, 0, 0];
      pixels.set(rgba, (y * w + x) * 4);
    }),
  );
  return { pixels, w, h };
}
const show = (mask: Uint8Array, w: number): string[] => {
  const rows: string[] = [];
  for (let y = 0; y * w < mask.length; y++) {
    rows.push([...mask.subarray(y * w, y * w + w)].map((v) => (v ? 'x' : '.')).join(''));
  }
  return rows;
};
const count = (mask: Uint8Array): number => mask.reduce((n, v) => n + (v ? 1 : 0), 0);

describe('flood fill', () => {
  const box = picture(['........', '.######.', '.#....#.', '.#....#.', '.######.', '........']);

  it('fills an enclosed area and stops at its outline', () => {
    const mask = floodFill(box.pixels, box.w, box.h, 3, 2, { tolerance: 0, gap: 0 })!;
    expect(show(mask, box.w)).toEqual(['........', '........', '..xxxx..', '..xxxx..', '........', '........']);
  });

  it('fills the outside without entering the box', () => {
    const mask = floodFill(box.pixels, box.w, box.h, 0, 0, { tolerance: 0, gap: 0 })!;
    expect(count(mask)).toBe(box.w * box.h - 16 - 8);
    expect(mask[2 * box.w + 3]).toBe(0);
  });

  it('fills the line itself when started on it', () => {
    const mask = floodFill(box.pixels, box.w, box.h, 1, 1, { tolerance: 0, gap: 0 })!;
    expect(count(mask)).toBe(16);
  });

  it('returns null outside the image', () => {
    expect(floodFill(box.pixels, box.w, box.h, -1, 2, { tolerance: 0, gap: 0 })).toBeNull();
    expect(floodFill(box.pixels, box.w, box.h, 3, 99, { tolerance: 0, gap: 0 })).toBeNull();
  });

  it('respects tolerance', () => {
    const pixels = new Uint8Array([100, 0, 0, 255, 110, 0, 0, 255, 180, 0, 0, 255, 100, 0, 0, 255]);
    expect(show(floodFill(pixels, 4, 1, 0, 0, { tolerance: 0, gap: 0 })!, 4)).toEqual(['x...']);
    expect(show(floodFill(pixels, 4, 1, 0, 0, { tolerance: 0.05, gap: 0 })!, 4)).toEqual(['xx..']);
    expect(show(floodFill(pixels, 4, 1, 0, 0, { tolerance: 0.5, gap: 0 })!, 4)).toEqual(['xxxx']);
  });

  it('leaks through a gap without gap closing and holds with it', () => {
    const rows = [
      '....................',
      '.########.#########.',
      '.#................#.',
      '.#................#.',
      '.#................#.',
      '.#................#.',
      '.#................#.',
      '.##################.',
      '....................',
    ];
    const open = picture(rows);
    const leaked = floodFill(open.pixels, open.w, open.h, 9, 4, { tolerance: 0, gap: 0 })!;
    expect(leaked[0]).toBe(255);
    const closed = floodFill(open.pixels, open.w, open.h, 9, 4, { tolerance: 0, gap: 3 })!;
    expect(closed[0]).toBe(0);
    // The interior is still filled right up to the outline.
    expect(closed[2 * open.w + 2]).toBe(255);
    expect(closed[6 * open.w + 17]).toBe(255);
    expect(count(closed)).toBeGreaterThanOrEqual(16 * 5);
    // Nothing lands on the line pixels.
    for (let i = 0; i < closed.length; i++) if (open.pixels[i * 4 + 3]) expect(closed[i]).toBe(0);
  });

  it('dilates by the given radius and reports bounds', () => {
    const mask = new Uint8Array(49);
    mask[3 * 7 + 3] = 255;
    dilate(mask, 7, 7, 2);
    expect(count(mask)).toBe(25);
    expect(maskBounds(mask, 7, 7)).toEqual({ x: 1, y: 1, w: 5, h: 5 });
    expect(maskBounds(new Uint8Array(9), 3, 3)).toBeNull();
  });
});

describe('selection masks', () => {
  it('rasterises rectangles regardless of drag direction and clamps to the image', () => {
    expect(count(rectMask(10, 10, 2, 3, 6, 5))).toBe(8);
    expect(rectMask(10, 10, 6, 5, 2, 3)).toEqual(rectMask(10, 10, 2, 3, 6, 5));
    expect(count(rectMask(10, 10, -5, -5, 3, 3))).toBe(9);
  });

  it('rasterises an ellipse with about the right area and soft edge', () => {
    const mask = ellipseMask(100, 100, 10, 20, 90, 80);
    const area = mask.reduce((n, v) => n + v / 255, 0);
    expect(area).toBeGreaterThan(Math.PI * 40 * 30 * 0.97);
    expect(area).toBeLessThan(Math.PI * 40 * 30 * 1.03);
    expect(mask[50 * 100 + 50]).toBe(255);
    expect(mask[21 * 100 + 11]).toBe(0);
    expect(mask.some((v) => v > 0 && v < 255)).toBe(true);
  });

  it('fills a polygon by the even-odd rule', () => {
    const triangle = polygonMask(20, 20, [
      { x: 2, y: 2 },
      { x: 18, y: 2 },
      { x: 2, y: 18 },
    ]);
    expect(triangle[3 * 20 + 3]).toBe(255);
    expect(triangle[17 * 20 + 17]).toBe(0);
    expect(count(triangle)).toBeGreaterThan(110);
    expect(count(triangle)).toBeLessThan(146);
    expect(count(polygonMask(20, 20, [{ x: 1, y: 1 }, { x: 5, y: 5 }]))).toBe(0);
  });

  it('combines by replace, add and subtract', () => {
    const a = rectMask(6, 1, 0, 0, 4, 1);
    const b = rectMask(6, 1, 2, 0, 6, 1);
    expect(show(combine(a, b, 'replace')!, 6)).toEqual(['..xxxx']);
    expect(show(combine(a, b, 'add')!, 6)).toEqual(['xxxxxx']);
    expect(show(combine(a, b, 'subtract')!, 6)).toEqual(['xx....']);
    expect(show(combine(null, b, 'add')!, 6)).toEqual(['..xxxx']);
    expect(combine(null, b, 'subtract')).toBeNull();
    expect(combine(a, a, 'subtract')).toBeNull();
  });

  it('inverts, treating no selection as nothing selected', () => {
    const a = rectMask(4, 1, 0, 0, 1, 1);
    expect(show(invert(a, 4)!, 4)).toEqual(['.xxx']);
    expect(show(invert(null, 4)!, 4)).toEqual(['xxxx']);
    expect(invert(new Uint8Array(4).fill(255), 4)).toBeNull();
  });

  it('feathers the edge while keeping the total selected amount', () => {
    const hard = rectMask(60, 60, 20, 20, 40, 40);
    const soft = feather(hard, 60, 60, 8);
    const sum = (m: Uint8Array): number => m.reduce((n, v) => n + v, 0);
    expect(soft[30 * 60 + 30]).toBeGreaterThan(200);
    expect(soft[30 * 60 + 18]).toBeGreaterThan(0);
    expect(soft[30 * 60 + 18]).toBeLessThan(255);
    expect(soft[5 * 60 + 5]).toBe(0);
    expect(Math.abs(sum(soft) - sum(hard)) / sum(hard)).toBeLessThan(0.03);
    expect(feather(hard, 60, 60, 0)).toEqual(hard);
    expect(feather(hard, 60, 60, 0)).not.toBe(hard);
  });
});

describe('quad transforms', () => {
  const near = (p: { x: number; y: number }, x: number, y: number): void => {
    expect(p.x).toBeCloseTo(x, 6);
    expect(p.y).toBeCloseTo(y, 6);
  };

  it('maps the unit square onto the quad corners, also under perspective', () => {
    const quads: Quad[] = [
      rectQuad(10, 20, 30, 40),
      [{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 80, y: 90 }, { x: -10, y: 60 }],
    ];
    for (const q of quads) {
      const m = squareToQuad(q);
      near(apply3(m, 0, 0), q[0].x, q[0].y);
      near(apply3(m, 1, 0), q[1].x, q[1].y);
      near(apply3(m, 1, 1), q[2].x, q[2].y);
      near(apply3(m, 0, 1), q[3].x, q[3].y);
    }
  });

  it('inverts back to the unit square', () => {
    const q: Quad = [{ x: 5, y: 5 }, { x: 120, y: 30 }, { x: 90, y: 140 }, { x: -20, y: 80 }];
    const inverse = invert3(squareToQuad(q))!;
    near(apply3(inverse, q[2].x, q[2].y), 1, 1);
    const centre = apply3(squareToQuad(q), 0.5, 0.5);
    near(apply3(inverse, centre.x, centre.y), 0.5, 0.5);
    expect(invert3([1, 2, 3, 2, 4, 6, 0, 0, 1])).toBeNull();
  });

  it('is affine for a parallelogram', () => {
    const m = squareToQuad([{ x: 0, y: 0 }, { x: 10, y: 2 }, { x: 13, y: 9 }, { x: 3, y: 7 }]);
    expect(m[6]).toBeCloseTo(0, 9);
    expect(m[7]).toBeCloseTo(0, 9);
  });

  it('moves, scales and rotates about a point', () => {
    const q = rectQuad(0, 0, 10, 10);
    near(translateQuad(q, 5, -3)[2], 15, 7);
    const centre = quadCenter(q);
    near(centre, 5, 5);
    const doubled = scaleRotateQuad(q, centre, 2, 0);
    near(doubled[0], -5, -5);
    near(doubled[2], 15, 15);
    const turned = scaleRotateQuad(q, centre, 1, Math.PI / 2);
    near(turned[0], 10, 0);
    near(quadCenter(turned), 5, 5);
  });

  it('flips by swapping corners, keeping the outline', () => {
    const q = rectQuad(0, 0, 10, 20);
    expect(flipQuad(q, 'horizontal')).toEqual([q[1], q[0], q[3], q[2]]);
    expect(flipQuad(flipQuad(q, 'vertical'), 'vertical')).toEqual(q);
    expect(quadBounds(flipQuad(q, 'horizontal'))).toEqual(quadBounds(q));
  });

  it('detects concave and degenerate quads', () => {
    expect(isConvex(rectQuad(0, 0, 10, 10))).toBe(true);
    expect(isConvex(flipQuad(rectQuad(0, 0, 10, 10), 'horizontal'))).toBe(true);
    expect(isConvex([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 10 }])).toBe(false);
    expect(isConvex([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 10 }])).toBe(false);
  });
});

describe('gradient and coverage pixels', () => {
  it('lays a solid colour through a coverage mask, premultiplied', async () => {
    const { coverageToPixels } = await import('../src/core/fill/gradient');
    const out = coverageToPixels(new Uint8Array([255, 128, 0]), [1, 0.5, 0]);
    expect([...out]).toEqual([255, 128, 0, 255, 128, 64, 0, 128, 0, 0, 0, 0]);
  });

  it('runs a linear gradient from the start colour to transparent', async () => {
    const { gradientPixels } = await import('../src/core/fill/gradient');
    const out = gradientPixels(11, 1, { x: 0.5, y: 0 }, { x: 10.5, y: 0 }, 'linear', [1, 0, 0], null);
    expect([...out.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    expect(out[5 * 4 + 3]).toBe(128);
    expect(out[5 * 4]).toBe(128);
    expect([...out.subarray(40, 44)]).toEqual([0, 0, 0, 0]);
  });

  it('blends two colours and holds the end colours beyond the line', async () => {
    const { gradientPixels } = await import('../src/core/fill/gradient');
    const out = gradientPixels(9, 1, { x: 2.5, y: 0 }, { x: 6.5, y: 0 }, 'linear', [1, 0, 0], [0, 0, 1]);
    expect([...out.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...out.subarray(4 * 4, 4 * 4 + 4)]).toEqual([128, 0, 128, 255]);
    expect([...out.subarray(8 * 4, 8 * 4 + 4)]).toEqual([0, 0, 255, 255]);
  });

  it('makes a radial gradient depend on distance only', async () => {
    const { gradientPixels } = await import('../src/core/fill/gradient');
    const out = gradientPixels(9, 9, { x: 4.5, y: 4.5 }, { x: 8.5, y: 4.5 }, 'radial', [0, 1, 0], null);
    const alpha = (x: number, y: number): number => out[(y * 9 + x) * 4 + 3]!;
    expect(alpha(4, 4)).toBe(255);
    expect(alpha(6, 4)).toBe(alpha(4, 6));
    expect(alpha(2, 4)).toBe(alpha(6, 4));
    expect(alpha(8, 4)).toBe(0);
    expect(alpha(6, 4)).toBeLessThan(255);
  });
});

describe('fill inside a selection', () => {
  it('stops at the selection edge and ignores selected areas it cannot reach', async () => {
    const { floodFill } = await import('../src/core/fill/flood');
    const w = 9;
    const pixels = new Uint8Array(w * 4); // one empty row
    const within = new Uint8Array([255, 255, 255, 0, 0, 0, 255, 255, 255]);
    const mask = floodFill(pixels, w, 1, 1, 0, { tolerance: 0, gap: 0, within });
    expect([...mask!]).toEqual([255, 255, 255, 0, 0, 0, 0, 0, 0]);
  });

  it('does nothing when the tap lands outside the selection', async () => {
    const { floodFill } = await import('../src/core/fill/flood');
    const within = new Uint8Array([255, 0, 0]);
    expect(floodFill(new Uint8Array(12), 3, 1, 2, 0, { tolerance: 0, gap: 0, within })).toBeNull();
  });
});
