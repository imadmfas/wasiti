import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Painter } from '../../app/painter';
import { NO_ADJUSTMENT, isNeutral, type Adjustment } from '../../core/filters/adjust';
import { t, type MessageKey } from '../../i18n';

interface Props {
  painter: Painter;
  onClose: () => void;
}

interface Values extends Adjustment {
  blur: number;
}

const NEUTRAL: Values = { ...NO_ADJUSTMENT, blur: 0 };

/** A preview slower than this (ms) is only redone when the slider is let go. */
const LIVE_BUDGET = 60;

const SLIDERS: { key: keyof Values; label: MessageKey; min: number; max: number; unit: MessageKey }[] = [
  { key: 'brightness', label: 'adjust.brightness', min: -100, max: 100, unit: 'adjust.value' },
  { key: 'contrast', label: 'adjust.contrast', min: -100, max: 100, unit: 'adjust.value' },
  { key: 'saturation', label: 'adjust.saturation', min: -100, max: 100, unit: 'adjust.value' },
  { key: 'hue', label: 'adjust.hue', min: -180, max: 180, unit: 'adjust.degrees' },
  { key: 'blur', label: 'adjust.blur', min: 0, max: 40, unit: 'unit.px' },
];

/**
 * Brightness, contrast, saturation, hue and blur for the active layer,
 * tried out on the canvas itself. The panel sits at the bottom so the
 * picture stays in view; the layer is only changed on "apply".
 */
export function AdjustPanel({ painter, onClose }: Props): JSX.Element {
  const [values, setValues] = useState<Values>(NEUTRAL);
  const latest = useRef(values);
  const cost = useRef(0);
  const pending = useRef(0);
  const settled = useRef(false);

  const show = (): void => {
    const v = latest.current;
    const started = performance.now();
    painter.previewAdjust({ brightness: v.brightness / 100, contrast: v.contrast / 100, saturation: v.saturation / 100, hue: v.hue }, v.blur);
    cost.current = performance.now() - started;
  };

  const change = (key: keyof Values, value: number, released: boolean): void => {
    latest.current = { ...latest.current, [key]: value };
    setValues(latest.current);
    cancelAnimationFrame(pending.current);
    // Large layers take long to redo: follow the slider only while that stays smooth.
    if (released || cost.current <= LIVE_BUDGET) pending.current = requestAnimationFrame(show);
  };

  // Leaving by any other route (back button, another panel) discards the trial.
  useEffect(
    () => () => {
      cancelAnimationFrame(pending.current);
      if (!settled.current) painter.cancelAdjust();
    },
    [],
  );

  const finish = (keep: boolean): void => {
    cancelAnimationFrame(pending.current);
    settled.current = true;
    if (keep) {
      show();
      painter.commitAdjust();
    } else {
      painter.cancelAdjust();
    }
    onClose();
  };

  const unchanged = isNeutral(values) && values.blur === 0;
  return (
    <div class="adjust-blocker">
      <section class="adjust-panel" role="dialog" aria-label={t('adjust.title')}>
        <h2>{t('adjust.title')}</h2>
        {SLIDERS.map(({ key, label, min, max, unit }) => (
          <label class="adjust-row" key={key}>
            <span class="row-label">{t(label)}</span>
            <input
              class="range"
              type="range"
              min={min}
              max={max}
              step={1}
              value={values[key]}
              aria-label={t(label)}
              onInput={(e) => change(key, Number(e.currentTarget.value), false)}
              onChange={(e) => change(key, Number(e.currentTarget.value), true)}
            />
            <span class={unit === 'unit.px' ? 'value' : 'value ltr'}>{t(unit, { value: values[key] })}</span>
          </label>
        ))}
        <div class="dialog-actions">
          <button
            class="btn"
            disabled={unchanged}
            onClick={() => {
              latest.current = NEUTRAL;
              setValues(NEUTRAL);
              show();
            }}
          >
            {t('adjust.reset')}
          </button>
          <button class="btn" onClick={() => finish(false)}>
            {t('transform.cancel')}
          </button>
          <button class="btn primary" disabled={unchanged} onClick={() => finish(true)}>
            {t('transform.apply')}
          </button>
        </div>
      </section>
    </div>
  );
}
