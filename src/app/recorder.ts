import { fileStore } from '../storage/files';
import { frameFolder } from '../storage/gallery';

export interface VideoFormat {
  mime: string;
  extension: 'mp4' | 'webm';
}

const CANDIDATES: VideoFormat[] = [
  { mime: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
  { mime: 'video/mp4', extension: 'mp4' },
  { mime: 'video/webm;codecs=vp9', extension: 'webm' },
  { mime: 'video/webm;codecs=vp8', extension: 'webm' },
  { mime: 'video/webm', extension: 'webm' },
];

/** Video formats this device can record, one per file type, best first. */
export function videoFormats(): VideoFormat[] {
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return [];
  const out: VideoFormat[] = [];
  for (const candidate of CANDIDATES) {
    if (out.some((f) => f.extension === candidate.extension)) continue;
    try {
      if (MediaRecorder.isTypeSupported(candidate.mime)) out.push(candidate);
    } catch {
      // Not supported.
    }
  }
  return out;
}

/** Frames shown per second of video. */
const FPS = 12;
/** The finished picture is held this long at the end. */
const HOLD_MS = 1500;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Removes every recorded frame of a canvas. */
export async function clearFrames(artId: string): Promise<void> {
  await (await fileStore()).removeTree(frameFolder(artId));
}

/**
 * Plays the recorded frames into a video file. Encoding runs at playback
 * speed, so it takes as long as the video lasts. Resolves to null when there
 * are no frames or the export was cancelled.
 */
export async function exportVideo(
  artId: string,
  format: VideoFormat,
  onProgress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<Blob | null> {
  const files = await fileStore();
  const paths = (await files.list(frameFolder(artId))).sort();
  if (paths.length === 0) return null;
  const load = async (path: string): Promise<ImageBitmap | null> => {
    const data = await files.read(path);
    if (!data) return null;
    try {
      return await createImageBitmap(new Blob([data as BlobPart], { type: 'image/jpeg' }));
    } catch {
      return null;
    }
  };
  let first: ImageBitmap | null = null;
  for (const path of paths) {
    first = await load(path);
    if (first) break;
  }
  if (!first) return null;
  const canvas = document.createElement('canvas');
  canvas.width = first.width - (first.width % 2);
  canvas.height = first.height - (first.height % 2);
  const ctx = canvas.getContext('2d')!;
  const draw = (frame: ImageBitmap): void => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
  };
  draw(first);
  first.close();

  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: 6_000_000 });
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
  for (let i = 0; i < paths.length; i++) {
    if (cancelled()) {
      aborted = true;
      break;
    }
    const frame = await load(paths[i]!);
    if (frame) {
      draw(frame);
      frame.close();
    }
    onProgress(i + 1, paths.length);
    await sleep(1000 / FPS);
  }
  if (!aborted) await sleep(HOLD_MS);
  recorder.stop();
  await stopped;
  for (const track of stream.getTracks()) track.stop();
  return aborted ? null : new Blob(chunks, { type: format.mime.split(';')[0] });
}
