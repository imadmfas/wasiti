import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { clamp, monotoneCurve, type CurvePoint } from '../../core/math/curve';

interface Props {
  points: CurvePoint[];
  onChange: (points: CurvePoint[]) => void;
  /** Accessible name for control point number `index` (1-based). */
  pointLabel: (index: number) => string;
}

const SIZE = 200;
const PAD = 14;
const MIN_GAP = 0.06;

const toX = (v: number): number => PAD + v * (SIZE - PAD * 2);
const toY = (v: number): number => SIZE - PAD - v * (SIZE - PAD * 2);

/**
 * Draggable response curve. Input runs left to right and output bottom to
 * top regardless of interface direction, as on any graph. The end points
 * move only vertically; inner points stay between their neighbours.
 */
export function CurveEditor({ points, onChange, pointLabel }: Props): JSX.Element {
  const svgRef = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);

  const move = (index: number, x: number, y: number): void => {
    const next = points.map((p) => ({ ...p }));
    const last = next.length - 1;
    const point = next[index]!;
    point.y = clamp(y, 0, 1);
    if (index > 0 && index < last) {
      point.x = clamp(x, next[index - 1]!.x + MIN_GAP, next[index + 1]!.x - MIN_GAP);
    }
    onChange(next);
  };

  const fromPointer = (e: PointerEvent): { x: number; y: number } => {
    const rect = svgRef.current!.getBoundingClientRect();
    const scale = SIZE / rect.width;
    return {
      x: ((e.clientX - rect.left) * scale - PAD) / (SIZE - PAD * 2),
      y: (SIZE - PAD - (e.clientY - rect.top) * scale) / (SIZE - PAD * 2),
    };
  };

  const onPointerDown = (index: number) => (e: PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setActive(index);
  };
  const onPointerMove = (index: number) => (e: PointerEvent) => {
    if (active !== index) return;
    const p = fromPointer(e);
    move(index, p.x, p.y);
  };
  const onKeyDown = (index: number) => (e: KeyboardEvent) => {
    const p = points[index]!;
    const step = 0.02;
    if (e.key === 'ArrowUp') move(index, p.x, p.y + step);
    else if (e.key === 'ArrowDown') move(index, p.x, p.y - step);
    else if (e.key === 'ArrowRight') move(index, p.x + step, p.y);
    else if (e.key === 'ArrowLeft') move(index, p.x - step, p.y);
    else return;
    e.preventDefault();
  };

  const path = monotoneCurve(points, 41)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.x).toFixed(1)} ${toY(clamp(p.y, 0, 1)).toFixed(1)}`)
    .join(' ');

  return (
    <svg ref={svgRef} class="curve-editor" viewBox={`0 0 ${SIZE} ${SIZE}`} role="group">
      <rect x={PAD} y={PAD} width={SIZE - PAD * 2} height={SIZE - PAD * 2} class="curve-frame" />
      <path d={`M${toX(0)} ${toY(0)} L${toX(1)} ${toY(1)}`} class="curve-guide" />
      <path d={path} class="curve-line" />
      {points.map((p, i) => (
        <g
          key={i}
          role="slider"
          tabIndex={0}
          aria-label={pointLabel(i + 1)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(p.y * 100)}
          onPointerDown={onPointerDown(i)}
          onPointerMove={onPointerMove(i)}
          onPointerUp={() => setActive(null)}
          onPointerCancel={() => setActive(null)}
          onKeyDown={onKeyDown(i)}
        >
          {/* Generous invisible hit area around a small visible handle. */}
          <circle cx={toX(p.x)} cy={toY(p.y)} r={22} fill="transparent" />
          <circle cx={toX(p.x)} cy={toY(p.y)} r={active === i ? 9 : 7} class="curve-handle" />
        </g>
      ))}
    </svg>
  );
}
