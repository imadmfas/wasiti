import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { num, t, type MessageKey } from '../../i18n';
import { settings, updateSettings, type TextAlign } from '../../storage/settings';
import { cssColor } from '../color-css';
import { Scrim } from '../components/dialog';

const WEIGHTS: ReadonlyArray<{ value: number; label: MessageKey }> = [
  { value: 400, label: 'text.weight.regular' },
  { value: 500, label: 'text.weight.medium' },
  { value: 700, label: 'text.weight.bold' },
];

const ALIGNS: ReadonlyArray<{ value: TextAlign; label: MessageKey }> = [
  { value: 'right', label: 'text.align.right' },
  { value: 'center', label: 'text.align.center' },
  { value: 'left', label: 'text.align.left' },
];

interface Props {
  /** Text being retyped: its words and its own colour. Absent for new text. */
  edit?: { content: string; color: readonly [number, number, number] };
  /** `keepColor` is true when retyped text should stay in its own colour, not take the current one. */
  onConfirm: (text: string, keepColor: boolean) => void;
  onCancel: () => void;
}

/** Asks for the text to place, with its size, weight and alignment. */
export function TextDialog({ edit, onConfirm, onCancel }: Props): JSX.Element {
  const s = settings.value;
  const [text, setText] = useState(edit?.content ?? '');
  const [keepColor, setKeepColor] = useState(true);
  const title = t(edit ? 'text.editTitle' : 'text.title');
  const shown = edit && keepColor ? edit.color : s.color;
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const empty = text.trim() === '';
  return (
    <Scrim onDismiss={onCancel}>
      <div class="dialog text-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <textarea
          ref={field}
          class="text-field"
          dir="auto"
          rows={3}
          value={text}
          placeholder={t('text.placeholder')}
          aria-label={title}
          style={{ fontWeight: s.textWeight, textAlign: s.textAlign, color: cssColor(shown) }}
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <div class="row">
          <span class="row-label">{t('text.size')}</span>
          <span class="value ltr">{t('unit.px', { value: num(s.textSize) })}</span>
        </div>
        <input
          class="range"
          type="range"
          min={24}
          max={480}
          step={4}
          value={s.textSize}
          aria-label={t('text.size')}
          onInput={(e) => updateSettings({ textSize: Number(e.currentTarget.value) })}
        />
        <div class="segmented wide" role="group" aria-label={t('text.weight')}>
          {WEIGHTS.map((w) => (
            <button key={w.value} aria-pressed={s.textWeight === w.value} onClick={() => updateSettings({ textWeight: w.value })}>
              {t(w.label)}
            </button>
          ))}
        </div>
        <div class="segmented wide" role="group" aria-label={t('text.align')}>
          {ALIGNS.map((a) => (
            <button key={a.value} aria-pressed={s.textAlign === a.value} onClick={() => updateSettings({ textAlign: a.value })}>
              {t(a.label)}
            </button>
          ))}
        </div>
        {edit && (
          <div class="segmented wide" role="group" aria-label={t('text.color')}>
            <button aria-pressed={keepColor} onClick={() => setKeepColor(true)}>
              {t('text.color.keep')}
            </button>
            <button aria-pressed={!keepColor} onClick={() => setKeepColor(false)}>
              {t('text.color.current')}
            </button>
          </div>
        )}
        <p class="hint">{t(edit ? 'text.editHint' : 'text.hint')}</p>
        <div class="dialog-actions">
          <button class="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button class="btn primary" disabled={empty} onClick={() => onConfirm(text, edit !== undefined && keepColor)}>
            {t(edit ? 'text.update' : 'text.place')}
          </button>
        </div>
      </div>
    </Scrim>
  );
}
