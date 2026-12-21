import { signal } from '@preact/signals';
import type { ComponentChildren, JSX } from 'preact';
import type { Painter, PainterState, StrokeTarget } from '../../app/painter';
import type { GradientKind } from '../../core/fill/gradient';
import type { CombineMode } from '../../core/selection/mask';
import { flipQuad, rectQuad } from '../../core/transform/homography';
import { num, t, type MessageKey } from '../../i18n';
import { settings, updateSettings, type SelectShape, type ShapeKind } from '../../storage/settings';
import { Icon } from '../components/icon';

/** Folded options leave the paper free on small screens; the choice lasts for the session. */
const folded = signal(false);
/** Whether the less-used transform controls (mode, flips, reset) are showing. */
const transformMore = signal(false);

function Strip(props: { label: MessageKey; children: ComponentChildren }): JSX.Element {
  const isFolded = folded.value;
  return (
    <div class={isFolded ? 'tool-options folded' : 'tool-options'} role="toolbar" aria-label={t(props.label)}>
      <button
        class="icon-btn fold"
        aria-expanded={!isFolded}
        aria-label={t(isFolded ? 'options.show' : 'options.hide')}
        title={t(isFolded ? 'options.show' : 'options.hide')}
        onClick={() => (folded.value = !isFolded)}
      >
        <Icon name="chevron" />
      </button>
      {isFolded ? <span class="fold-label">{t(props.label)}</span> : props.children}
    </div>
  );
}

function Segmented<T extends string>(props: {
  label: MessageKey;
  value: T;
  options: ReadonlyArray<{ value: T; label: MessageKey }>;
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <div class="segmented" role="group" aria-label={t(props.label)}>
      {props.options.map((option) => (
        <button key={option.value} aria-pressed={props.value === option.value} onClick={() => props.onChange(option.value)}>
          {t(option.label)}
        </button>
      ))}
    </div>
  );
}

function OptionSlider(props: {
  label: MessageKey;
  value: number;
  max: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}): JSX.Element {
  return (
    <label class="option-slider">
      <span>{t(props.label)}</span>
      <input
        type="range"
        min={0}
        max={props.max}
        step={1}
        value={props.value}
        onInput={(e) => props.onChange(Number(e.currentTarget.value))}
      />
      <output class="ltr">{props.format(props.value)}</output>
    </label>
  );
}

const percent = (v: number): string => t('unit.percent', { value: num(v) });
const pixels = (v: number): string => t('unit.px', { value: num(v) });

/** Tolerance, gap closing and sampling source, shared by the fill tool and the magic wand. */
function FloodOptions({ withGap }: { withGap: boolean }): JSX.Element {
  const s = settings.value;
  return (
    <>
      <OptionSlider
        label="fill.tolerance"
        value={Math.round(s.fillTolerance * 100)}
        max={100}
        format={percent}
        onChange={(v) => updateSettings({ fillTolerance: v / 100 })}
      />
      {withGap && (
        <OptionSlider
          label="fill.gap"
          value={s.fillGap}
          max={20}
          format={pixels}
          onChange={(fillGap) => updateSettings({ fillGap })}
        />
      )}
      <button class="chip" aria-pressed={s.fillAllLayers} onClick={() => updateSettings({ fillAllLayers: !s.fillAllLayers })}>
        {t('fill.allLayers')}
      </button>
    </>
  );
}

interface Props {
  state: PainterState;
  painter: Painter;
  onToast: (key: MessageKey) => void;
  onBlocked: (target: StrokeTarget) => void;
  /** Puts the selection on a layer of its own (cut or copy) and opens it for placing. */
  onLift: (copy: boolean) => void;
}

