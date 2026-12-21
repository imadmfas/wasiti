import { dabSpacing, makeStamp } from '../core/brush/dynamics';
import { brushAssets } from '../core/brush/shapes';
import { StampSpacer } from '../core/brush/spacing';
import type { BrushDef, Stamp, StrokeSample } from '../core/brush/types';
import { unpremultiply } from '../core/export/pixels';
import { clamp } from '../core/math/curve';
import { createRandom } from '../core/math/random';
import { createRenderer } from '../render/create';
import type { Renderer } from '../render/renderer';

export const PREVIEW_WIDTH = 300;
export const PREVIEW_HEIGHT = 76;
const SURFACE = 'preview';
/** Samples are drawn at the screen's pixel density (up to 3x) so they stay smooth when shown. */
const DENSITY = Math.max(1, Math.min(3, Math.ceil(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)));
const WIDTH = PREVIEW_WIDTH * DENSITY;
const HEIGHT = PREVIEW_HEIGHT * DENSITY;

let renderer: Renderer | null = null;
let chain: Promise<unknown> = Promise.resolve();
const cache = new Map<string, string>();

function ensure(): Renderer {
  if (!renderer) {
    // A small private canvas with the real stamping code, so the sample shows what the brush will do.
    renderer = createRenderer(
      () => document.createElement('canvas'),
      { docWidth: WIDTH, docHeight: HEIGHT, tileSize: 256, assets: brushAssets() },
      'canvas2d',
    );
    renderer.createSurface(SURFACE);
  }
  return renderer;
}

/** A wave drawn with rising then falling pressure: shows taper, texture and spacing at once. */
function sampleStroke(brush: BrushDef): Stamp[] {
  // Large brushes are shown smaller so the stroke fits; small ones at their own size.
  const size = clamp(brush.size, 3, 30) * DENSITY;
  const spacer = new StampSpacer((s) => dabSpacing(s, brush, size));
  const random = createRandom(5);
  const paint = { r: 0, g: 0, b: 0, amount: clamp(brush.wetLoad, 0.5, 1) };
  const vertices: StrokeSample[] = [];
  const margin = 22 * DENSITY;
  const steps = 128;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    vertices.push({
      x: margin + u * (WIDTH - margin * 2),
      y: HEIGHT / 2 + Math.sin(u * Math.PI * 2) * 15 * DENSITY,
      pressure: 0.08 + 0.92 * Math.sin(u * Math.PI),
      tilt: 0.5,
      azimuth: -Math.PI / 3,
      velocity: 0.4,
      direction: 0,
      t: i * 8,
    });
  }
  const stamps: Stamp[] = [];
  const emit = (s: StrokeSample): void => void stamps.push(makeStamp(s, brush, size, paint, random));
  spacer.feed(vertices, emit);
  spacer.finish(emit);
  return stamps;
}

async function draw(brush: BrushDef): Promise<string> {
  const r = ensure();
  r.clearSurface(SURFACE);
  r.beginStroke({
    target: SURFACE,
    mode: 'paint',
    alphaLock: false,
    opacity: 1,
    shape: brush.shape,
    hardness: brush.hardness,
    grain: brush.grain,
    grainScale: brush.grainScale * DENSITY,
    grainStrength: brush.grainStrength,
  });
  r.addStamps(sampleStroke(brush));
  r.commitStroke();
  const pixels = await r.readSurface(SURFACE);
  if (r.premultipliedTiles) unpremultiply(pixels);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength) as Uint8ClampedArray<ArrayBuffer>;
  canvas.getContext('2d')!.putImageData(new ImageData(data, WIDTH, HEIGHT), 0, 0);
  return canvas.toDataURL('image/png');
}

/** A sample stroke of the brush as a transparent PNG data URL (black ink). Results are remembered. */
export function brushPreview(brush: BrushDef): Promise<string> {
  const key = JSON.stringify({ ...brush, id: '' });
  const known = cache.get(key);
  if (known) return Promise.resolve(known);
  const next = chain.then(async () => {
    const url = cache.get(key) ?? (await draw(brush));
    if (cache.size > 200) cache.clear();
    cache.set(key, url);
    return url;
  });
  chain = next.catch(() => undefined);
  return next;
}
