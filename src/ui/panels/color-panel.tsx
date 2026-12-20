import type { JSX } from 'preact';
import { t } from '../../i18n';
import { settings, updateSettings } from '../../storage/settings';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';
import { cssColor, PALETTE } from '../palette';

export function ColorPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const current = settings.value.colorIndex;
  return (
    <Scrim onDismiss={onClose}>
      <div class="sheet narrow" role="dialog" aria-modal="true" aria-label={t('color.title')}>
        <div class="sheet-head">
          <h2>{t('color.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <div class="swatches" role="listbox" aria-label={t('color.title')}>
            {PALETTE.map((entry, index) => (
              <button
                key={entry.name}
                class="swatch"
                role="option"
                aria-selected={current === index}
                aria-label={t(entry.name)}
                title={t(entry.name)}
                style={{ background: cssColor(entry.rgb) }}
                onClick={() => {
                  updateSettings({ colorIndex: index });
                  onClose();
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </Scrim>
  );
}
