import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Rgb } from '../../core/brush/types';
import {
  harmony,
  HARMONIES,
  hexToRgb,
  hsbToRgb,
  rgbToHex,
  rgbToHsb,
  sameColor,
  type HarmonyId,
  type Hsb,
} from '../../core/color/convert';
import { extractPalette } from '../../core/color/extract';
import { num, t, type MessageKey } from '../../i18n';
import { settings, updateSettings, type Palette } from '../../storage/settings';
import { cssColor } from '../color-css';
import { ColorWheel } from '../components/color-wheel';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

const HARMONY_LABELS: Record<HarmonyId, MessageKey> = {
  complementary: 'color.harmony.complementary',
  analogous: 'color.harmony.analogous',
  triadic: 'color.harmony.triadic',
  split: 'color.harmony.split',
  tetradic: 'color.harmony.tetradic',
};

function Swatch(props: { color: Rgb; selected?: boolean; onPick: (color: Rgb) => void }): JSX.Element {
  const label = t('color.swatch', { hex: rgbToHex(props.color) });
  return (
    <button
      class="swatch"
      aria-label={label}
      title={label}
      aria-pressed={props.selected ?? false}
      style={{ background: cssColor(props.color) }}
      onClick={() => props.onPick(props.color)}
    />
  );
}

/** One labelled slider; always runs left (low) to right (high) like the wheel. */
function Channel(props: {
  label: MessageKey;
  value: number;
  max: number;
  onChange: (value: number) => void;
}): JSX.Element {
  return (
    <label class="channel">
      <span>{t(props.label)}</span>
      <input
        type="range"
        dir="ltr"
        min={0}
        max={props.max}
        step={1}
        value={Math.round(props.value)}
        onInput={(e) => props.onChange(Number(e.currentTarget.value))}
      />
      <output class="ltr">{num(props.value)}</output>
    </label>
  );
}

