import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Painter } from '../../app/painter';
import { currentFrame, frameIndices } from '../../core/document/animation';
import type { DocState } from '../../core/document/model';
import { num, t } from '../../i18n';
import { Icon } from './icon';

interface Props {
  doc: DocState;
  painter: Painter;
  playing: boolean;
  /** Frame on show while playing. */
  playhead: number;
  onPlay: (playing: boolean) => void;
  onAdd: () => void;
  onMore: () => void;
}

/** The frames of an animation in order, with play, add and more. */
export function Timeline({ doc, painter, playing, playhead, onPlay, onAdd, onMore }: Props): JSX.Element {
  const count = frameIndices(doc).length;
  const current = playing ? playhead : currentFrame(doc);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, count]);
  return (
    <nav class="timeline" aria-label={t('anim.timeline')}>
      <button
        class="icon-btn"
        aria-label={t(playing ? 'anim.pause' : 'anim.play')}
        title={t(playing ? 'anim.pause' : 'anim.play')}
        aria-pressed={playing}
        disabled={count < 2}
        onClick={() => onPlay(!playing)}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <div ref={strip} class="frames ltr" role="listbox" aria-label={t('anim.frames', { count: num(count) })}>
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            class="frame"
            role="option"
            aria-selected={i === current}
            aria-current={i === current}
            aria-label={t('anim.frame', { n: num(i + 1) })}
            disabled={playing}
            onClick={() => painter.selectFrame(i)}
          >
            {num(i + 1)}
          </button>
        ))}
      </div>
      <button class="icon-btn" aria-label={t('anim.add')} title={t('anim.add')} disabled={playing} onClick={onAdd}>
        <Icon name="plus" />
      </button>
      <button class="icon-btn" aria-label={t('anim.more')} title={t('anim.more')} disabled={playing} onClick={onMore}>
        <Icon name="more" />
      </button>
    </nav>
  );
}
