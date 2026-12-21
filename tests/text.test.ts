import { describe, expect, it } from 'vitest';
import { createDocument, locate, setLayerText, shiftTexts, type LayerNode } from '../src/core/document/model';
import { isParallelogram, movedText, refitQuad, textScale, type TextSource } from '../src/core/document/text';
import { rectQuad, scaleRotateQuad, translateQuad, type Quad } from '../src/core/transform/homography';

const text = (quad: Quad, w = 200, h = 80): TextSource => ({ content: 'سلام', size: 48, weight: 500, align: 'right', color: [0, 0, 0], w, h, quad });
const near = (a: Quad, b: Quad): void => a.forEach((p, i) => {
  expect(p.x).toBeCloseTo(b[i]!.x, 4);
  expect(p.y).toBeCloseTo(b[i]!.y, 4);
});

describe('text layers', () => {
  it('attach to a layer, come off again, and follow a canvas resize', () => {
    const doc = createDocument(800, 600, 'L');
    const id = doc.activeId;
    const withText = setLayerText(doc, id, text(rectQuad(100, 100, 200, 80)));
    expect((locate(withText, id)!.node as LayerNode).text?.content).toBe('سلام');
    expect((locate(doc, id)!.node as LayerNode).text).toBeUndefined();
    const shifted = (locate(shiftTexts(withText, 30, -20), id)!.node as LayerNode).text!;
    near(shifted.quad, rectQuad(130, 80, 200, 80));
    expect('text' in locate(setLayerText(withText, id, null), id)!.node).toBe(false);
  });

  it('the block follows its pixels through a move, a turn and a scaling', () => {
    // The paint covers only the middle of the block; the transform is given for the paint.
    const block = rectQuad(100, 100, 200, 80);
    const paint = { x: 120, y: 110, w: 160, h: 60 };
    const paintQuad = rectQuad(paint.x, paint.y, paint.w, paint.h);
    const moved = movedText(text(block), paint, translateQuad(paintQuad, 50, 25))!;
    near(moved.quad, translateQuad(block, 50, 25));

    const centre = { x: 200, y: 140 };
    const turned = movedText(text(block), paint, scaleRotateQuad(paintQuad, centre, 2, Math.PI / 2))!;
    near(turned.quad, scaleRotateQuad(block, centre, 2, Math.PI / 2));
    expect(textScale(turned)).toBeCloseTo(2, 4);
    expect(isParallelogram(turned.quad)).toBe(true);
  });

  it('a free distort ends editability', () => {
    const block = rectQuad(100, 100, 200, 80);
    const bent: Quad = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 340, y: 220 }, { x: 60, y: 180 }];
    expect(isParallelogram(bent)).toBe(false);
    expect(movedText(text(block), { x: 100, y: 100, w: 200, h: 80 }, bent)).toBeNull();
  });

  it('retyped text keeps its centre, turn and scale', () => {
    const centre = { x: 200, y: 140 };
    const placed = text(scaleRotateQuad(rectQuad(100, 100, 200, 80), centre, 1.5, 0.4));
    const quad = refitQuad(placed, 300, 80);
    const wider = { ...placed, w: 300, quad };
    expect(textScale(wider)).toBeCloseTo(1.5, 4);
    expect((quad[0].x + quad[2].x) / 2).toBeCloseTo(centre.x, 4);
    expect((quad[0].y + quad[2].y) / 2).toBeCloseTo(centre.y, 4);
    // Same direction along the top edge.
    const angle = (q: Quad): number => Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x);
    expect(angle(quad)).toBeCloseTo(angle(placed.quad), 6);
    near(refitQuad(placed, 200, 80), placed.quad);
  });
});
