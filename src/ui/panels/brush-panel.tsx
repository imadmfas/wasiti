import type { JSX } from 'preact';
import { BRUSH_PRESETS } from '../../core/brush/presets';
import { num, t, type MessageKey } from '../../i18n';
import { settings, updateSettings } from '../../storage/settings';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

/** Display name and one-line description of each starter brush. */
export const BRUSH_LABELS: Record<string, { name: MessageKey; hint: MessageKey }> = {
  ink: { name: 'brush.ink', hint: 'brush.ink.hint' },
  pencil: { name: 'brush.pencil', hint: 'brush.pencil.hint' },
  reed: { name: 'brush.reed', hint: 'brush.reed.hint' },
  airbrush: { name: 'brush.airbrush', hint: 'brush.airbrush.hint' },
  chalk: { name: 'brush.chalk', hint: 'brush.chalk.hint' },
  oil: { name: 'brush.oil', hint: 'brush.oil.hint' },
  spray: { name: 'brush.spray', hint: 'brush.spray.hint' },
};

export function brushName(id: string): string {
  return t((BRUSH_LABELS[id] ?? BRUSH_LABELS.ink!).name);
}

export function BrushPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const s = settings.value;
  return (
    <Scrim onDismiss={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('brushes.title')}>
        <div class="sheet-head">
          <h2>{t('brushes.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <div class="brush-list" role="listbox" aria-label={t('brushes.title')}>
            {BRUSH_PRESETS.map((brush) => {
              const label = BRUSH_LABELS[brush.id]!;
              return (
                <button
                  key={brush.id}
                  class="brush-item"
                  role="option"
                  aria-selected={s.brushId === brush.id}
                  onClick={() => {
                    // Picking a brush adopts its natural size; the active tool keeps using it.
                    updateSettings({ brushId: brush.id, brushSize: brush.size });
                    onClose();
                  }}
                >
                  <strong>{t(label.name)}</strong>
                  <span>{t(label.hint)}</span>
                </button>
              );
            })}
          </div>

          <div class="row">
            <span class="row-label">{t('brushes.stabilizer')}</span>
            <span class="value ltr">{t('unit.percent', { value: num(s.stabilizer * 100) })}</span>
          </div>
          <input
            class="range"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={s.stabilizer}
            aria-label={t('brushes.stabilizer')}
            onInput={(e) => updateSettings({ stabilizer: Number(e.currentTarget.value) })}
          />
          <p class="hint">{t('brushes.stabilizer.hint')}</p>
        </div>
      </div>
    </Scrim>
  );
}
