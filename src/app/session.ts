import { allLayers } from '../core/document/model';
import { fileStore } from '../storage/files';
import { frameFolder, framePath, saveArt, updateArt, type ArtMeta } from '../storage/gallery';
import type { Painter } from './painter';
import { canvasBlob, pixelsCanvas, scaledCanvas, toStraight } from './picture';

export type SaveState = 'saved' | 'pending' | 'saving' | 'error';

/** Quiet time after the last change before saving. */
const SAVE_DELAY_MS = 1200;
const THUMB_EVERY_MS = 10_000;
const THUMB_SIDE = 360;
const FRAME_SIDE = 960;
/** Beyond this many frames every second one is dropped and the pace halves. */
const MAX_FRAMES = 1200;

export interface Session {
  /** Call after any change; the save follows once drawing pauses. */
  schedule(): void;
  /** Saves now. `final` also refreshes the preview and adds a last frame. */
  flush(final?: boolean): Promise<void>;
  /** Current gallery entry, kept in step with saves. */
  readonly meta: ArtMeta;
  patchMeta(patch: Partial<ArtMeta>): Promise<void>;
  dispose(): void;
}

/**
 * Keeps one open canvas saved: changed tiles and the document go to storage
 * shortly after each change, together with a fresh preview and, when process
 * recording is on, a frame of the picture.
 */
export function createSession(initial: ArtMeta, painter: () => Painter | null, onState: (state: SaveState, meta: ArtMeta) => void): Session {
  let meta = initial;
  let timer = 0;
  let chain: Promise<void> = Promise.resolve();
  let lastThumb = 0;
  let lastFrame = 0;
  let disposed = false;

  const thinFrames = async (): Promise<void> => {
    const files = await fileStore();
    const frames = (await files.list(frameFolder(meta.id))).sort();
    await Promise.all(frames.filter((_, i) => i % 2 === 1).map((path) => files.remove(path)));
    meta = { ...meta, frames: Math.ceil(frames.length / 2), frameEvery: meta.frameEvery * 2 };
  };

  const save = async (final: boolean): Promise<void> => {
    const p = painter();
    if (!p) return;
    await p.idle;
    const changes = p.takeChanges();
    if (!changes && !final) return;
    onState('saving', meta);
    try {
      if (changes) await saveArt(meta.id, changes.doc, changes.tiles);
      const now = Date.now();
      const painted = (changes?.tiles.length ?? 0) > 0;
      const frameDue = meta.recording && painted && (final || now - lastFrame >= meta.frameEvery * 1000);
      const thumbDue = (painted || meta.thumb === null) && (final || frameDue || now - lastThumb >= THUMB_EVERY_MS);
      let patch: Partial<ArtMeta> = {};
      if (changes) patch = { modified: now, layers: allLayers(changes.doc).length, premultiplied: p.premultiplied };
      if (thumbDue || frameDue) {
        const { width, height } = p.grid;
        const full = pixelsCanvas(toStraight(await p.picture(), p.premultiplied), width, height);
        patch.thumb = scaledCanvas(full, THUMB_SIDE, true).toDataURL('image/jpeg', 0.8);
        lastThumb = now;
        if (frameDue) {
          const frame = await canvasBlob(scaledCanvas(full, FRAME_SIDE, true, true), 'image/jpeg', 0.85);
          await (await fileStore()).write(framePath(meta.id, meta.frameSeq), new Uint8Array(await frame.arrayBuffer()));
          meta = { ...meta, frames: meta.frames + 1, frameSeq: meta.frameSeq + 1 };
          lastFrame = now;
          if (meta.frames > MAX_FRAMES) await thinFrames();
          patch = { ...patch, frames: meta.frames, frameSeq: meta.frameSeq, frameEvery: meta.frameEvery };
        }
      }
      if (Object.keys(patch).length > 0) {
        meta = { ...meta, ...patch };
        await updateArt(meta.id, patch);
      }
      onState('saved', meta);
    } catch (err) {
      console.warn('Saving failed; it will be tried again.', err);
      if (changes) p.restoreChanges(changes);
      onState('error', meta);
    }
  };

  const run = (final: boolean): Promise<void> => {
    window.clearTimeout(timer);
    chain = chain.then(() => save(final));
    return chain;
  };

  return {
    get meta() {
      return meta;
    },
    schedule() {
      if (disposed) return;
      onState('pending', meta);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(false), SAVE_DELAY_MS);
    },
    flush: (final = false) => run(final),
    async patchMeta(patch) {
      meta = { ...meta, ...patch };
      await updateArt(meta.id, patch);
      onState('saved', meta);
    },
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
    },
  };
}
