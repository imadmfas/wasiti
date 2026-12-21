import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Painter, PainterState } from '../../app/painter';
import {
  allLayers,
  BLEND_MODES,
  displayRows,
  dropTarget,
  layerBelow,
  locate,
  type BlendMode,
  type DocNode,
  type Row,
} from '../../core/document/model';
import type { TileStore } from '../../core/tiles/tile-store';
import { num, t, type MessageKey } from '../../i18n';
import { Icon } from '../components/icon';

/** Thumbnail pixels per side: twice its size on screen, so it stays smooth on dense displays. */
const THUMB = 64;

const BLEND_LABELS: Record<BlendMode, MessageKey> = {
  normal: 'blend.normal',
  multiply: 'blend.multiply',
  screen: 'blend.screen',
  overlay: 'blend.overlay',
  'soft-light': 'blend.soft-light',
  add: 'blend.add',
  darken: 'blend.darken',
  lighten: 'blend.lighten',
  color: 'blend.color',
  luminosity: 'blend.luminosity',
};

/** Small preview of a layer, sampled from the CPU copy of its pixels. */
function Thumb({ store, version }: { store: TileStore | undefined; version: number }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(THUMB, THUMB);
    if (store) {
      const stepX = store.grid.width / THUMB;
      const stepY = store.grid.height / THUMB;
      for (let y = 0; y < THUMB; y++) {
        for (let x = 0; x < THUMB; x++) {
          const c = store.sample((x + 0.5) * stepX, (y + 0.5) * stepY, stepX / 2);
          const i = (y * THUMB + x) * 4;
          image.data[i] = c.r * 255;
          image.data[i + 1] = c.g * 255;
          image.data[i + 2] = c.b * 255;
          // Averaging thins fine lines out; lift faint coverage so text and line work stay visible.
          image.data[i + 3] = Math.min(1, c.a * 2.5) * 255;
        }
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [store, version]);
  return <canvas ref={ref} class="layer-thumb" width={THUMB} height={THUMB} aria-hidden="true" />;
}

function SwitchRow(props: {
  label: MessageKey;
  hint?: MessageKey;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <>
      <div class="row">
        <span class="row-label">{t(props.label)}</span>
        <button
          class="switch"
          role="switch"
          aria-checked={props.checked}
          aria-label={t(props.label)}
          onClick={() => props.onChange(!props.checked)}
        />
      </div>
      {props.hint && <p class="hint">{t(props.hint)}</p>}
    </>
  );
}

interface Props {
  state: PainterState;
  painter: Painter;
  side: 'left' | 'right';
  onClose: () => void;
  onToast: (key: MessageKey) => void;
  /** Asks to empty the active layer (the screen confirms first). */
  onClear: () => void;
  onAdjust: () => void;
  onEditText: (id: string) => void;
}

interface Drag {
  id: string;
  /** Slot among the rows other than the dragged one. */
  gap: number;
  /** Group row the pointer is resting on, if any. */
  onto: string | null;
  /** Indicator position within the list, pixels from its top. */
  lineY: number;
}

export function LayersPanel({ state, painter, side, onClose, onToast, onClear, onAdjust, onEditText }: Props): JSX.Element {
  const { doc } = state;
  const rows = displayRows(doc);
  const listRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const active = locate(doc, doc.activeId);

  const nextName = (key: 'layers.defaultName' | 'layers.groupName'): string => {
    const groups = doc.nodes.filter((n) => n.kind === 'group').length;
    return t(key, { n: (key === 'layers.groupName' ? groups : allLayers(doc).length) + 1 });
  };

  const addLayer = (): void => {
    if (!painter.addLayer(nextName('layers.defaultName'))) onToast('toast.layerLimit');
  };

  // ---- drag to reorder ---------------------------------------------------

  const locateDrop = (id: string, clientY: number): Drag | null => {
    const list = listRef.current;
    if (!list) return null;
    const draggedIsLayer = locate(doc, id)?.node.kind === 'layer';
    const listTop = list.getBoundingClientRect().top - list.scrollTop;
    const others = [...list.querySelectorAll<HTMLElement>('[data-row]')].filter(
      (el) => el.dataset.row !== id && el.dataset.parent !== id,
    );
    let gap = others.length;
    let onto: string | null = null;
    let lineY = others.length > 0 ? others[others.length - 1]!.getBoundingClientRect().bottom - listTop : 0;
    for (let i = 0; i < others.length; i++) {
      const rect = others[i]!.getBoundingClientRect();
      const isGroup = others[i]!.dataset.kind === 'group';
      const offset = (clientY - rect.top) / rect.height;
      if (isGroup && draggedIsLayer && offset > 0.25 && offset < 0.75) {
        onto = others[i]!.dataset.row!;
        gap = i;
        lineY = rect.top - listTop;
        break;
      }
      if (clientY < rect.top + rect.height / 2) {
        gap = i;
        lineY = rect.top - listTop;
        break;
      }
    }
    return { id, gap, onto, lineY };
  };

  const gripHandlers = (id: string) => ({
    onPointerDown: (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDrag(locateDrop(id, e.clientY));
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag?.id === id) setDrag(locateDrop(id, e.clientY));
    },
    onPointerUp: () => {
      if (drag?.id !== id) return;
      const target = dropTarget(doc, id, drag.gap, drag.onto);
      setDrag(null);
      if (target) painter.move(id, target.parentId, target.index);
    },
    onPointerCancel: () => setDrag(null),
  });

  // ---- rows --------------------------------------------------------------

  const renderRow = (row: Row): JSX.Element => {
    const node = row.node;
    const isActive = node.id === doc.activeId;
    const classes = ['layer-row'];
    if (isActive) classes.push('active');
    if (row.depth === 1) classes.push('child');
    if (drag?.id === node.id) classes.push('dragging');
    if (drag?.onto === node.id) classes.push('drop-onto');
    if (!node.visible) classes.push('hidden-node');
    return (
      <div
        key={node.id}
        class={classes.join(' ')}
        data-row={node.id}
        data-kind={node.kind}
        data-parent={row.parentId ?? ''}
        role="option"
        aria-selected={isActive}
        onClick={() => painter.selectNode(node.id)}
      >
        <button
          class="icon-btn small grip"
          aria-label={t('layers.drag')}
          title={t('layers.drag')}
          onClick={(e) => e.stopPropagation()}
          {...gripHandlers(node.id)}
        >
          <Icon name="grip" />
        </button>
        <button
          class="icon-btn small"
          aria-label={t(node.visible ? 'layers.hide' : 'layers.show')}
          title={t(node.visible ? 'layers.hide' : 'layers.show')}
          aria-pressed={!node.visible}
          onClick={(e) => {
            e.stopPropagation();
            painter.patch(node.id, { visible: !node.visible });
          }}
        >
          <Icon name={node.visible ? 'show' : 'hide'} />
        </button>
        {node.kind === 'group' ? (
          <button
            class={`icon-btn small ${node.collapsed ? 'collapsed' : ''}`}
            aria-label={t(node.collapsed ? 'layers.expand' : 'layers.collapse')}
            title={t(node.collapsed ? 'layers.expand' : 'layers.collapse')}
            aria-expanded={!node.collapsed}
            onClick={(e) => {
              e.stopPropagation();
              painter.patch(node.id, { collapsed: !node.collapsed });
            }}
          >
            <Icon name="chevron" />
          </button>
        ) : (
          <Thumb store={painter.store(node.id)} version={state.pixelVersions[node.id] ?? 0} />
        )}
        <span class="layer-name">
          {node.kind === 'group' && <Icon name="folder" />}
          <span>{node.name}</span>
        </span>
        <span class="layer-badges">
          {node.locked && (
            <span class="badge" title={t('layers.badge.locked')} aria-label={t('layers.badge.locked')}>
              <Icon name="lock" />
            </span>
          )}
          {node.kind === 'layer' && node.alphaLock && (
            <span class="badge text ltr" title={t('layers.badge.alphaLock')} aria-label={t('layers.badge.alphaLock')}>
              α
            </span>
          )}
          {node.kind === 'layer' && node.clip && (
            <span class="badge text" title={t('layers.badge.clip')} aria-label={t('layers.badge.clip')}>
              ↓
            </span>
          )}
          {node.kind === 'layer' && node.mask && (
            <span
              class={`badge mask ${isActive && doc.editingMask ? 'editing' : ''} ${node.mask.enabled ? '' : 'off'}`}
              title={t(isActive && doc.editingMask ? 'layers.badge.maskEditing' : 'layers.badge.mask')}
              aria-label={t(isActive && doc.editingMask ? 'layers.badge.maskEditing' : 'layers.badge.mask')}
            />
          )}
        </span>
      </div>
    );
  };

  // ---- options for the selected node ---------------------------------------

  const renderOptions = (node: DocNode, inGroup: boolean): JSX.Element => {
    const id = node.id;
    return (
      <section class="layer-options" aria-label={t('layers.options', { name: node.name })}>
        <label class="field">
          <span>{t('layers.name')}</span>
          <input
            type="text"
            value={node.name}
            maxLength={40}
            onChange={(e) => {
              const name = e.currentTarget.value.trim();
              if (name && name !== node.name) painter.patch(id, { name });
              else e.currentTarget.value = node.name;
            }}
          />
        </label>
        <div class="row">
          <span class="row-label">{t('layers.opacity')}</span>
          <span class="value ltr">{t('unit.percent', { value: num(node.opacity * 100) })}</span>
        </div>
        <input
          class="range"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={node.opacity}
          aria-label={t('layers.opacity')}
          onInput={(e) => painter.patch(id, { opacity: Number(e.currentTarget.value) }, true)}
          onChange={(e) => painter.patch(id, { opacity: Number(e.currentTarget.value) })}
        />
        <label class="field">
          <span>{t('layers.blend')}</span>
          <select
            value={node.blend}
            onChange={(e) => painter.patch(id, { blend: e.currentTarget.value as BlendMode })}
          >
            {BLEND_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(BLEND_LABELS[mode])}
              </option>
            ))}
          </select>
        </label>
        <SwitchRow label="layers.lock" checked={node.locked} onChange={(locked) => painter.patch(id, { locked })} />

        {node.kind === 'layer' && (
          <>
            <SwitchRow
              label="layers.alphaLock"
              hint="layers.alphaLock.hint"
              checked={node.alphaLock}
              onChange={(alphaLock) => painter.patch(id, { alphaLock })}
            />
            <SwitchRow
              label="layers.clip"
              hint="layers.clip.hint"
              checked={node.clip}
              onChange={(clip) => painter.patch(id, { clip })}
            />
            <h3 class="section-title">{t('layers.mask')}</h3>
            {node.mask ? (
              <>
                <SwitchRow
                  label="layers.mask.edit"
                  hint="layers.mask.edit.hint"
                  checked={doc.editingMask}
                  onChange={(editing) => {
                    painter.selectNode(id, editing);
                    if (editing) onToast('toast.maskEditing');
                  }}
                />
                <SwitchRow
                  label="layers.mask.enabled"
                  checked={node.mask.enabled}
                  onChange={(enabled) => painter.setMaskEnabled(id, enabled)}
                />
                <button class="btn wide" onClick={() => painter.removeMask(id)}>
                  {t('layers.mask.remove')}
                </button>
              </>
            ) : (
              <button
                class="btn wide"
                onClick={() => {
                  if (painter.addMask(id)) onToast('toast.maskEditing');
                  else onToast('toast.layerLimit');
                }}
              >
                {t('layers.mask.add')}
              </button>
            )}
          </>
        )}

        <div class="layer-actions">
          {node.kind === 'layer' && (
            <>
              <button
                class="btn"
                onClick={() => {
                  if (!painter.duplicate(id, t('layers.copyName', { name: node.name }))) onToast('toast.layerLimit');
                }}
              >
                {t('layers.duplicate')}
              </button>
              <button
                class="btn"
                disabled={!layerBelow(doc, id)}
                onClick={() => {
                  if (!painter.mergeDown(id)) onToast('toast.cannotMerge');
                }}
              >
                {t('layers.mergeDown')}
              </button>
              {inGroup && (
                <button
                  class="btn"
                  onClick={() => {
                    const parent = locate(doc, id)?.parent;
                    if (parent) painter.move(id, null, doc.nodes.indexOf(parent) + 1);
                  }}
                >
                  {t('layers.moveOut')}
                </button>
              )}
            </>
          )}
          {node.kind === 'group' && (
            <button class="btn" onClick={() => painter.ungroup(id)}>
              {t('layers.ungroup')}
            </button>
          )}
          {node.kind === 'layer' && (
            <button class="btn" onClick={onClear}>
              {t('bar.clear')}
            </button>
          )}
          {node.kind === 'layer' && node.text && (
            <button class="btn" onClick={() => onEditText(id)}>
              {t('layers.editText')}
            </button>
          )}
          {node.kind === 'layer' && (
            <button class="btn" onClick={onAdjust}>
              {t('layers.adjust')}
            </button>
          )}
          {node.kind === 'layer' && (
            <button
              class="btn"
              onClick={() => {
                void painter.removeWhite(id).then((result) => {
                  if (result === true) onToast('toast.whiteRemoved');
                  else if (result === false) onToast('toast.noWhite');
                  else onToast(result === 'locked' ? 'toast.layerLocked' : 'toast.transformActive');
                });
              }}
            >
              {t('layers.removeWhite')}
            </button>
          )}
          <button
            class="btn danger"
            onClick={() => {
              if (!painter.remove(id)) onToast('toast.lastLayer');
            }}
          >
            {t('layers.delete')}
          </button>
        </div>
      </section>
    );
  };

  const used = state.surfaceCount;
  const max = state.budget.maxSurfaces;
  return (
    <aside class={`layers-panel ${side}`} aria-label={t('layers.title')}>
      <header class="layers-head">
        <h2>{t('layers.title')}</h2>
        <span class="layers-count" role="status" aria-label={t('layers.count.label', { used, max })}>
          {t('layers.count', { used, max })}
        </span>
        <button class="icon-btn" aria-label={t('layers.add')} title={t('layers.add')} onClick={addLayer}>
          <Icon name="plus" />
        </button>
        <button
          class="icon-btn"
          aria-label={t('layers.addGroup')}
          title={t('layers.addGroup')}
          onClick={() => painter.addGroup(nextName('layers.groupName'))}
        >
          <Icon name="folder" />
        </button>
        <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div class="layers-scroll">
        <div ref={listRef} class="layer-list" role="listbox" aria-label={t('layers.title')}>
          {rows.map(renderRow)}
          {drag && !drag.onto && <div class="drop-line" style={{ top: `${drag.lineY}px` }} />}
        </div>
        {active && renderOptions(active.node, active.parent !== null)}
        <p class="hint">{t(state.budget.memoryKnown ? 'layers.budget.known' : 'layers.budget.assumed')}</p>
      </div>
    </aside>
  );
}
