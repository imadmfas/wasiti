import type { JSX } from 'preact';
import type { SymmetryMode } from '../../core/guides/symmetry';
import { num, t, type MessageKey } from '../../i18n';
import { DEFAULT_SETTINGS, settings, updateSettings, type GuideKind } from '../../storage/settings';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';
import { Toggle } from './settings-panel';

function Choice<T extends string | number>(props: {
  label: MessageKey;
  value: T;
  options: ReadonlyArray<{ value: T; label: MessageKey }>;
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <div class="segmented wide" role="group" aria-label={t(props.label)}>
      {props.options.map((option) => (
        <button key={option.value} aria-pressed={props.value === option.value} onClick={() => props.onChange(option.value)}>
          {t(option.label)}
        </button>
      ))}
    </div>
  );
}

function Slider(props: {
  label: MessageKey;
  value: number;
  min: number;
  max: number;
  step: number;
  text: string;
  onChange: (value: number) => void;
}): JSX.Element {
  return (
    <>
      <div class="row">
        <span class="row-label">{t(props.label)}</span>
        <span class="value ltr">{props.text}</span>
      </div>
      <input
        class="range"
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-label={t(props.label)}
        onInput={(e) => props.onChange(Number(e.currentTarget.value))}
      />
    </>
  );
}

const GUIDES: ReadonlyArray<{ value: GuideKind; label: MessageKey }> = [
  { value: 'none', label: 'assist.none' },
  { value: 'ruler', label: 'assist.guide.ruler' },
  { value: 'grid', label: 'assist.guide.grid' },
  { value: 'perspective', label: 'assist.guide.perspective' },
];

const SYMMETRIES: ReadonlyArray<{ value: SymmetryMode; label: MessageKey }> = [
  { value: 'none', label: 'assist.none' },
  { value: 'vertical', label: 'assist.symmetry.vertical' },
  { value: 'horizontal', label: 'assist.symmetry.horizontal' },
  { value: 'quad', label: 'assist.symmetry.quad' },
  { value: 'radial', label: 'assist.symmetry.radial' },
];

interface Props {
  docWidth: number;
  docHeight: number;
  /** Whether the canvas is currently shown mirrored. */
  flipped: boolean;
  onFlip: () => void;
  onClose: () => void;
}

/** Smart shapes, drawing guides and symmetry. */
export function AssistPanel({ docWidth, docHeight, flipped, onFlip, onClose }: Props): JSX.Element {
  const s = settings.value;
  /** Default positions scaled to this paper, so the handles are always within reach. */
  const resetGuide = (): void => {
    const fx = docWidth / 2048;
    const fy = docHeight / 2048;
    const scale = (list: readonly number[]): number[] => list.map((v, i) => Math.round(v * (i % 2 === 0 ? fx : fy)));
    updateSettings({
      rulerLine: scale(DEFAULT_SETTINGS.rulerLine),
      vanishing: scale(DEFAULT_SETTINGS.vanishing),
      gridAngle: DEFAULT_SETTINGS.gridAngle,
      gridSpacing: DEFAULT_SETTINGS.gridSpacing,
    });
  };
  return (
    <Scrim onDismiss={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('assist.title')}>
        <div class="sheet-head">
          <h2>{t('assist.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <h3 class="section-title">{t('assist.section.shapes')}</h3>
          <Toggle setting="smartShapes" label="assist.smartShapes" hint="assist.smartShapes.hint" />

          <h3 class="section-title">{t('assist.section.view')}</h3>
          <div class="row">
            <span class="row-label">{t('assist.flip')}</span>
            <button class="switch" role="switch" aria-checked={flipped} aria-label={t('assist.flip')} onClick={onFlip} />
          </div>
          <p class="hint">{t('assist.flip.hint')}</p>

          <h3 class="section-title">{t('assist.section.guide')}</h3>
          <Choice label="assist.section.guide" value={s.guide} options={GUIDES} onChange={(guide) => updateSettings({ guide })} />
          {s.guide === 'ruler' && <p class="hint">{t('assist.guide.ruler.hint')}</p>}
          {s.guide === 'grid' && (
            <>
              <Slider
                label="assist.grid.spacing"
                value={s.gridSpacing}
                min={32}
                max={512}
                step={8}
                text={t('unit.px', { value: num(s.gridSpacing) })}
                onChange={(gridSpacing) => updateSettings({ gridSpacing })}
              />
              <Slider
                label="assist.grid.angle"
                value={s.gridAngle}
                min={-45}
                max={45}
                step={1}
                text={t('unit.degrees', { value: num(s.gridAngle) })}
                onChange={(gridAngle) => updateSettings({ gridAngle })}
              />
              <p class="hint">{t('assist.guide.grid.hint')}</p>
            </>
          )}
          {s.guide === 'perspective' && (
            <>
              <Choice
                label="assist.guide.perspective"
                value={s.perspectivePoints >= 2 ? 2 : 1}
                options={[
                  { value: 1, label: 'assist.perspective.one' },
                  { value: 2, label: 'assist.perspective.two' },
                ]}
                onChange={(perspectivePoints) => updateSettings({ perspectivePoints })}
              />
              <p class="hint">{t('assist.guide.perspective.hint')}</p>
            </>
          )}
          {s.guide !== 'none' && (
            <>
              <Toggle setting="guideSnap" label="assist.snap" hint="assist.snap.hint" />
              <div class="row">
                <span class="row-label">{t('assist.reset')}</span>
                <button class="btn" onClick={resetGuide}>
                  {t('assist.reset.action')}
                </button>
              </div>
            </>
          )}

          <h3 class="section-title">{t('assist.section.symmetry')}</h3>
          <Choice label="assist.section.symmetry" value={s.symmetry} options={SYMMETRIES} onChange={(symmetry) => updateSettings({ symmetry })} />
          {s.symmetry === 'radial' && (
            <>
              <Slider
                label="assist.symmetry.segments"
                value={s.symmetrySegments}
                min={2}
                max={16}
                step={1}
                text={num(s.symmetrySegments)}
                onChange={(symmetrySegments) => updateSettings({ symmetrySegments })}
              />
              <Toggle setting="symmetryMirror" label="assist.symmetry.mirror" />
            </>
          )}
          {s.symmetry !== 'none' && (
            <>
              <div class="row">
                <span class="row-label">{t('assist.symmetry.centre')}</span>
                <button class="btn" onClick={() => updateSettings({ symmetryCenter: [Math.round(docWidth / 2), Math.round(docHeight / 2)] })}>
                  {t('assist.symmetry.centre.action')}
                </button>
              </div>
              <p class="hint">{t('assist.symmetry.hint')}</p>
            </>
          )}
        </div>
      </div>
    </Scrim>
  );
}
