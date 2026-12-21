import { describe, expect, it } from 'vitest';
import {
  applyPinch,
  docToScreen,
  fitView,
  MAX_SCALE,
  rotateAt,
  rotationDegrees,
  screenToDoc,
  zoomAt,
  type ViewTransform,
} from '../src/core/view/viewport';

const view: ViewTransform = { tx: 40, ty: -15, scale: 1.7, rotation: 0.6 };

describe('viewport', () => {
  it('round-trips between document and screen space', () => {
    const s = docToScreen(view, 123, 456);
    const d = screenToDoc(view, s.x, s.y);
    expect(d.x).toBeCloseTo(123);
    expect(d.y).toBeCloseTo(456);
  });

  it('keeps the document under both fingers during a pinch', () => {
    const a0 = { x: 100, y: 100 };
    const b0 = { x: 200, y: 120 };
    const a1 = { x: 80, y: 150 };
    const b1 = { x: 260, y: 90 };
    const docA = screenToDoc(view, a0.x, a0.y);
    const docB = screenToDoc(view, b0.x, b0.y);
    const next = applyPinch(view, a0, b0, a1, b1);
    const sa = docToScreen(next, docA.x, docA.y);
    const sb = docToScreen(next, docB.x, docB.y);
    expect(sa.x).toBeCloseTo(a1.x);
    expect(sa.y).toBeCloseTo(a1.y);
    expect(sb.x).toBeCloseTo(b1.x);
    expect(sb.y).toBeCloseTo(b1.y);
  });

  it('is a pure pan when the fingers move together', () => {
    const next = applyPinch(view, { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 10, y: 20 }, { x: 60, y: 20 });
    expect(next.scale).toBeCloseTo(view.scale);
    expect(next.rotation).toBeCloseTo(view.rotation);
    expect(next.tx).toBeCloseTo(view.tx + 10);
    expect(next.ty).toBeCloseTo(view.ty + 20);
  });

  it('zooms and rotates about the given screen point', () => {
    const anchor = { x: 300, y: 220 };
    const doc = screenToDoc(view, anchor.x, anchor.y);
    for (const next of [zoomAt(view, anchor, 2.5), rotateAt(view, anchor, 1.1)]) {
      const s = docToScreen(next, doc.x, doc.y);
      expect(s.x).toBeCloseTo(anchor.x);
      expect(s.y).toBeCloseTo(anchor.y);
    }
  });

  it('clamps the zoom level', () => {
    expect(zoomAt(view, { x: 0, y: 0 }, 1e6).scale).toBe(MAX_SCALE);
  });

  it('fits and centres the document', () => {
    const v = fitView(2048, 2048, 1000, 600, 20);
    expect(v.scale).toBeCloseTo(560 / 2048);
    const centre = docToScreen(v, 1024, 1024);
    expect(centre.x).toBeCloseTo(500);
    expect(centre.y).toBeCloseTo(300);
  });

  it('keeps the document clear of per-side insets', () => {
    const v = fitView(1000, 1000, 400, 800, { top: 60, right: 10, bottom: 70, left: 66 });
    const topLeft = docToScreen(v, 0, 0);
    const bottomRight = docToScreen(v, 1000, 1000);
    expect(topLeft.x).toBeGreaterThanOrEqual(66 - 1e-9);
    expect(bottomRight.x).toBeLessThanOrEqual(390 + 1e-9);
    expect(topLeft.y).toBeGreaterThanOrEqual(60 - 1e-9);
    expect(bottomRight.y).toBeLessThanOrEqual(730 + 1e-9);
  });

  it('reports rotation in normalised degrees', () => {
    expect(rotationDegrees({ ...view, rotation: Math.PI * 1.5 })).toBe(-90);
    expect(rotationDegrees({ ...view, rotation: -Math.PI * 2 })).toBe(0);
  });
});

describe('mirrored view', () => {
  it('maps there and back, and a second flip restores the view', async () => {
    const { flipView, docToScreen, screenToDoc } = await import('../src/core/view/viewport');
    const v = { tx: 120, ty: 40, scale: 0.5, rotation: 0.6 };
    const f = flipView(v, 800);
    expect(f.flipped).toBe(true);
    // Every point lands where a mirror at x = 400 would put it.
    for (const [x, y] of [[0, 0], [300, 50], [1000, 700]] as const) {
      const a = docToScreen(v, x, y);
      const b = docToScreen(f, x, y);
      expect(b.x).toBeCloseTo(800 - a.x, 6);
      expect(b.y).toBeCloseTo(a.y, 6);
      const back = screenToDoc(f, b.x, b.y);
      expect(back.x).toBeCloseTo(x, 6);
      expect(back.y).toBeCloseTo(y, 6);
    }
    const again = flipView(f, 800);
    expect(again.flipped).toBeUndefined();
    expect(again.tx).toBeCloseTo(v.tx, 9);
    expect(again.rotation).toBeCloseTo(v.rotation, 9);
  });

  it('pinch keeps the point under the fingers in a mirrored view', async () => {
    const { flipView, applyPinch, screenToDoc } = await import('../src/core/view/viewport');
    const f = flipView({ tx: 100, ty: 60, scale: 1, rotation: 0.3 }, 800);
    const a = { x: 300, y: 300 };
    const b = { x: 500, y: 300 };
    const under = screenToDoc(f, 400, 300);
    const next = applyPinch(f, a, b, { x: 250, y: 320 }, { x: 590, y: 380 });
    expect(next.flipped).toBe(true);
    const now = screenToDoc(next, 420, 350);
    expect(now.x).toBeCloseTo(under.x, 6);
    expect(now.y).toBeCloseTo(under.y, 6);
  });
});