/** Options strip for the fill, gradient and selection tools. */
export function ToolOptions({ state, painter, onToast, onBlocked, onLift }: Props): JSX.Element | null {
  const s = settings.value;
  if (s.tool === 'fill') {
    return (
      <Strip label="tool.fill">
        <FloodOptions withGap />
      </Strip>
    );
  }
  if (s.tool === 'shape') {
    return (
      <Strip label="tool.shape">
        <Segmented<ShapeKind>
          label="shapeTool.kind"
          value={s.shapeKind}
          options={[
            { value: 'line', label: 'shapeTool.line' },
            { value: 'rect', label: 'shapeTool.rect' },
            { value: 'ellipse', label: 'shapeTool.ellipse' },
          ]}
          onChange={(shapeKind) => updateSettings({ shapeKind })}
        />
        {s.shapeKind !== 'line' && (
          <Segmented<'outline' | 'filled'>
            label="shapeTool.look"
            value={s.shapeFilled ? 'filled' : 'outline'}
            options={[
              { value: 'outline', label: 'shapeTool.outline' },
              { value: 'filled', label: 'shapeTool.filled' },
            ]}
            onChange={(look) => updateSettings({ shapeFilled: look === 'filled' })}
          />
        )}
        <p class="hint">{t('shapeTool.hint')}</p>
      </Strip>
    );
  }
  if (s.tool === 'gradient') {
    return (
      <Strip label="tool.gradient">
        <Segmented<GradientKind>
          label="gradient.kind"
          value={s.gradientKind}
          options={[
            { value: 'linear', label: 'gradient.linear' },
            { value: 'radial', label: 'gradient.radial' },
          ]}
          onChange={(gradientKind) => updateSettings({ gradientKind })}
        />
        <Segmented<'transparent' | 'previous'>
          label="gradient.end"
          value={s.gradientToTransparent ? 'transparent' : 'previous'}
          options={[
            { value: 'transparent', label: 'gradient.toTransparent' },
            { value: 'previous', label: 'gradient.toPrevious' },
          ]}
          onChange={(end) => updateSettings({ gradientToTransparent: end === 'transparent' })}
        />
        <p class="hint">{t('gradient.hint')}</p>
      </Strip>
    );
  }
  if (s.tool === 'select') {
    const needSelection = (action: () => void) => () => {
      if (state.hasSelection) action();
      else onToast('toast.nothingSelected');
    };
    return (
      <Strip label="tool.select">
        <Segmented<SelectShape>
          label="select.shape"
          value={s.selectShape}
          options={[
            { value: 'rect', label: 'select.rect' },
            { value: 'ellipse', label: 'select.ellipse' },
            { value: 'lasso', label: 'select.lasso' },
            { value: 'wand', label: 'select.wand' },
          ]}
          onChange={(selectShape) => updateSettings({ selectShape })}
        />
        <Segmented<CombineMode>
          label="select.mode"
          value={s.selectMode}
          options={[
            { value: 'replace', label: 'select.replace' },
            { value: 'add', label: 'select.add' },
            { value: 'subtract', label: 'select.subtract' },
          ]}
          onChange={(selectMode) => updateSettings({ selectMode })}
        />
        {s.selectShape === 'wand' && <FloodOptions withGap={false} />}
        <button class="btn" onClick={() => painter.invertSelection()}>
          {t('select.invert')}
        </button>
        <OptionSlider
          label="select.featherRadius"
          value={s.featherRadius}
          max={60}
          format={pixels}
          onChange={(featherRadius) => updateSettings({ featherRadius })}
        />
        <button class="btn" onClick={needSelection(() => painter.featherSelection(s.featherRadius))}>
          {t('select.feather')}
        </button>
        <button
          class="btn"
          onClick={needSelection(() => onBlocked(painter.eraseSelection()))}
        >
          {t('select.erase')}
        </button>
        <button class="btn" onClick={needSelection(() => onLift(false))}>
          {t('select.toLayer')}
        </button>
        <button class="btn" onClick={needSelection(() => onLift(true))}>
          {t('select.copyToLayer')}
        </button>
        <button class="btn" onClick={needSelection(() => painter.deselect())}>
          {t('select.none')}
        </button>
      </Strip>
    );
  }
  if (s.tool === 'move') {
    return (
      <Strip label="tool.move">
        <span class="fold-label">{t('move.hint')}</span>
      </Strip>
    );
  }
  if (s.tool === 'text') {
    return (
      <Strip label="tool.text">
        <span class="fold-label">{t('text.toolHint')}</span>
      </Strip>
    );
  }
  return null;
}

