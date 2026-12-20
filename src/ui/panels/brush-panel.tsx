import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { brushPreview, PREVIEW_HEIGHT, PREVIEW_WIDTH } from '../../app/brush-preview';
import { BRUSH_CATEGORIES, BRUSH_PRESETS, brushCategory, type BrushCategory } from '../../core/brush/presets';
import type { BrushDef } from '../../core/brush/types';
import { num, t } from '../../i18n';
import { settings, updateSettings } from '../../storage/settings';
import { BRUSH_LABELS, CATEGORY_LABELS } from '../brush-labels';
import { deleteCustomBrush, duplicateBrush, isCustomBrush } from '../brushes';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

/** A sample stroke of the brush, drawn by the brush engine itself. */
export function BrushSample({ brush }: { brush: BrushDef }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void brushPreview(brush)
      .then((next) => current && setUrl(next))
      .catch((err) => console.warn('Brush preview failed.', err));
    return () => {
      current = false;
    };
  }, [brush]);
  return url ? (
    <img class="brush-sample" src={url} width={PREVIEW_WIDTH} height={PREVIEW_HEIGHT} alt="" />
  ) : (
    <span class="brush-sample" style={{ aspectRatio: `${PREVIEW_WIDTH} / ${PREVIEW_HEIGHT}` }} />
  );
}

type Tab = BrushCategory | 'mine';

interface Props {
  onClose: () => void;
  /** Opens the editor on one of the person's own brushes. */
  onEdit: (id: string) => void;
}

export function BrushPanel({ onClose, onEdit }: Props): JSX.Element {
  const s = settings.value;
  const currentIsCustom = isCustomBrush(s.brushId);
  const [tab, setTab] = useState<Tab>(() => (currentIsCustom ? 'mine' : (brushCategory(s.brushId) ?? 'ink')));
  const pick = (brush: BrushDef): void => {
    // Picking a brush adopts its natural size; the active tool keeps using it.
    updateSettings({ brushId: brush.id, brushSize: brush.size });
  };
  const item = (brush: BrushDef, name: string, hint: string | null): JSX.Element => (
    <button key={brush.id} class="brush-item" role="option" aria-selected={s.brushId === brush.id} onClick={() => pick(brush)}>
      <BrushSample brush={brush} />
      <strong>{name}</strong>
      {hint && <span>{hint}</span>}
    </button>
  );
  const tabs: Tab[] = [...BRUSH_CATEGORIES, 'mine'];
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
          <div class="chips scroll" role="tablist" aria-label={t('brushes.categories')}>
            {tabs.map((id) => (
              <button key={id} class="chip" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                {id === 'mine' ? t('brushes.mine', { count: num(s.customBrushes.length) }) : t(CATEGORY_LABELS[id])}
              </button>
            ))}
          </div>

          <div class="brush-list" role="listbox" aria-label={t('brushes.title')}>
            {tab === 'mine'
              ? s.customBrushes.map((own) => item(own.def, own.name, null))
              : BRUSH_PRESETS.filter((b) => brushCategory(b.id) === tab).map((b) => item(b, t(BRUSH_LABELS[b.id]!.name), t(BRUSH_LABELS[b.id]!.hint)))}
            {tab === 'mine' && s.customBrushes.length === 0 && <p class="hint">{t('brushes.mine.empty')}</p>}
          </div>

          <div class="button-row">
            <button class="btn primary" onClick={onClose}>
              {t('brushes.use')}
            </button>
            <button
              class="btn"
              onClick={() => {
                // Library brushes stay as they are; editing one works on a copy.
                const id = currentIsCustom ? s.brushId : duplicateBrush(s.brushId);
                onEdit(id);
              }}
            >
              {t(currentIsCustom ? 'brushes.edit' : 'brushes.editCopy')}
            </button>
            {currentIsCustom && (
              <button class="btn danger" onClick={() => deleteCustomBrush(s.brushId)}>
                {t('brushes.delete')}
              </button>
            )}
          </div>
          <p class="hint">{t('brushes.edit.hint')}</p>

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