export function ColorPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const s = settings.value;
  const color = s.color;
  // Hue and saturation are kept separately so they survive passing through
  // black or grey, where RGB alone cannot tell them.
  const [hsb, setHsb] = useState<Hsb>(() => rgbToHsb(color));
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [harmonyId, setHarmonyId] = useState<HarmonyId>('complementary');
  const [editing, setEditing] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!sameColor(hsbToRgb(hsb), color)) setHsb(rgbToHsb(color));
  }, [color[0], color[1], color[2]]);

  const setColor = (next: Rgb): void => {
    setHexDraft(null);
    updateSettings({ color: next });
  };
  const setFromHsb = (next: Hsb): void => {
    setHsb(next);
    setHexDraft(null);
    updateSettings({ color: hsbToRgb(next) });
  };
  const setChannel = (index: number, value: number): void => {
    const next = [...color] as [number, number, number];
    next[index] = value / 255;
    setColor(next);
  };

  const setPalettes = (palettes: Palette[]): void => updateSettings({ palettes });
  const updatePalette = (index: number, colors: Rgb[]): void =>
    setPalettes(s.palettes.map((p, i) => (i === index ? { ...p, colors } : p)));

  const extract = async (file: File): Promise<void> => {
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');
      ctx.drawImage(bitmap, 0, 0, 96, 96);
      bitmap.close();
      const colors = extractPalette(ctx.getImageData(0, 0, 96, 96).data, 8);
      if (colors.length === 0) throw new Error('No opaque pixels');
      const count = s.palettes.length + 1;
      setPalettes([...s.palettes, { name: t('color.palette.fromImage', { n: count }), colors }]);
      setNote('');
    } catch {
      setNote(t('color.extract.failed'));
    }
  };

  const hex = rgbToHex(color);
  return (
    <Scrim onDismiss={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('color.title')}>
        <div class="sheet-head">
          <h2>{t('color.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <ColorWheel hsb={hsb} label={t('color.wheel')} onChange={setFromHsb} />

          <div class="hex-row">
            <span class="swatch current" style={{ background: cssColor(color) }} role="img" aria-label={t('color.current')} />
            <label class="field">
              <span>{t('color.hex')}</span>
              <input
                type="text"
                dir="ltr"
                inputMode="text"
                autoCapitalize="characters"
                spellcheck={false}
                maxLength={7}
                value={hexDraft ?? hex}
                aria-invalid={hexDraft !== null && hexToRgb(hexDraft) === null}
                onInput={(e) => {
                  const text = e.currentTarget.value;
                  const parsed = hexToRgb(text);
                  if (parsed && text.replace('#', '').length === 6) {
                    updateSettings({ color: parsed });
                    setHexDraft(null);
                  } else {
                    setHexDraft(text);
                  }
                }}
                onBlur={() => {
                  const parsed = hexDraft === null ? null : hexToRgb(hexDraft);
                  if (parsed) updateSettings({ color: parsed });
                  setHexDraft(null);
                }}
              />
            </label>
          </div>
          {hexDraft !== null && hexToRgb(hexDraft) === null && <p class="hint error">{t('color.hex.invalid')}</p>}

          <fieldset class="channels" aria-label={t('color.hsbSliders')}>
            <Channel label="color.hue" value={hsb.h} max={359} onChange={(h) => setFromHsb({ ...hsb, h })} />
            <Channel
              label="color.saturation"
              value={hsb.s * 100}
              max={100}
              onChange={(v) => setFromHsb({ ...hsb, s: v / 100 })}
            />
            <Channel
              label="color.brightness"
              value={hsb.b * 100}
              max={100}
              onChange={(v) => setFromHsb({ ...hsb, b: v / 100 })}
            />
          </fieldset>
          <fieldset class="channels" aria-label={t('color.rgbSliders')}>
            <Channel label="color.red" value={color[0] * 255} max={255} onChange={(v) => setChannel(0, v)} />
            <Channel label="color.green" value={color[1] * 255} max={255} onChange={(v) => setChannel(1, v)} />
            <Channel label="color.blue" value={color[2] * 255} max={255} onChange={(v) => setChannel(2, v)} />
          </fieldset>

          <h3 class="section-title">{t('color.recent')}</h3>
          {s.recentColors.length === 0 ? (
            <p class="hint">{t('color.recent.empty')}</p>
          ) : (
            <div class="swatch-row">
              {s.recentColors.map((c) => (
                <Swatch key={rgbToHex(c)} color={c} selected={sameColor(c, color)} onPick={setColor} />
              ))}
            </div>
          )}

          <h3 class="section-title">{t('color.harmony')}</h3>
          <div class="chips" role="group" aria-label={t('color.harmony')}>
            {HARMONIES.map((id) => (
              <button key={id} class="chip" aria-pressed={harmonyId === id} onClick={() => setHarmonyId(id)}>
                {t(HARMONY_LABELS[id])}
              </button>
            ))}
          </div>
          <div class="swatch-row">
            <Swatch color={color} selected onPick={setColor} />
            {harmony(color, harmonyId).map((c, i) => (
              <Swatch key={i} color={c} onPick={setColor} />
            ))}
          </div>

          <h3 class="section-title">{t('color.palettes')}</h3>
          {s.palettes.map((palette, index) => (
            <section key={index} class="palette" aria-label={palette.name}>
              <header>
                <strong>{palette.name}</strong>
                <button class="chip" aria-pressed={editing === index} onClick={() => setEditing(editing === index ? null : index)}>
                  {t(editing === index ? 'color.palette.editDone' : 'color.palette.edit')}
                </button>
              </header>
              {editing === index && <p class="hint">{t('color.palette.editing')}</p>}
              <div class="swatch-row">
                {palette.colors.map((c, i) => (
                  <Swatch
                    key={i}
                    color={c}
                    selected={editing !== index && sameColor(c, color)}
                    onPick={(picked) => {
                      if (editing === index) updatePalette(index, palette.colors.filter((_, k) => k !== i));
                      else setColor(picked);
                    }}
                  />
                ))}
              </div>
              <div class="palette-actions">
                <button
                  class="btn"
                  disabled={palette.colors.some((c) => sameColor(c, color))}
                  onClick={() => updatePalette(index, [...palette.colors, color])}
                >
                  {t('color.palette.add')}
                </button>
                <button
                  class="btn"
                  onClick={() => {
                    setEditing(null);
                    setPalettes(s.palettes.filter((_, i) => i !== index));
                  }}
                >
                  {t('color.palette.delete')}
                </button>
              </div>
            </section>
          ))}
          <div class="palette-actions">
            <button
              class="btn"
              onClick={() =>
                setPalettes([...s.palettes, { name: t('color.palette.name', { n: s.palettes.length + 1 }), colors: [color] }])
              }
            >
              {t('color.palette.new')}
            </button>
            <button class="btn" onClick={() => fileRef.current?.click()}>
              {t('color.extract')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void extract(file);
              }}
            />
          </div>
          <p class="hint error" role="status">
            {note}
          </p>
        </div>
      </div>
    </Scrim>
  );
}
