import type { CustomBrush } from '../core/brush/custom';
import { findBrush } from '../core/brush/presets';
import type { BrushDef } from '../core/brush/types';
import { t } from '../i18n';
import { settings, updateSettings } from '../storage/settings';
import { BRUSH_LABELS } from './brush-labels';

const custom = (id: string): CustomBrush | undefined => settings.value.customBrushes.find((b) => b.def.id === id);

export const isCustomBrush = (id: string): boolean => custom(id) !== undefined;

/** The brush with this id: one of the person's own, or from the library. */
export function brushById(id: string): BrushDef {
  return custom(id)?.def ?? findBrush(id);
}

export function brushTitle(id: string): string {
  const own = custom(id);
  if (own) return own.name;
  return t((BRUSH_LABELS[id] ?? BRUSH_LABELS.ink!).name);
}

/** Copies a brush into the person's own brushes, selects the copy and returns its id. */
export function duplicateBrush(sourceId: string): string {
  const s = settings.value;
  const seq = s.customBrushSeq + 1;
  const id = `custom-${seq}`;
  const source = brushById(sourceId);
  const copy: CustomBrush = {
    name: t('brushes.copyName', { name: brushTitle(sourceId) }).slice(0, 40),
    def: { ...source, id, dynamics: JSON.parse(JSON.stringify(source.dynamics)) as BrushDef['dynamics'] },
  };
  updateSettings({ customBrushes: [...s.customBrushes, copy], customBrushSeq: seq, brushId: id });
  return id;
}

export function patchCustomBrush(id: string, patch: Partial<BrushDef>): void {
  updateSettings({
    customBrushes: settings.value.customBrushes.map((b) => (b.def.id === id ? { ...b, def: { ...b.def, ...patch, id } } : b)),
  });
}

export function renameCustomBrush(id: string, name: string): void {
  updateSettings({ customBrushes: settings.value.customBrushes.map((b) => (b.def.id === id ? { ...b, name } : b)) });
}

export function deleteCustomBrush(id: string): void {
  const s = settings.value;
  const fallback = findBrush('');
  updateSettings({
    customBrushes: s.customBrushes.filter((b) => b.def.id !== id),
    ...(s.brushId === id ? { brushId: fallback.id, brushSize: fallback.size } : {}),
  });
}
