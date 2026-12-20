import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { clamp } from '../../core/math/curve';
import { Icon, type IconName } from './icon';

interface Props {
  label: string;
  icon: IconName;
  /** Current value in real units. */
  value: number;
  min: number;
  max: number;
  /** Maps slider position 0..1 to a value and back; linear when omitted. */
  toValue?: (position: number) => number;
  toPosition?: (value: number) => number;
  /** Keyboard step in slider position (0..1). */
  step?: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}

/** Vertical slider with a full-width touch target; up is always "more". */
export function VSlider(props: Props): JSX.Element {
  const { min, max, value } = props;
  const toValue = props.toValue ?? ((p: number) => min + (max - min) * p);
  const toPosition = props.toPosition ?? ((v: number) => (v - min) / (max - min));
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const position = clamp(toPosition(value), 0, 1);
  const inset = 10;

  const setFromPointer = (e: PointerEvent): void => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.height - inset * 2);
    const p = clamp(1 - (e.clientY - rect.top - inset) / usable, 0, 1);
    props.onChange(clamp(toValue(p), min, max));
  };

  const onPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    ref.current?.setPointerCapture(e.pointerId);
    setDragging(true);
    setFromPointer(e);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (dragging) setFromPointer(e);
  };
  const onPointerEnd = (): void => setDragging(false);

  const onKeyDown = (e: KeyboardEvent): void => {
    const step = props.step ?? 0.02;
    let p = position;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') p += step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') p -= step;
    else if (e.key === 'Home') p = 0;
    else if (e.key === 'End') p = 1;
    else return;
    e.preventDefault();
    props.onChange(clamp(toValue(clamp(p, 0, 1)), min, max));
  };

  const offset = `calc(${inset}px + (100% - ${inset * 2}px) * ${position})`;
  return (
    <div>
      <div class="vslider-icon">
        <Icon name={props.icon} />
      </div>
      <div
        ref={ref}
        class="vslider"
        role="slider"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={props.label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(value * 100) / 100}
        aria-valuetext={props.format(value)}
        title={props.label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
      >
        <div class="vslider-track">
          <div class="vslider-fill" style={{ height: `${position * 100}%` }} />
        </div>
        <div class="vslider-thumb" style={{ bottom: offset }} />
        {dragging && (
          <div class="vslider-bubble" style={{ bottom: offset }}>
            {props.format(value)}
          </div>
        )}
      </div>
    </div>
  );
}
