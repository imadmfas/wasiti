import { clamp } from '../math/curve';

/**
 * Maps document pixels to CSS pixels on screen:
 * screen = translate + rotate(rotation) * scale * mirror * doc
 * where `mirror` negates x when the view is flipped.
 */
export interface ViewTransform {
  tx: number;
  ty: number;
  scale: number;
  /** Radians, clockwise on screen (Y points down). */
  rotation: number;
  /** The picture is shown mirrored left to right. The document itself is untouched. */
  flipped?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 64;

export function docToScreen(v: ViewTransform, x: number, y: number): Point {
  const c = Math.cos(v.rotation);
  const s = Math.sin(v.rotation);
  if (v.flipped) x = -x;
  return { x: v.tx + (c * x - s * y) * v.scale, y: v.ty + (s * x + c * y) * v.scale };
}

export function screenToDoc(v: ViewTransform, x: number, y: number): Point {
  const c = Math.cos(v.rotation);
  const s = Math.sin(v.rotation);
  const dx = (x - v.tx) / v.scale;
  const dy = (y - v.ty) / v.scale;
  const along = c * dx + s * dy;
  return { x: v.flipped ? -along : along, y: -s * dx + c * dy };
}

/** Returns a view with the given scale/rotation that keeps `doc` under `screen`. */
function anchored(scale: number, rotation: number, doc: Point, screen: Point, flipped: boolean | undefined): ViewTransform {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const x = flipped ? -doc.x : doc.x;
  return {
    scale,
    rotation,
    tx: screen.x - (c * x - s * doc.y) * scale,
    ty: screen.y - (s * x + c * doc.y) * scale,
    ...(flipped ? { flipped: true } : {}),
  };
}

/**
 * Two-finger pan, zoom and rotate in one step: the document points that were
 * under the fingers' midpoint stay under it while the fingers' distance and
 * angle changes are applied.
 */
export function applyPinch(v: ViewTransform, prevA: Point, prevB: Point, curA: Point, curB: Point): ViewTransform {
  const prevMid = { x: (prevA.x + prevB.x) / 2, y: (prevA.y + prevB.y) / 2 };
  const curMid = { x: (curA.x + curB.x) / 2, y: (curA.y + curB.y) / 2 };
  const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const curDist = Math.hypot(curB.x - curA.x, curB.y - curA.y);
  const factor = prevDist > 1e-3 ? curDist / prevDist : 1;
  const prevAngle = Math.atan2(prevB.y - prevA.y, prevB.x - prevA.x);
  const curAngle = Math.atan2(curB.y - curA.y, curB.x - curA.x);
  let dAngle = curAngle - prevAngle;
  if (dAngle > Math.PI) dAngle -= Math.PI * 2;
  if (dAngle < -Math.PI) dAngle += Math.PI * 2;
  const doc = screenToDoc(v, prevMid.x, prevMid.y);
  return anchored(clamp(v.scale * factor, MIN_SCALE, MAX_SCALE), v.rotation + dAngle, doc, curMid, v.flipped);
}

export function panBy(v: ViewTransform, dx: number, dy: number): ViewTransform {
  return { ...v, tx: v.tx + dx, ty: v.ty + dy };
}

export function zoomAt(v: ViewTransform, screen: Point, factor: number): ViewTransform {
  const doc = screenToDoc(v, screen.x, screen.y);
  return anchored(clamp(v.scale * factor, MIN_SCALE, MAX_SCALE), v.rotation, doc, screen, v.flipped);
}

export function rotateAt(v: ViewTransform, screen: Point, dAngle: number): ViewTransform {
  const doc = screenToDoc(v, screen.x, screen.y);
  return anchored(v.scale, v.rotation + dAngle, doc, screen, v.flipped);
}

/**
 * The same view seen in a mirror standing at the middle of a viewport
 * `viewWidth` CSS pixels wide: what was on the left is now on the right.
 */
export function flipView(v: ViewTransform, viewWidth: number): ViewTransform {
  const next: ViewTransform = { scale: v.scale, rotation: -v.rotation, tx: viewWidth - v.tx, ty: v.ty };
  if (!v.flipped) next.flipped = true;
  return next;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Centres the whole document, unrotated, in the part of the viewport left
 * free by `margin`: one number for all sides, or per-side insets (used to
 * keep the paper clear of the toolbars).
 */
export function fitView(
  docW: number,
  docH: number,
  viewW: number,
  viewH: number,
  margin: number | Insets = 24,
): ViewTransform {
  const m = typeof margin === 'number' ? { top: margin, right: margin, bottom: margin, left: margin } : margin;
  const availW = Math.max(1, viewW - m.left - m.right);
  const availH = Math.max(1, viewH - m.top - m.bottom);
  const scale = clamp(Math.min(availW / docW, availH / docH), MIN_SCALE, MAX_SCALE);
  return {
    scale,
    rotation: 0,
    tx: m.left + (availW - docW * scale) / 2,
    ty: m.top + (availH - docH * scale) / 2,
  };
}

/** Rotation in whole degrees, normalised to (-180, 180]. */
export function rotationDegrees(v: ViewTransform): number {
  let d = Math.round((v.rotation * 180) / Math.PI) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d === 0 ? 0 : d; // avoid -0
}
