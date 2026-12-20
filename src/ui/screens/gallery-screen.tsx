import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { deliver, fileName } from '../../app/export';
import { decodeImage, imageTiles } from '../../app/import-image';
import { pixelsCanvas, scaledCanvas } from '../../app/picture';
import { canvasPresets, layersAvailable, MAX_CANVAS_SIDE, MIN_CANVAS_SIDE, type CanvasPreset } from '../../core/document/presets';
import { unzip, zip, type ZipEntry } from '../../core/format/zip';
import { num, t, type MessageKey } from '../../i18n';
import { maxCanvasSide } from '../../platform/env';
import { onBack } from '../../platform/native';
import { requestPersistence, storageStatus, type StorageStatus } from '../../storage/files';
import {
  createArt,
  createArtFromImage,
  deleteArt,
  duplicateArt,
  exportArt,
  importArt,
  NATIVE_EXTENSION,
  NATIVE_EXTENSIONS,
  listArt,
  updateArt,
  type ArtMeta,
} from '../../storage/gallery';
import { ConfirmDialog, Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

const deviceMemory = (): number | undefined => (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

const PRESET_LABEL: Record<Exclude<CanvasPreset['id'], 'custom'>, MessageKey> = {
  square: 'new.preset.square',
  squareLarge: 'new.preset.squareLarge',
  screen: 'new.preset.screen',
  hd: 'new.preset.hd',
  a4: 'new.preset.a4',
  a4Landscape: 'new.preset.a4Landscape',
};

const dateFormat = new Intl.DateTimeFormat('ar-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });

const join = (chunks: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
};

function megabytes(bytes: number): string {
  return num(bytes / (1024 * 1024), bytes < 10 * 1024 * 1024 ? 1 : 0);
}

/** Size and name for a new canvas; every choice shows how many layers it leaves room for. */
function NewCanvasDialog(props: { defaultName: string; onCreate: (name: string, width: number, height: number) => void; onCancel: () => void }): JSX.Element {
  const limit = maxCanvasSide(MAX_CANVAS_SIDE);
  const dpr = window.devicePixelRatio || 1;
  const presets = canvasPresets(screen.width * dpr, screen.height * dpr);
  const [choice, setChoice] = useState<CanvasPreset['id']>('square');
  const [name, setName] = useState(props.defaultName);
  const [width, setWidth] = useState(2048);
  const [height, setHeight] = useState(2048);
  const chosen = choice === 'custom' ? { width, height } : presets.find((p) => p.id === choice)!;
  const layers = layersAvailable(chosen.width, chosen.height, deviceMemory(), limit);
  const layerText = (count: number): string => (count > 0 ? t('new.layers', { count: num(count) }) : t('new.tooLarge'));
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
  return (
    <Scrim onDismiss={props.onCancel}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('new.title')}>
        <div class="sheet-head">
          <h2>{t('new.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={props.onCancel}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <label class="field">
            <span>{t('file.name')}</span>
            <input type="text" dir="auto" maxLength={60} value={name} onInput={(e) => setName(e.currentTarget.value)} />
          </label>
          <div class="preset-list" role="radiogroup" aria-label={t('new.size')}>
            {presets.map((preset) => {
              const count = layersAvailable(preset.width, preset.height, deviceMemory(), limit);
              return (
                <button
                  key={preset.id}
                  class="preset"
                  role="radio"
                  aria-checked={choice === preset.id}
                  disabled={count === 0}
                  onClick={() => setChoice(preset.id)}
                >
                  <span class="preset-name">{t(PRESET_LABEL[preset.id as Exclude<CanvasPreset['id'], 'custom'>])}</span>
                  <span class="preset-size ltr">{t('common.size', { width: preset.width, height: preset.height })}</span>
                  <span class="preset-layers">{layerText(count)}</span>
                </button>
              );
            })}
            <button class="preset" role="radio" aria-checked={choice === 'custom'} onClick={() => setChoice('custom')}>
              <span class="preset-name">{t('new.preset.custom')}</span>
              <span class="preset-size ltr">{t('common.size', { width, height })}</span>
              <span class="preset-layers">{layerText(layersAvailable(width, height, deviceMemory(), limit))}</span>
            </button>
          </div>
          {choice === 'custom' && (
            <>
              <div class="button-row">
                {side(width, setWidth, 'new.width')}
                {side(height, setHeight, 'new.height')}
              </div>
              <p class="hint">{t('new.custom.hint', { min: MIN_CANVAS_SIDE, max: limit })}</p>
            </>
          )}
          <p class="hint">{t('new.layers.hint')}</p>
          <div class="dialog-actions">
            <button class="btn" onClick={props.onCancel}>
              {t('common.cancel')}
            </button>
            <button class="btn primary" disabled={layers === 0} onClick={() => props.onCreate(name.trim() || props.defaultName, chosen.width, chosen.height)}>
              {t('new.create')}
            </button>
          </div>
        </div>
      </div>
    </Scrim>
  );
}

/** Rename, duplicate, export or delete one canvas. */
function ArtActions(props: {
  art: ArtMeta;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
  onClose: () => void;
}): JSX.Element {
  const { art } = props;
  return (
    <Scrim onDismiss={props.onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('gallery.actions', { name: art.name })}>
        <div class="sheet-head">
          <h2>{art.name}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <label class="field">
            <span>{t('file.name')}</span>
            <input
              type="text"
              dir="auto"
              maxLength={60}
              value={art.name}
              onChange={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== art.name) props.onRename(name);
              }}
            />
          </label>
          <div class="button-row">
            <button class="btn primary" onClick={props.onOpen}>
              {t('gallery.open')}
            </button>
            <button class="btn" onClick={props.onDuplicate}>
              {t('gallery.duplicate')}
            </button>
            <button class="btn" onClick={props.onExport}>
              {t('gallery.exportFile')}
            </button>
            <button class="btn danger" onClick={props.onDelete}>
              {t('gallery.delete')}
            </button>
          </div>
        </div>
      </div>
    </Scrim>
  );
}

export function GalleryScreen(): JSX.Element {
  const [list, setList] = useState<ArtMeta[] | null>(null);
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [creating, setCreating] = useState(false);
  const [menuFor, setMenuFor] = useState<ArtMeta | null>(null);
  const [deleting, setDeleting] = useState<ArtMeta | null>(null);
  const [working, setWorking] = useState<MessageKey | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef(0);
  const picker = useRef<HTMLInputElement>(null);

  const say = (text: string): void => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  };
  const refresh = async (): Promise<void> => {
    setList(await listArt());
    setStatus(await storageStatus());
  };
  useEffect(() => {
    void refresh().catch((err) => {
      console.warn('The gallery could not be read.', err);
      setList([]);
    });
    return () => window.clearTimeout(toastTimer.current);
  }, []);

  // The device's back button closes an open dialog; with none open the app goes to the background.
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (creating) setCreating(false);
    else if (menuFor) setMenuFor(null);
    else if (deleting) setDeleting(null);
    else return false;
    return true;
  };
  useEffect(() => onBack(() => backRef.current()), []);

  const open = (id: string): void => {
    location.hash = `#/art/${id}`;
  };

  const busy = async (label: MessageKey, task: () => Promise<void>, failure: MessageKey): Promise<void> => {
    if (working) return;
    setWorking(label);
    try {
      await task();
    } catch (err) {
      console.warn('Gallery task failed.', err);
      say(t(failure));
    } finally {
      setWorking(null);
      await refresh().catch(() => undefined);
    }
  };

  const create = (name: string, width: number, height: number): Promise<void> =>
    busy(
      'gallery.working.creating',
      async () => {
        const art = await createArt(name, width, height);
        // The first canvas is the moment to ask the browser to keep this site's data.
        setStatus(await requestPersistence());
        open(art.id);
      },
      'toast.createFailed',
    );

  const importFiles = (files: File[]): Promise<void> =>
    busy(
      'gallery.working.importing',
      async () => {
        let added = 0;
        let failed = 0;
        for (const file of files) {
          try {
            const lower = file.name.toLowerCase();
            if (NATIVE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
              await importArt(new Uint8Array(await file.arrayBuffer()));
              added++;
            } else if (lower.endsWith('.zip')) {
              // A backup: a ZIP of canvases.
              for (const entry of unzip(new Uint8Array(await file.arrayBuffer()))) {
                if (!NATIVE_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) continue;
                await importArt(entry.data);
                added++;
              }
            } else {
              const image = await decodeImage(file, maxCanvasSide(MAX_CANVAS_SIDE));
              const thumb = scaledCanvas(pixelsCanvas(image.pixels.slice(), image.width, image.height), 360, true).toDataURL('image/jpeg', 0.8);
              const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || t('gallery.defaultName', { n: 1 });
              await createArtFromImage(name, t('layers.defaultName', { n: 1 }), image.width, image.height, imageTiles(image, 'n1'), true, thumb);
              added++;
            }
          } catch (err) {
            console.warn(`Could not import ${file.name}.`, err);
            failed++;
          }
        }
        if (added > 0) await requestPersistence();
        say(failed > 0 ? t('toast.importSome', { added: num(added), failed: num(failed) }) : t('toast.imported', { added: num(added) }));
      },
      'toast.importFailed',
    );

  const backup = (): Promise<void> =>
    busy(
      'gallery.working.backup',
      async () => {
        const entries: ZipEntry[] = [];
        const used = new Set<string>();
        for (const art of list ?? []) {
          const chunks = await exportArt(art.id);
          if (!chunks) continue;
          let name = fileName(art.name, NATIVE_EXTENSION);
          for (let n = 2; used.has(name); n++) name = fileName(`${art.name} ${n}`, NATIVE_EXTENSION);
          used.add(name);
          entries.push({ name, data: join(chunks) });
        }
        if (entries.length === 0) return say(t('toast.backupEmpty'));
        const stamp = new Date().toISOString().slice(0, 10);
        await deliver(new Blob(zip(entries) as BlobPart[], { type: 'application/zip' }), `wasiti-backup-${stamp}.zip`);
      },
      'toast.exportFailed',
    );

  const exportOne = (art: ArtMeta): Promise<void> =>
    busy(
      'gallery.working.exporting',
      async () => {
        const chunks = await exportArt(art.id);
        if (!chunks) return say(t('toast.backupEmpty'));
        await deliver(new Blob(chunks as BlobPart[], { type: 'application/zip' }), fileName(art.name, NATIVE_EXTENSION));
      },
      'toast.exportFailed',
    );

  const count = list?.length ?? 0;
  return (
    <div class="gallery">
      <header class="gallery-head">
        <div class="brand">
          <img src="./icons/icon-192.png" width={44} height={44} alt="" />
          <div>
            <h1>
              {t('app.name')} <span class="ltr">{t('app.latinName')}</span>
            </h1>
            <p>{t('app.tagline')}</p>
          </div>
        </div>
        <div class="gallery-tools">
          <button class="btn primary" disabled={working !== null} onClick={() => setCreating(true)}>
            {t('gallery.new')}
          </button>
          <button class="btn" disabled={working !== null} onClick={() => picker.current?.click()}>
            {t('gallery.import')}
          </button>
          <button class="btn" disabled={working !== null || count === 0} onClick={() => void backup()}>
            {t('gallery.backup')}
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp,.wasiti,.mirsam,.zip,application/zip"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = '';
              if (files.length > 0) void importFiles(files);
            }}
          />
        </div>
      </header>

      <main class="gallery-main">
        {working && (
          <p class="working" role="status">
            {t(working)}
          </p>
        )}
        {list === null ? (
          <p class="hint" role="status">
            {t('gallery.loading')}
          </p>
        ) : count === 0 ? (
          <div class="gallery-empty">
            <h2>{t('gallery.empty.title')}</h2>
            <p>{t('gallery.empty.body')}</p>
          </div>
        ) : (
          <ul class="art-grid" aria-label={t('gallery.title')}>
            {list.map((art) => (
              <li key={art.id} class="art-card">
                <button class="art-thumb" aria-label={t('gallery.openNamed', { name: art.name })} onClick={() => open(art.id)}>
                  {art.thumb ? <img src={art.thumb} alt="" /> : <span class="art-blank" />}
                </button>
                <div class="art-info">
                  <div class="art-text">
                    <strong dir="auto">{art.name}</strong>
                    <span>
                      <span class="ltr">{t('common.size', { width: art.width, height: art.height })}</span> · {dateFormat.format(art.modified)}
                    </span>
                  </div>
                  <button class="icon-btn" aria-label={t('gallery.actions', { name: art.name })} title={t('gallery.more')} onClick={() => setMenuFor(art)}>
                    <Icon name="more" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      {status && (
        <footer class="gallery-foot">
          <p>
            {t(status.persisted ? 'gallery.storage.persistent' : 'gallery.storage.temporary')}
            {status.usage !== null && status.quota !== null && (
              <> {t('gallery.storage.usage', { used: megabytes(status.usage), total: megabytes(status.quota) })}</>
            )}
          </p>
        </footer>
      )}

      {creating && (
        <NewCanvasDialog
          defaultName={t('gallery.defaultName', { n: count + 1 })}
          onCancel={() => setCreating(false)}
          onCreate={(name, width, height) => {
            setCreating(false);
            void create(name, width, height);
          }}
        />
      )}
      {menuFor && (
        <ArtActions
          art={menuFor}
          onClose={() => setMenuFor(null)}
          onOpen={() => open(menuFor.id)}
          onRename={(name) => {
            setMenuFor({ ...menuFor, name });
            void updateArt(menuFor.id, { name }).then(refresh);
          }}
          onDuplicate={() => {
            const source = menuFor;
            setMenuFor(null);
            void busy('gallery.working.duplicating', async () => void (await duplicateArt(source.id, t('gallery.copyName', { name: source.name }))), 'toast.createFailed');
          }}
          onExport={() => {
            const source = menuFor;
            setMenuFor(null);
            void exportOne(source);
          }}
          onDelete={() => {
            setDeleting(menuFor);
            setMenuFor(null);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={t('gallery.delete.title', { name: deleting.name })}
          body={t('gallery.delete.body')}
          confirmLabel={t('gallery.delete')}
          cancelLabel={t('common.cancel')}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            setDeleting(null);
            void busy('gallery.working.deleting', () => deleteArt(target.id), 'toast.exportFailed');
          }}
        />
      )}
      {toast && (
        <div class="toast gallery-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
