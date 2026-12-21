import type { JSX } from 'preact';
import { useRef } from 'preact/hooks';
import { useKeepTouch } from './keep-touch';
import {
  isConvex,
  quadCenter,
  scaleRotateQuad,
  translateQuad,
  type Quad,
} from '../../core/transform/homography';
import { docToScreen, screenToDoc, type Point, type ViewTransform } from '../../core/view/viewport';
import { t } from '../../i18n';

interface Props {
  view: ViewTransform;
  quad: Quad;
  mode: 'free' | 'distort';
  onChange: (quad: Quad) => void;
}

type Grab =
  | { kind: 'move' }
  | { kind: 'corner'; index: number }
  | { kind: 'edge'; index: number }
  | { kind: 'rotate' };

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Smallest side, in CSS pixels, of the frame the handles sit on. */
const MIN_FRAME = 116;

/** The quad grown about its centre until each side reaches `MIN_FRAME`; larger quads are returned as they are. */
function comfortable(q: Point[]): Point[] {
  const [a, b, , d] = q as [Point, Point, Point, Point];
  const w = Math.hypot(b.x - a.x, b.y - a.y);
  const h = Math.hypot(d.x - a.x, d.y - a.y);
  if (w >= MIN_FRAME && h >= MIN_FRAME) return q;
  const u = w > 1e-6 ? { x: (b.x - a.x) / w, y: (b.y - a.y) / w } : { x: 1, y: 0 };
  const v = h > 1e-6 ? { x: (d.x - a.x) / h, y: (d.y - a.y) / h } : { x: -u.y, y: u.x };
  const pu = Math.max(0, (MIN_FRAME - w) / 2);
  const pv = Math.max(0, (MIN_FRAME - h) / 2);
  const su = [-1, 1, 1, -1];
  const sv = [-1, -1, 1, 1];
  return q.map((p, i) => ({ x: p.x + u.x * pu * su[i]! + v.x * pv * sv[i]!, y: p.y + u.y * pu * su[i]! + v.y * pv * sv[i]! }));
}

/**
 * Handles for repositioning a lifted selection. Geometry is kept in
 * document space; the overlay only converts to and from screen space, so it
 * stays correct while the canvas is zoomed or rotated.
 *
 * Free mode: drag inside to move, a corner to scale about the centre, an
 * edge to stretch, the top handle to rotate. Distort mode: each corner
 * moves on its own.
 */
export function TransformOverlay({ view, quad, mode, onChange }: Props): JSX.Element {
  const dragRef = useRef<{ grab: Grab; start: Quad; origin: Point } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useKeepTouch(svgRef);

  const toDoc = (e: PointerEvent): Point => {
    const rect = svgRef.current!.getBoundingClientRect();
    return screenToDoc(view, e.clientX - rect.left, e.clientY - rect.top);
  };

  const begin = (grab: Grab) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    dragRef.current = { grab, start: quad, origin: toDoc(e) };
  };

  const move = (e: PointerEvent): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const p = toDoc(e);
    const { grab, start, origin } = drag;
    const centre = quadCenter(start);
    let next: Quad = start;
    if (grab.kind === 'move') {
      next = translateQuad(start, p.x - origin.x, p.y - origin.y);
    } else if (grab.kind === 'rotate') {
      const angle = Math.atan2(p.y - centre.y, p.x - centre.x) - Math.atan2(origin.y - centre.y, origin.x - centre.x);
      next = scaleRotateQuad(start, centre, 1, angle);
    } else if (grab.kind === 'corner' && mode === 'distort') {
      next = start.map((corner, i) => (i === grab.index ? p : corner)) as Quad;
      if (!isConvex(next)) return;
    } else if (grab.kind === 'corner') {
      const from = Math.hypot(origin.x - centre.x, origin.y - centre.y);
      const to = Math.hypot(p.x - centre.x, p.y - centre.y);
      if (from < 1e-3) return;
      next = scaleRotateQuad(start, centre, Math.max(0.02, to / from), 0);
    } else {
      // Stretch: slide one edge along the line joining it to the opposite edge.
      const a = grab.index;
      const b = (a + 1) % 4;
      const edgeMid = mid(start[a]!, start[b]!);
      const oppositeMid = mid(start[(a + 2) % 4]!, start[(a + 3) % 4]!);
      const ax = edgeMid.x - oppositeMid.x;
      const ay = edgeMid.y - oppositeMid.y;
      const length = Math.hypot(ax, ay);
      if (length < 1e-3) return;
      const amount = ((p.x - origin.x) * ax + (p.y - origin.y) * ay) / length;
      // Keep the edge from crossing its opposite.
      const clamped = Math.max(amount, -length + 2);
      const dx = (ax / length) * clamped;
      const dy = (ay / length) * clamped;
      next = start.map((corner, i) => (i === a || i === b ? { x: corner.x + dx, y: corner.y + dy } : corner)) as Quad;
    }
    onChange(next);
  };

  const end = (): void => {
    dragRef.current = null;
  };

  const exact = quad.map((p) => docToScreen(view, p.x, p.y));
  // A small element would vanish under its own handles, so in free mode they
  // sit on a frame grown to a comfortable size around it. Dragging works by
  // how far the pointer travels, so the handles need not touch the element.
  const screen = mode === 'free' ? comfortable(exact) : exact;
  const outline = screen.map((p) => `${p.x},${p.y}`).join(' ');
  const exactOutline = exact.map((p) => `${p.x},${p.y}`).join(' ');
  const topMid = mid(screen[0]!, screen[1]!);
  const bottomMid = mid(screen[2]!, screen[3]!);
  const upLength = Math.max(1, Math.hypot(topMid.x - bottomMid.x, topMid.y - bottomMid.y));
  const rotateAt = {
    x: topMid.x + ((topMid.x - bottomMid.x) / upLength) * 36,
    y: topMid.y + ((topMid.y - bottomMid.y) / upLength) * 36,
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  const handle = (p: Point, grab: Grab, label: string, key: string, extra = ''): JSX.Element => (
    <g key={key} role="button" aria-label={label} onPointerDown={begin(grab)} {...handlers}>
      <circle cx={p.x} cy={p.y} r={22} class="handle-hit" />
      <circle cx={p.x} cy={p.y} r={8} class={`handle ${extra}`} />
    </g>
  );

  return (
    <svg ref={svgRef} class="overlay" role="group">
      <polygon points={outline} class="shade" />
      <polygon points={outline} class="body" aria-label={t('transform.move')} onPointerDown={begin({ kind: 'move' })} {...handlers} />
      {screen !== exact && <polygon points={exactOutline} class="shade" />}
      {screen !== exact && <polygon points={exactOutline} class="guide" />}
      {mode === 'free' && (
        <>
          <line x1={topMid.x} y1={topMid.y} x2={rotateAt.x} y2={rotateAt.y} class="shade" />
          <line x1={topMid.x} y1={topMid.y} x2={rotateAt.x} y2={rotateAt.y} class="guide" />
          {screen.map((p, i) => handle(mid(p, screen[(i + 1) % 4]!), { kind: 'edge', index: i }, t('transform.edge'), `e${i}`))}
          {handle(rotateAt, { kind: 'rotate' }, t('transform.rotate'), 'r', 'rotate')}
        </>
      )}
      {screen.map((p, i) => handle(p, { kind: 'corner', index: i }, t('transform.corner'), `c${i}`))}
    </svg>
  );
}
