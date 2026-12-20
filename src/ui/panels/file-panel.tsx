import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { deliver, exportImage, exportPsd, fileName } from '../../app/export';
import type { Painter } from '../../app/painter';
import { clearFrames, exportVideo, videoFormats, type VideoFormat } from '../../app/recorder';
import type { SaveState, Session } from '../../app/session';
import type { DocState } from '../../core/document/model';
import { num, t, type MessageKey } from '../../i18n';
import { exportArt, NATIVE_EXTENSION, type ArtMeta } from '../../storage/gallery';
import { settings } from '../../storage/settings';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';
import { Toggle } from './settings-panel';

const SAVE_TEXT: Record<SaveState, MessageKey> = {
  saved: 'file.state.saved',
  pending: 'file.state.pending',
  saving: 'file.state.saving',
  error: 'file.state.error',
};

interface Props {
  art: ArtMeta;
  saveState: SaveState;
  painter: Painter;
  doc: DocState;
  session: Session;
  /** A transform is open; exports wait until it is applied or cancelled. */
  busy: boolean;
  onGallery: () => void;
  onInsertImage: (file: File) => void;
  onResize: () => void;
  onToast: (key: MessageKey) => void;
  onClose: () => void;
}

/** The open canvas as a file: its name, saving, importing, exporting and the process recording. */
export function FilePanel(props: Props): JSX.Element {
  const { art, painter, session, onToast } = props;
  const [working, setWorking] = useState<MessageKey | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const formats = videoFormats();
  const locked = working !== null || props.busy;

  const run = async (label: MessageKey, task: () => Promise<void>): Promise<void> => {
    if (locked) return;
    setWorking(label);
    try {
      await task();
    } catch (err) {
      console.warn('Export failed.', err);
      onToast('toast.exportFailed');
    } finally {
      setWorking(null);
      setProgress(null);
    }
  };

  const image = (type: 'png' | 'jpeg'): Promise<void> =>
    run('file.working.image', async () => {
      const blob = await exportImage(painter, type, settings.value.exportTransparent);
      await deliver(blob, fileName(art.name, type === 'png' ? 'png' : 'jpg'));
    });

  const psd = (): Promise<void> =>
    run('file.working.psd', async () => {
      await deliver(await exportPsd(painter, props.doc), fileName(art.name, 'psd'));
    });

  const native = (): Promise<void> =>
    run('file.working.native', async () => {
      await session.flush(true);
      const chunks = await exportArt(art.id);
      if (!chunks) throw new Error('Nothing saved yet');
      await deliver(new Blob(chunks as BlobPart[], { type: 'application/zip' }), fileName(art.name, NATIVE_EXTENSION));
    });

  const video = (format: VideoFormat): Promise<void> =>
    run('file.working.video', async () => {
      await session.flush(true);
      cancelRef.current = false;
      const blob = await exportVideo(art.id, format, (done, total) => setProgress({ done, total }), () => cancelRef.current);
      if (blob) await deliver(blob, fileName(art.name, format.extension));
    });

  const dropRecording = (): Promise<void> =>
    run('file.working.clearing', async () => {
      await clearFrames(art.id);
      await session.patchMeta({ frames: 0, frameEvery: 4 });
    });

  const seconds = Math.max(1, Math.round(art.frames / 12));
  return (
    <Scrim onDismiss={() => working === null && props.onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('file.title')}>
        <div class="sheet-head">
          <h2>{t('file.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} disabled={working !== null} onClick={props.onClose}>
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
                if (name && name !== art.name) void session.patchMeta({ name });
                else e.currentTarget.value = art.name;
              }}
            />
          </label>
          <p class="hint" role="status">
            <span class="ltr">{t('common.size', { width: art.width, height: art.height })}</span> {t('unit.pixels')} · {t(SAVE_TEXT[props.saveState])}
          </p>
          <div class="button-row">
            <button class="btn primary" disabled={working !== null} onClick={props.onGallery}>
              {t('file.gallery')}
            </button>
            <button class="btn" disabled={locked} onClick={() => picker.current?.click()}>
              {t('file.insert')}
            </button>
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) props.onInsertImage(file);
              }}
            />
          </div>

          <h3 class="section-title">{t('file.canvas')}</h3>
          <div class="button-row">
            <button class="btn" disabled={locked} onClick={props.onResize}>
              {t('file.resize')}
            </button>
          </div>
          <div class="row">
            <span class="row-label">{t('file.animation')}</span>
            <button
              class="switch"
              role="switch"
              aria-checked={Boolean(props.doc.animation)}
              aria-label={t('file.animation')}
              disabled={locked}
              onClick={() => painter.setAnimation(props.doc.animation ? null : { fps: 12, onion: 1, background: false })}
            />
          </div>
          <p class="hint">{t('file.animation.hint')}</p>

          <h3 class="section-title">{t('file.export')}</h3>
          <div class="button-row">
            <button class="btn" disabled={locked} onClick={() => void image('png')}>
              <span class="ltr">PNG</span>
            </button>
            <button class="btn" disabled={locked} onClick={() => void image('jpeg')}>
              <span class="ltr">JPG</span>
            </button>
            <button class="btn" disabled={locked} onClick={() => void psd()}>
              <span class="ltr">PSD</span>
            </button>
            <button class="btn" disabled={locked} onClick={() => void native()}>
              {t('file.export.native')}
            </button>
          </div>
          <Toggle setting="exportTransparent" label="file.export.transparent" hint="file.export.hint" />

          <h3 class="section-title">{t('file.recording')}</h3>
          <div class="row">
            <span class="row-label">{t('file.recording.on')}</span>
            <button
              class="switch"
              role="switch"
              aria-checked={art.recording}
              aria-label={t('file.recording.on')}
              onClick={() => void session.patchMeta({ recording: !art.recording })}
            />
          </div>
          <p class="hint">
            {art.frames > 0 ? t('file.recording.count', { frames: num(art.frames), seconds: num(seconds) }) : t('file.recording.empty')}
          </p>
          {formats.length === 0 ? (
            <p class="hint">{t('file.recording.unsupported')}</p>
          ) : (
            <div class="button-row">
              {formats.map((format) => (
                <button key={format.extension} class="btn" disabled={locked || art.frames === 0} onClick={() => void video(format)}>
                  {t('file.recording.export', { format: format.extension.toUpperCase() })}
                </button>
              ))}
              <button class="btn" disabled={locked || art.frames === 0} onClick={() => void dropRecording()}>
                {t('file.recording.clear')}
              </button>
            </div>
          )}
          <p class="hint">{t('file.recording.hint')}</p>

          {working && (
            <div class="working" role="status">
              <span>
                {t(working)}
                {progress && (
                  <>
                    {' '}
                    <span class="ltr">{t('file.progress', { done: num(progress.done), total: num(progress.total) })}</span>
                  </>
                )}
              </span>
              {working === 'file.working.video' && (
                <button class="btn" onClick={() => (cancelRef.current = true)}>
                  {t('common.cancel')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Scrim>
  );
}
