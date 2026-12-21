import type { JSX } from 'preact';
import { useRef } from 'preact/hooks';
import { useKeepTouch } from './keep-touch';
import { activeGuide, symmetryCentre } from '../../app/assist';
import { clipSegment, guideSegments, type Segment } from '../../core/guides/snap';
import { symmetryAxes } from '../../core/guides/symmetry';
import { docToScreen, screenToDoc, type Point, type ViewTransform } from '../../core/view/viewport';
import { t, type MessageKey } from '../../i18n';
import { settings, updateSettings, type Settings } from '../../storage/settings';

interface Props {
  view: ViewTransform;
  docWidth: number;
  docHeight: number;
  /** Handles are offered only while the interface is showing. */
  handles: boolean;
}

type ListKey = 'rulerLine' | 'vanishing' | 'symmetryCenter';

/**
 * Shows the active guide and symmetry axes over the paper, with handles to
 * move the ruler ends, the vanishing points and the symmetry centre. All
 * geometry stays in document space, so it holds through zoom and rotation.
 */
/** How far below the symmetry centre its handle sits, in screen pixels. */
const CENTRE_HANDLE_OFFSET = 56;

export function GuidesOverlay({ view, docWidth, docHeight, handles }: Props): JSX.Element | null {
  const s = settings.value;
  const svgRef = useRef<SVGSVGElement>(null);
  useKeepTouch(svgRef);
  const dragRef = useRef<{ key: ListKey; index: number; dx: number; dy: number } | null>(null);
  const guide = activeGuide(s);
  if (!guide && s.symmetry === 'none') return null;

  const path = (segments: readonly Segment[]): string =>
    segments
      .map(([a, b]) => {
        const p = docToScreen(view, a.x, a.y);
        const q = docToScreen(view, b.x, b.y);
        return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
      })
      .join('');

  const centre = symmetryCentre(s);
  const reach = 2 * (docWidth + docHeight);
  const axes: Segment[] = [];
  for (const d of symmetryAxes(s.symmetry, s.symmetrySegments)) {
    const clipped = clipSegment(centre, { x: centre.x + d.x * reach, y: centre.y + d.y * reach }, docWidth, docHeight);
    if (clipped) axes.push(clipped);
  }

  // `dx`, `dy`: where the handle is drawn relative to the point it moves, in screen pixels.
  const begin = (key: ListKey, index: number, dx: number, dy: number) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    dragRef.current = { key, index, dx, dy };
  };
  const move = (e: PointerEvent): void => {
    const drag = dragRef.current;
    const svg = svgRef.current;
    if (!drag || !svg) return;
    const rect = svg.getBoundingClientRect();
    const p = screenToDoc(view, e.clientX - rect.left - drag.dx, e.clientY - rect.top - drag.dy);
    const list = [...settings.value[drag.key]];
    list[drag.index * 2] = Math.round(p.x);
    list[drag.index * 2 + 1] = Math.round(p.y);
    updateSettings({ [drag.key]: list } as Partial<Settings>);
  };
  const end = (): void => {
    dragRef.current = null;
  };

  const handle = (key: ListKey, index: number, label: MessageKey, extra = '', dx = 0, dy = 0): JSX.Element => {
    const list = s[key];
    const at: Point = docToScreen(view, list[index * 2]!, list[index * 2 + 1]!);
    const p: Point = { x: at.x + dx, y: at.y + dy };
    return (
      <g
        key={`${key}${index}`}
        role="button"
        aria-label={t(label)}
        onPointerDown={begin(key, index, dx, dy)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {(dx !== 0 || dy !== 0) && (
          <>
            <line x1={at.x} y1={at.y} x2={p.x} y2={p.y} class="guide-line symmetry" />
            <circle cx={at.x} cy={at.y} r={3} class="centre-mark" />
          </>
        )}
        <circle cx={p.x} cy={p.y} r={22} class="handle-hit" />
        <circle cx={p.x} cy={p.y} r={8} class={`handle ${extra}`} />
      </g>
    );
  };

  return (
    <svg ref={svgRef} class="overlay" role="group" aria-label={t('assist.title')}>
      {guide && <path d={path(guideSegments(guide, docWidth, docHeight))} class="guide-line" />}
      {axes.length > 0 && <path d={path(axes)} class="guide-line symmetry" />}
      {handles && guide?.kind === 'ruler' && [handle('rulerLine', 0, 'assist.handle.ruler'), handle('rulerLine', 1, 'assist.handle.ruler')]}
      {handles &&
        guide?.kind === 'perspective' &&
        guide.points.map((_, i) => handle('vanishing', i, 'assist.handle.vanishing'))}
      {/* Set apart from the centre itself: strokes of a symmetric drawing often begin right there. */}
      {handles && s.symmetry !== 'none' && handle('symmetryCenter', 0, 'assist.handle.centre', 'rotate', 0, CENTRE_HANDLE_OFFSET)}
    </svg>
  );
}
