import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import {
  BRUSH_LIMITS,
  DYNAMIC_INPUTS,
  DYNAMIC_PROPERTIES,
  editableCurve,
  GRAINS,
  ROTATIONS,
  SHAPES,
  type NumericBrushKey,
} from '../../core/brush/custom';
import type { BrushDef, DynamicInput, DynamicMapping, DynamicProperty, GrainId, ShapeId } from '../../core/brush/types';
import { num, t, type MessageKey } from '../../i18n';
import { settings } from '../../storage/settings';
import { patchCustomBrush, renameCustomBrush } from '../brushes';
import { CurveEditor } from '../components/curve-editor';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';
import { BrushSample } from './brush-panel';

const SHAPE_LABELS: Record<ShapeId, MessageKey> = {
  round: 'edit.shape.round',
  flat: 'edit.shape.flat',
  chalk: 'edit.shape.chalk',
  bristle: 'edit.shape.bristle',
  speckle: 'edit.shape.speckle',
};
const GRAIN_LABELS: Record<GrainId, MessageKey> = {
  none: 'edit.grain.none',
  paper: 'edit.grain.paper',
  canvas: 'edit.grain.canvas',
  speckle: 'edit.grain.speckle',
};
const ROTATION_LABELS: Record<BrushDef['rotation'], MessageKey> = {
  fixed: 'edit.rotation.fixed',
  direction: 'edit.rotation.direction',
  tilt: 'edit.rotation.tilt',
};
const PROPERTY_LABELS: Record<DynamicProperty, MessageKey> = {
  size: 'edit.size',
  flow: 'edit.flow',
  opacity: 'edit.dynamics.opacity',
  scatter: 'edit.scatter',
  jitter: 'edit.jitter',
  angle: 'edit.angle',
  roundness: 'edit.roundness',
};
const INPUT_LABELS: Record<DynamicInput, MessageKey> = {
  pressure: 'edit.input.pressure',
  tilt: 'edit.input.tilt',
  velocity: 'edit.input.velocity',
};

type Unit = 'percent' | 'px' | 'degrees';

/** How each numeric setting is shown: its label, unit and slider step in shown units. */
const NUMBERS: Record<NumericBrushKey, { label: MessageKey; unit: Unit; step: number }> = {
  size: { label: 'edit.size', unit: 'px', step: 1 },
  spacing: { label: 'edit.spacing', unit: 'percent', step: 1 },
  flow: { label: 'edit.flow', unit: 'percent', step: 1 },
  hardness: { label: 'edit.hardness', unit: 'percent', step: 1 },
  roundness: { label: 'edit.roundness', unit: 'percent', step: 1 },
  angle: { label: 'edit.angle', unit: 'degrees', step: 1 },
  scatter: { label: 'edit.scatter', unit: 'percent', step: 5 },
  jitter: { label: 'edit.jitter', unit: 'percent', step: 1 },
  grainScale: { label: 'edit.grainScale', unit: 'px', step: 4 },
  grainStrength: { label: 'edit.grainStrength', unit: 'percent', step: 1 },
  wetPickup: { label: 'edit.wetPickup', unit: 'percent', step: 1 },
  wetLoad: { label: 'edit.wetLoad', unit: 'percent', step: 1 },
  stabilizer: { label: 'edit.stabilizer', unit: 'percent', step: 5 },
};

const FACTOR: Record<Unit, number> = { percent: 100, px: 1, degrees: 180 / Math.PI };
const UNIT_TEXT: Record<Unit, 'unit.percent' | 'unit.px' | 'unit.degrees'> = { percent: 'unit.percent', px: 'unit.px', degrees: 'unit.degrees' };

function Choice<T extends string>(props: { label: MessageKey; value: T; options: readonly T[]; labels: Record<T, MessageKey>; onChange: (v: T) => void }): JSX.Element {
  return (
    <>
      <div class="row">
        <span class="row-label">{t(props.label)}</span>
      </div>
      <div class="chips" role="group" aria-label={t(props.label)}>
        {props.options.map((option) => (
          <button key={option} class="chip" aria-pressed={props.value === option} onClick={() => props.onChange(option)}>
            {t(props.labels[option])}
          </button>
        ))}
      </div>
    </>
  );
}

interface Props {
  id: string;
  onClose: () => void;
}

