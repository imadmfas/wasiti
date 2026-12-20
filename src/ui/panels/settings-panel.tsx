import type { JSX } from 'preact';
import { num, t, type MessageKey } from '../../i18n';
import { settings, updateSettings, type Settings } from '../../storage/settings';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

type BooleanKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

function Toggle(props: { setting: BooleanKey; label: MessageKey; hint?: MessageKey }): JSX.Element {
  const on = settings.value[props.setting];
  return (
    <>
      <div class="row">
        <span class="row-label">{t(props.label)}</span>
        <button
          class="switch"
          role="switch"
          aria-checked={on}
          aria-label={t(props.label)}
          onClick={() => updateSettings({ [props.setting]: !on })}
        />
      </div>
      {props.hint && <p class="hint">{t(props.hint)}</p>}
    </>
  );
}

interface Props {
  rendererKind: 'webgl2' | 'canvas2d';
  docWidth: number;
  docHeight: number;
  onClose: () => void;
}

export function SettingsPanel(props: Props): JSX.Element {
  const s = settings.value;
  return (
    <Scrim onDismiss={props.onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('settings.title')}>
        <div class="sheet-head">
          <h2>{t('settings.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <h3 class="section-title">{t('settings.section.input')}</h3>
          <Toggle setting="drawWithFinger" label="settings.drawWithFinger" hint="settings.drawWithFinger.hint" />
          <Toggle setting="prediction" label="settings.prediction" hint="settings.prediction.hint" />

          <div class="row">
            <span class="row-label">{t('settings.pressureSoftness')}</span>
          </div>
          <div class="range-row">
            <span>{t('settings.pressureSoftness.firm')}</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={s.pressureSoftness}
              aria-label={t('settings.pressureSoftness')}
              onInput={(e) => updateSettings({ pressureSoftness: Number(e.currentTarget.value) })}
            />
            <span>{t('settings.pressureSoftness.soft')}</span>
          </div>
          <p class="hint">{t('settings.pressureSoftness.hint')}</p>

          <div class="row">
            <span class="row-label">{t('settings.defaultPressure')}</span>
            <span class="value ltr">{t('unit.percent', { value: num(s.defaultPressure * 100) })}</span>
          </div>
          <div class="range-row" style={{ gridTemplateColumns: '1fr' }}>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={s.defaultPressure}
              aria-label={t('settings.defaultPressure')}
              onInput={(e) => updateSettings({ defaultPressure: Number(e.currentTarget.value) })}
            />
          </div>
          <p class="hint">{t('settings.defaultPressure.hint')}</p>

          <h3 class="section-title">{t('settings.section.gestures')}</h3>
          <p class="hint">{t('settings.gestures.always')}</p>
          <Toggle setting="fourFingerTapHidesUi" label="settings.fourFingerTap" hint="settings.fourFingerTap.hint" />

          <h3 class="section-title">{t('settings.section.interface')}</h3>
          <div class="row">
            <span class="row-label">{t('settings.theme')}</span>
            <div class="segmented">
              {(['dark', 'light'] as const).map((theme) => (
                <button key={theme} aria-pressed={s.theme === theme} onClick={() => updateSettings({ theme })}>
                  {t(theme === 'dark' ? 'settings.theme.dark' : 'settings.theme.light')}
                </button>
              ))}
            </div>
          </div>
          <Toggle setting="leftHanded" label="settings.leftHanded" hint="settings.leftHanded.hint" />
          <div class="row">
            <span class="row-label">{t('settings.renderer')}</span>
            <span class="value">
              {t(props.rendererKind === 'webgl2' ? 'settings.renderer.webgl2' : 'settings.renderer.canvas2d')}
            </span>
          </div>
          <div class="row">
            <span class="row-label">{t('settings.canvasSize')}</span>
            <span class="value">
              <span class="ltr">{t('common.size', { width: props.docWidth, height: props.docHeight })}</span>{' '}
              {t('unit.pixels')}
            </span>
          </div>
        </div>
      </div>
    </Scrim>
  );
}
