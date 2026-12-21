import type { JSX } from 'preact';
import type { CurvePoint } from '../../core/math/curve';
import { num, t, type MessageKey } from '../../i18n';
import { LINEAR_PRESSURE, settings, updateSettings, type Settings } from '../../storage/settings';
import { CurveEditor } from '../components/curve-editor';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

type BooleanKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

export function Toggle(props: { setting: BooleanKey; label: MessageKey; hint?: MessageKey }): JSX.Element {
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

/** Pressure curve presets: the two inner control points are raised or lowered. */
const curvePreset = (lift: number): CurvePoint[] =>
  LINEAR_PRESSURE.map((p, i) => (i === 1 || i === 2 ? { x: p.x, y: Math.min(1, Math.max(0, p.y + lift)) } : { ...p }));

const CURVE_PRESETS: Array<{ label: MessageKey; points: () => CurvePoint[] }> = [
  { label: 'settings.pressureCurve.firm', points: () => curvePreset(-0.2) },
  { label: 'settings.pressureCurve.linear', points: () => curvePreset(0) },
  { label: 'settings.pressureCurve.soft', points: () => curvePreset(0.2) },
];

const sameCurve = (a: CurvePoint[], b: CurvePoint[]): boolean =>
  a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i]!.x) < 1e-3 && Math.abs(p.y - b[i]!.y) < 1e-3);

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
          <Toggle setting="showPerf" label="settings.showPerf" hint="settings.showPerf.hint" />

          <div class="row">
            <span class="row-label">{t('settings.pressureCurve')}</span>
          </div>
          <CurveEditor
            points={s.pressureCurve}
            onChange={(pressureCurve) => updateSettings({ pressureCurve })}
            pointLabel={(index) => t('settings.pressureCurve.point', { index })}
          />
          <div class="segmented wide">
            {CURVE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                aria-pressed={sameCurve(s.pressureCurve, preset.points())}
                onClick={() => updateSettings({ pressureCurve: preset.points() })}
              >
                {t(preset.label)}
              </button>
            ))}
          </div>
          <p class="hint">{t('settings.pressureCurve.hint')}</p>

          <div class="row">
            <span class="row-label">{t('settings.defaultPressure')}</span>
            <span class="value ltr">{t('unit.percent', { value: num(s.defaultPressure * 100) })}</span>
          </div>
          <input
            class="range"
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={s.defaultPressure}
            aria-label={t('settings.defaultPressure')}
            onInput={(e) => updateSettings({ defaultPressure: Number(e.currentTarget.value) })}
          />
          <p class="hint">{t('settings.defaultPressure.hint')}</p>

          <h3 class="section-title">{t('settings.section.gestures')}</h3>
          <p class="hint">{t('settings.gestures.always')}</p>
          <Toggle setting="twoFingerTapUndo" label="settings.twoFingerTap" />
          <Toggle setting="threeFingerTapRedo" label="settings.threeFingerTap" hint="settings.multiTap.hint" />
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
          <div class="row">
            <span class="row-label">{t('settings.diagnostics')}</span>
            <a class="btn link" href="#/diagnostics">
              {t('settings.diagnostics.open')}
            </a>
          </div>
        </div>
      </div>
    </Scrim>
  );
}