interface TransformProps {
  state: PainterState;
  painter: Painter;
  mode: 'free' | 'distort';
  canDistort: boolean;
  onMode: (mode: 'free' | 'distort') => void;
  onToast: (key: MessageKey) => void;
  /** Leaves the element where it is and continues with a copy of it. */
  onCopy: () => void;
  /** While on, touching another element holds it together with those already held. */
  gathering: boolean;
  onGather: (on: boolean) => void;
}

/** Controls shown while part of a layer is lifted for repositioning. */
export function TransformBar({ state, painter, mode, canDistort, onMode, onToast, onCopy, gathering, onGather }: TransformProps): JSX.Element | null {
  const transform = state.transform;
  if (!transform) return null;
  const more = transformMore.value;
  // Copying, locking and deleting act on one element; they wait while several are held.
  const several = transform.companions.length > 0;
  const whole = !state.hasSelection;
  return (
    <div class="tool-options" role="toolbar" aria-label={t('tool.transform')}>
      <button
        class="icon-btn fold"
        aria-expanded={more}
        aria-label={t(more ? 'transform.less' : 'transform.more')}
        title={t(more ? 'transform.less' : 'transform.more')}
        onClick={() => (transformMore.value = !more)}
      >
        <Icon name="more" />
      </button>
      {more && (
        <>
          <Segmented<'free' | 'distort'>
            label="transform.mode"
            value={mode}
            options={[
              { value: 'free', label: 'transform.free' },
              { value: 'distort', label: 'transform.distort' },
            ]}
            onChange={(next) => {
              if (next === 'distort' && !canDistort) onToast('transform.distortUnavailable');
              else onMode(next);
            }}
          />
          <button class="btn" onClick={() => painter.setTransformQuad(flipQuad(transform.quad, 'horizontal'))}>
            {t('transform.flipH')}
          </button>
          <button class="btn" onClick={() => painter.setTransformQuad(flipQuad(transform.quad, 'vertical'))}>
            {t('transform.flipV')}
          </button>
          <button
            class="btn"
            onClick={() => {
              const { x, y, w, h } = transform.source;
              painter.setTransformQuad(rectQuad(x, y, w, h));
            }}
          >
            {t('transform.reset')}
          </button>
        </>
      )}
      {whole && (
        <button
          class="icon-btn"
          aria-pressed={gathering}
          aria-label={t('move.gather')}
          title={t('move.gather')}
          onClick={() => {
            onGather(!gathering);
            if (!gathering) onToast('toast.gatherOn');
          }}
        >
          <Icon name="plus" />
        </button>
      )}
      {several && (
        <span class="held-count" role="status">
          {t('move.held', { count: transform.companions.length + 1 })}
        </span>
      )}
      {!several && (
        <button class="icon-btn" aria-label={t('move.copy')} title={t('move.copy')} onClick={onCopy}>
          <Icon name="copy" />
        </button>
      )}
      {!several && (
        <>
          <button
            class="icon-btn"
            aria-label={t('move.lock')}
            title={t('move.lock')}
            onClick={() => {
              painter.lockTransformed();
              onToast('toast.elementLockedNow');
            }}
          >
            <Icon name="lock" />
          </button>
          <button class="icon-btn danger" aria-label={t('move.delete')} title={t('move.delete')} onClick={() => painter.deleteTransformed()}>
            <Icon name="trash" />
          </button>
        </>
      )}
      <button class="icon-btn" aria-label={t('transform.cancel')} title={t('transform.cancel')} onClick={() => painter.cancelTransform()}>
        <Icon name="close" />
      </button>
      <button class="btn primary" onClick={() => painter.commitTransform()}>
        {t('transform.apply')}
      </button>
    </div>
  );
}
