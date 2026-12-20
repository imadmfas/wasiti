import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { layersAvailable, MAX_CANVAS_SIDE, MIN_CANVAS_SIDE } from '../../core/document/presets';
import { anchorOffset, type Anchor } from '../../core/tiles/resize';
import { num, t, type MessageKey } from '../../i18n';
import { maxCanvasSide } from '../../platform/env';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

const ANCHORS: readonly Anchor[] = ['nw', 'n', 'ne', 'w', 'c', 'e', 'sw', 's', 'se'];
const ANCHOR_LABELS: Record<Anchor, MessageKey> = {
  nw: 'resize.anchor.nw',
  n: 'resize.anchor.n',
  ne: 'resize.anchor.ne',
  w: 'resize.anchor.w',
  c: 'resize.anchor.c',
  e: 'resize.anchor.e',
  sw: 'resize.anchor.sw',
  s: 'resize.anchor.s',
  se: 'resize.anchor.se',
};

interface Props {
  width: number;
  height: number;
  /** Layers and masks the canvas holds now; the new size must leave room for them. */
  surfaces: number;
  onApply: (width: number, height: number, dx: number, dy: number) => void;
  onCancel: () => void;
}

/** New size for the canvas and the side the existing picture stays against. */
export function ResizeDialog(props: Props): JSX.Element {
  const limit = maxCanvasSide(MAX_CANVAS_SIDE);
  const [width, setWidth] = useState(props.width);
  const [height, setHeight] = useState(props.height);
  const [anchor, setAnchor] = useState<Anchor>('c');
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const room = layersAvailable(width, height, memory, limit);
  const same = width === props.width && height === props.height;
  const cuts = width < props.width || height < props.height;
  const problem: MessageKey | null = room === 0 ? 'new.tooLarge' : room < props.surfaces ? 'resize.tooManyLayers' : null;
  const side = (value: number, set: (v: number) => void, label: MessageKey): JSX.Element => (
    <label class="field compact">
      <span>{t(label)}</span>
      <input
        type="number"
        inputMode="numeric"
        class="ltr"
        min={MIN_CANVAS_SIDE}
        max={limit}
        value={value}
        onInput={(e) => set(Math.round(Number(e.currentTarget.value)) || 0)}
      />
    </label>
  );
  const grow = (factor: number): void => {
    setWidth(Math.min(limit, Math.round(props.width * factor)));
    setHeight(Math.min(limit, Math.round(props.height * factor)));
  };
  return (
    <Scrim onDismiss={props.onCancel}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('resize.title')}>
        <div class="sheet-head">
          <h2>{t('resize.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={props.onCancel}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <p class="hint">{t('resize.explain')}</p>
          <div class="button-row">
            {side(width, setWidth, 'new.width')}
            {side(height, setHeight, 'new.height')}
          </div>
          <div class="button-row">
            <button class="btn" onClick={() => grow(1.5)}>
              {t('resize.grow', { percent: num(50) })}
            </button>
            <button class="btn" onClick={() => grow(2)}>
              {t('resize.grow', { percent: num(100) })}
            </button>
          </div>
          <div class="row">
            <span class="row-label">{t('resize.anchor')}</span>
          </div>
          {/* The grid mirrors the paper, so it is not flipped for right-to-left reading. */}
          <div class="anchor-grid ltr" role="radiogroup" aria-label={t('resize.anchor')}>
            {ANCHORS.map((id) => (
              <button key={id} role="radio" aria-checked={anchor === id} aria-label={t(ANCHOR_LABELS[id])} title={t(ANCHOR_LABELS[id])} onClick={() => setAnchor(id)} />
            ))}
          </div>
          <p class="hint">{t('resize.anchor.hint')}</p>
          <p class={problem ? 'hint error' : 'hint'} role="status">
            {problem ? t(problem) : t('new.layers', { count: num(room) })}
            {!problem && cuts && <> {t('resize.cuts')}</>}
          </p>
          <p class="hint">{t('resize.noUndo')}</p>
          <div class="dialog-actions">
            <button class="btn" onClick={props.onCancel}>
              {t('common.cancel')}
            </button>
            <button
              class="btn primary"
              disabled={same || problem !== null}
              onClick={() => {
                const { dx, dy } = anchorOffset(anchor, props.width, props.height, width, height);
                props.onApply(width, height, dx, dy);
              }}
            >
              {t('resize.apply')}
            </button>
          </div>
        </div>
      </div>
    </Scrim>
  );
}
