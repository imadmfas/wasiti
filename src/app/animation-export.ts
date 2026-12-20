import { frameIndices } from '../core/document/animation';
import type { DocState } from '../core/document/model';
import { zip, type ZipEntry } from '../core/format/zip';
import type { Painter } from './painter';
import { canvasBlob, pixelsCanvas, scaledCanvas, toStraight } from './picture';
import type { VideoFormat } from './recorder';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

async function frameCanvas(painter: Painter, frame: number): Promise<HTMLCanvasElement> {
  const { width, height } = painter.grid;
  return pixelsCanvas(toStraight(await painter.framePicture(frame), painter.premultiplied), width, height);
}

/** Every frame as a numbered PNG with a transparent background, in one ZIP. */
export async function exportFrames(painter: Painter, doc: DocState, onProgress: (done: number, total: number) => void): Promise<Blob> {
  await painter.idle;
  const total = frameIndices(doc).length;
  const entries: ZipEntry[] = [];
  for (let i = 0; i < total; i++) {
    const png = await canvasBlob(await frameCanvas(painter, i), 'image/png');
    entries.push({ name: `frame-${String(i + 1).padStart(3, '0')}.png`, data: new Uint8Array(await png.arrayBuffer()) });
    onProgress(i + 1, total);
  }
  return new Blob(zip(entries) as BlobPart[], { type: 'application/zip' });
}

/** Longest side of the exported video. */
const VIDEO_SIDE = 1280;
/** The animation is played this many times so short loops are not over in a blink. */
const LOOPS = 3;

/**
 * The animation as a video on white paper, at the document's frame rate.
 * Encoding runs at playback speed. Resolves to null when cancelled.
 */
export async function exportAnimation(
  painter: Painter,
  doc: DocState,
  format: VideoFormat,
  onProgress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<Blob | null> {
  await painter.idle;
  const fps = doc.animation?.fps ?? 12;
  const count = frameIndices(doc).length;
  // Frames are prepared first so encoding is not held up by reading them.
  const frames: HTMLCanvasElement[] = [];
  for (let i = 0; i < count; i++) {
    if (cancelled()) return null;
    frames.push(scaledCanvas(await frameCanvas(painter, i), VIDEO_SIDE, true, true));
    onProgress(i + 1, count * (LOOPS + 1));
  }
  const first = frames[0];
  if (!first) return null;
  const canvas = document.createElement('canvas');
  canvas.width = first.width;
  canvas.height = first.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(first, 0, 0);
  const stream = canvas.captureStream(Math.max(fps, 12));
  const recorder = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('Video recording failed'));
  });
  recorder.start(1000);
  let aborted = false;
  outer: for (let loop = 0; loop < LOOPS; loop++) {
    for (let i = 0; i < count; i++) {
      if (cancelled()) {
        aborted = true;
        break outer;
      }
      ctx.drawImage(frames[i]!, 0, 0);
      onProgress(count * (loop + 1) + i + 1, count * (LOOPS + 1));
      await sleep(1000 / fps);
    }
  }
  recorder.stop();
  await stopped;
  for (const track of stream.getTracks()) track.stop();
  return aborted ? null : new Blob(chunks, { type: format.mime.split(';')[0] });
}