/** Every setting of one of the person's own brushes, with a live sample stroke. */
export function BrushEditor({ id, onClose }: Props): JSX.Element | null {
  const own = settings.value.customBrushes.find((b) => b.def.id === id);
  const [property, setProperty] = useState<DynamicProperty>('size');
  const [input, setInput] = useState<DynamicInput>('pressure');
  if (!own) return null;
  const brush = own.def;
  const patch = (change: Partial<BrushDef>): void => patchCustomBrush(id, change);

  const slider = (key: NumericBrushKey): JSX.Element => {
    const { label, unit, step } = NUMBERS[key];
    const [lo, hi] = BRUSH_LIMITS[key];
    const factor = FACTOR[unit];
    const shown = Math.round(brush[key] * factor);
    return (
      <div key={key}>
        <div class="row">
          <span class="row-label">{t(label)}</span>
          <span class="value ltr">{t(UNIT_TEXT[unit], { value: num(shown) })}</span>
        </div>
        <input
          class="range"
          type="range"
          min={Math.round(lo * factor)}
          max={Math.round(hi * factor)}
          step={step}
          value={shown}
          aria-label={t(label)}
          onInput={(e) => patch({ [key]: Number(e.currentTarget.value) / factor })}
        />
      </div>
    );
  };

  const setMappings = (prop: DynamicProperty, list: DynamicMapping[]): void => {
    const dynamics = { ...brush.dynamics };
    if (list.length > 0) dynamics[prop] = list;
    else delete dynamics[prop];
    patch({ dynamics });
  };
  const mappings = DYNAMIC_PROPERTIES.flatMap((prop) => (brush.dynamics[prop] ?? []).map((mapping, index) => ({ prop, mapping, index })));
  const exists = (brush.dynamics[property] ?? []).some((m) => m.input === input);

  return (
    <Scrim onDismiss={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('edit.title')}>
        <div class="sheet-head">
          <h2>{t('edit.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="brush-editor-sample">
          <BrushSample brush={brush} />
        </div>
        <div class="sheet-body">
          <label class="field">
            <span>{t('file.name')}</span>
            <input
              type="text"
              dir="auto"
              maxLength={40}
              value={own.name}
              onChange={(e) => {
                const name = e.currentTarget.value.trim();
                if (name) renameCustomBrush(id, name);
                else e.currentTarget.value = own.name;
              }}
            />
          </label>

          <h3 class="section-title">{t('edit.section.tip')}</h3>
          <Choice label="edit.shape" value={brush.shape} options={SHAPES} labels={SHAPE_LABELS} onChange={(shape) => patch({ shape })} />
          {brush.shape === 'round' && slider('hardness')}
          {slider('size')}
          {slider('roundness')}
          {slider('angle')}
          <p class="hint">{t('edit.angle.hint')}</p>
          <Choice label="edit.rotation" value={brush.rotation} options={ROTATIONS} labels={ROTATION_LABELS} onChange={(rotation) => patch({ rotation })} />

          <h3 class="section-title">{t('edit.section.stroke')}</h3>
          {(['spacing', 'flow', 'scatter', 'jitter', 'stabilizer'] as const).map(slider)}

          <h3 class="section-title">{t('edit.section.grain')}</h3>
          <Choice label="edit.grain" value={brush.grain} options={GRAINS} labels={GRAIN_LABELS} onChange={(grain) => patch({ grain })} />
          {brush.grain !== 'none' && (['grainScale', 'grainStrength'] as const).map(slider)}

          <h3 class="section-title">{t('edit.section.wet')}</h3>
          {(['wetPickup', 'wetLoad'] as const).map(slider)}
          <p class="hint">{t('edit.wet.hint')}</p>

          <h3 class="section-title">{t('edit.section.dynamics')}</h3>
          <p class="hint">{t('edit.dynamics.hint')}</p>
          {mappings.map(({ prop, mapping, index }) => {
            const title = t('edit.dynamics.pair', { property: t(PROPERTY_LABELS[prop]), input: t(INPUT_LABELS[mapping.input]) });
            const list = brush.dynamics[prop] ?? [];
            return (
              <section key={`${prop}-${mapping.input}`} class="mapping" aria-label={title}>
                <div class="row">
                  <span class="row-label">{title}</span>
                  <button
                    class="icon-btn"
                    aria-label={t('edit.dynamics.remove', { name: title })}
                    title={t('edit.dynamics.remove', { name: title })}
                    onClick={() => setMappings(prop, list.filter((_, i) => i !== index))}
                  >
                    <Icon name="clear" />
                  </button>
                </div>
                <CurveEditor
                  points={editableCurve(mapping.curve)}
                  onChange={(curve) => setMappings(prop, list.map((m, i) => (i === index ? { ...m, curve } : m)))}
                  pointLabel={(point) => t('edit.dynamics.point', { name: title, index: point })}
                />
              </section>
            );
          })}
          <Choice label="edit.dynamics.property" value={property} options={DYNAMIC_PROPERTIES} labels={PROPERTY_LABELS} onChange={setProperty} />
          <Choice label="edit.dynamics.input" value={input} options={DYNAMIC_INPUTS} labels={INPUT_LABELS} onChange={setInput} />
          <div class="button-row">
            <button
              class="btn"
              disabled={exists}
              onClick={() => setMappings(property, [...(brush.dynamics[property] ?? []), { input, curve: [{ x: 0, y: 0.2 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }] }])}
            >
              {t('edit.dynamics.add')}
            </button>
          </div>
        </div>
      </div>
    </Scrim>
  );
}
