import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { exportAnimation, exportFrames } from '../../app/animation-export';
import { deliver, fileName } from '../../app/export';
import type { Painter } from '../../app/painter';
import { videoFormats, type VideoFormat } from '../../app/recorder';
import { currentFrame, frameIndices } from '../../core/document/animation';
import type { AnimationSettings, DocState } from '../../core/document/model';
import { num, t, type MessageKey } from '../../i18n';
import { Scrim } from '../components/dialog';
import { Icon } from '../components/icon';

interface Props {
  doc: DocState;
  animation: AnimationSettings;
  painter: Painter;
  artName: string;
  onToast: (key: MessageKey) => void;
  onClose: () => void;
}

/** Settings of the animation, actions on the current frame, and export. */
export function AnimationPanel({ doc, animation, painter, artName, onToast, onClose }: Props): JSX.Element {
  const [working, setWorking] = useState<MessageKey | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  const frames = frameIndices(doc);
  const current = currentFrame(doc);
  const node = doc.nodes[frames[current] ?? -1];
  const set = (patch: Partial<AnimationSettings>): void => painter.setAnimation({ ...animation, ...patch });
  const formats = videoFormats();

  const run = async (label: MessageKey, task: () => Promise<void>): Promise<void> => {
    if (working) return;
    setWorking(label);
    cancelRef.current = false;
    try {
      await task();
    } catch (err) {
      console.warn('Animation export failed.', err);
      onToast('toast.exportFailed');
    } finally {
      setWorking(null);
      setProgress(null);
    }
  };
  const report = (done: number, total: number): void => setProgress({ done, total });
  const video = (format: VideoFormat): Promise<void> =>
    run('file.working.video', async () => {
      const blob = await exportAnimation(painter, doc, format, report, () => cancelRef.current);
      if (blob) await deliver(blob, fileName(artName, format.extension));
    });
  const sequence = (): Promise<void> =>
    run('anim.working.frames', async () => {
      await deliver(await exportFrames(painter, doc, report), fileName(t('anim.framesFile', { name: artName }), 'zip'));
    });

  return (
    <Scrim onDismiss={() => working === null && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={t('anim.title')}>
        <div class="sheet-head">
          <h2>{t('anim.title')}</h2>
          <button class="icon-btn" aria-label={t('common.close')} title={t('common.close')} disabled={working !== null} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class="sheet-body">
          <p class="hint">{t('anim.explain')}</p>
          <div class="row">
            <span class="row-label">{t('anim.fps')}</span>
            <span class="value ltr">{t('anim.fps.value', { value: num(animation.fps) })}</span>
          </div>
          <input
            class="range"
            type="range"
            min={1}
            max={30}
            step={1}
            value={animation.fps}
            aria-label={t('anim.fps')}
            onChange={(e) => set({ fps: Number(e.currentTarget.value) })}
          />
          <div class="row">
            <span class="row-label">{t('anim.onion')}</span>
          </div>
          <div class="segmented wide" role="group" aria-label={t('anim.onion')}>
            {([0, 1, 2] as const).map((value) => (
              <button key={value} aria-pressed={animation.onion === value} onClick={() => set({ onion: value })}>
                {t(value === 0 ? 'anim.onion.off' : value === 1 ? 'anim.onion.one' : 'anim.onion.two')}
              </button>
            ))}
          </div>
          <p class="hint">{t('anim.onion.hint')}</p>
          <div class="row">
            <span class="row-label">{t('anim.background')}</span>
            <button
              class="switch"
              role="switch"
              aria-checked={animation.background}
              aria-label={t('anim.background')}
              onClick={() => set({ background: !animation.background })}
            />
          </div>
          <p class="hint">{t('anim.background.hint')}</p>

          <h3 class="section-title">{t('anim.frameActions', { n: num(current + 1), count: num(frames.length) })}</h3>
          <div class="button-row">
            <button
              class="btn"
              disabled={working !== null}
              onClick={() => {
                if (!node) return;
                if (node.kind !== 'layer') return onToast('toast.frameGroup');
                if (!painter.duplicate(node.id, node.name)) onToast('toast.layerLimit');
              }}
            >
              {t('anim.duplicate')}
            </button>
            <button
              class="btn danger"
              disabled={working !== null || frames.length < 2}
              onClick={() => {
                if (node && !painter.remove(node.id)) onToast('toast.lastLayer');
              }}
            >
              {t('anim.delete')}
            </button>
          </div>

          <h3 class="section-title">{t('file.export')}</h3>
          <div class="button-row">
            {formats.map((format) => (
              <button key={format.extension} class="btn" disabled={working !== null} onClick={() => void video(format)}>
                {t('file.recording.export', { format: format.extension.toUpperCase() })}
              </button>
            ))}
            <button class="btn" disabled={working !== null} onClick={() => void sequence()}>
              {t('anim.exportFrames')}
            </button>
          </div>
          {formats.length === 0 && <p class="hint">{t('file.recording.unsupported')}</p>}
          <p class="hint">{t('anim.export.hint')}</p>

          <div class="button-row">
            <button
              class="btn"
              disabled={working !== null}
              onClick={() => {
                painter.setAnimation(null);
                onClose();
              }}
            >
              {t('anim.off')}
            </button>
          </div>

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
