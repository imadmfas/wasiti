import { clamp } from '../math/curve';
import { createRandom } from '../math/random';
import type { GrainId, ShapeId } from './types';

/**
 * Original, procedurally generated brush artwork: dab shapes and grain
 * textures, as 8-bit coverage maps. Everything here is computed from fixed
 * seeds, so the look of a brush is the same on every device.
 */

export const SHAPE_SIZE = 128;
export const GRAIN_SIZE = 256;

export type TextureShapeId = Exclude<ShapeId, 'round'>;
export const TEXTURE_SHAPES: readonly TextureShapeId[] = ['flat', 'chalk', 'bristle', 'speckle'];
export type TextureGrainId = Exclude<GrainId, 'none'>;
export const TEXTURE_GRAINS: readonly TextureGrainId[] = ['paper', 'canvas', 'speckle'];

const smooth = (t: number): number => t * t * (3 - 2 * t);
const smoothstep = (a: number, b: number, x: number): number => smooth(clamp((x - a) / (b - a), 0, 1));

/** Value noise that repeats every `period` cells, so textures tile seamlessly. */
function tileableNoise(period: number, seed: number): (x: number, y: number) => number {
  const random = createRandom(seed);
  const lattice = new Float32Array(period * period);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const at = (ix: number, iy: number): number =>
    lattice[(((iy % period) + period) % period) * period + (((ix % period) + period) % period)]!;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smooth(x - ix);
    const fy = smooth(y - iy);
    const top = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
    const bottom = at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

function toBytes(size: number, value: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) out[y * size + x] = Math.round(clamp(value(x, y), 0, 1) * 255);
  }
  return out;
}

/** Round dab with the given edge hardness; used by the Canvas 2D backend. */
export function roundShape(hardness: number, size = SHAPE_SIZE): Uint8Array {
  const r = size / 2;
  const inner = Math.min(clamp(hardness, 0, 1), 1 - 2 / size);
  return toBytes(size, (x, y) => 1 - smoothstep(inner, 1, Math.hypot(x + 0.5 - r, y + 0.5 - r) / r));
}

function dots(count: number, minRadius: number, maxRadius: number, seed: number): Uint8Array {
  const random = createRandom(seed);
  const size = SHAPE_SIZE;
  const field = new Float32Array(size * size);
  for (let i = 0; i < count; i++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * 0.86;
    const radius = (minRadius + (maxRadius - minRadius) * random()) * size;
    const cx = (0.5 + Math.cos(angle) * distance * 0.5) * size;
    const cy = (0.5 + Math.sin(angle) * distance * 0.5) * size;
    const strength = 0.55 + 0.45 * random();
    const x0 = Math.max(0, Math.floor(cx - radius - 1));
    const x1 = Math.min(size - 1, Math.ceil(cx + radius + 1));
    const y0 = Math.max(0, Math.floor(cy - radius - 1));
    const y1 = Math.min(size - 1, Math.ceil(cy + radius + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const v = (1 - smoothstep(radius - 1.2, radius, Math.hypot(x + 0.5 - cx, y + 0.5 - cy))) * strength;
        const i2 = y * size + x;
        if (v > field[i2]!) field[i2] = v;
      }
    }
  }
  return toBytes(size, (x, y) => field[y * size + x]!);
}

export function makeShape(id: TextureShapeId): Uint8Array {
  const size = SHAPE_SIZE;
  const r = size / 2;
  if (id === 'flat') {
    // A cut nib: straight sides with slightly worn ends.
    const noise = tileableNoise(16, 11);
    return toBytes(size, (x, y) => {
      const u = Math.abs(x + 0.5 - r) / r;
      const v = Math.abs(y + 0.5 - r) / r;
      const wear = 0.05 * noise((y / size) * 16, 3.3);
      return (1 - smoothstep(0.93 - wear, 0.99 - wear, u)) * (1 - smoothstep(0.9, 0.99, v));
    });
  }
  if (id === 'chalk') {
    const coarse = tileableNoise(8, 21);
    const fine = tileableNoise(32, 22);
    return toBytes(size, (x, y) => {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r) / r;
      const edge = 0.78 + 0.2 * coarse((x / size) * 8, (y / size) * 8);
      const body = 1 - smoothstep(edge - 0.08, edge, d);
      const pits = smoothstep(0.28, 0.5, fine((x / size) * 32, (y / size) * 32));
      return body * (0.35 + 0.65 * pits);
    });
  }
  if (id === 'bristle') return dots(46, 0.03, 0.075, 31);
  return dots(22, 0.012, 0.035, 41);
}

export function makeGrain(id: TextureGrainId): Uint8Array {
  const size = GRAIN_SIZE;
  if (id === 'paper') {
    const a = tileableNoise(32, 51);
    const b = tileableNoise(64, 52);
    const c = tileableNoise(128, 53);
    return toBytes(size, (x, y) => {
      const v = 0.5 * a(x / 8, y / 8) + 0.3 * b(x / 4, y / 4) + 0.2 * c(x / 2, y / 2);
      return smoothstep(0.3, 0.68, v);
    });
  }
  if (id === 'canvas') {
    const n = tileableNoise(64, 61);
    return toBytes(size, (x, y) => {
      const period = (Math.PI * 2 * 32) / size;
      const warp = Math.abs(Math.sin(x * period)) * 0.5 + 0.5 * (Math.sin(y * period * 0.5) > 0 ? 1 : 0.55);
      const weft = Math.abs(Math.sin(y * period)) * 0.5 + 0.5 * (Math.sin(x * period * 0.5) > 0 ? 0.55 : 1);
      return smoothstep(0.25, 0.85, 0.5 * (warp + weft) * (0.8 + 0.4 * n(x / 4, y / 4)));
    });
  }
  const n = tileableNoise(128, 71);
  const m = tileableNoise(16, 72);
  return toBytes(size, (x, y) => smoothstep(0.52, 0.66, 0.75 * n(x / 2, y / 2) + 0.25 * m(x / 16, y / 16)));
}

export interface BrushAssets {
  shapes: Record<TextureShapeId, Uint8Array>;
  grains: Record<TextureGrainId, Uint8Array>;
}

let cached: BrushAssets | null = null;

/** Generates all shape and grain bitmaps once. */
export function brushAssets(): BrushAssets {
  cached ??= {
    shapes: Object.fromEntries(TEXTURE_SHAPES.map((id) => [id, makeShape(id)])) as BrushAssets['shapes'],
    grains: Object.fromEntries(TEXTURE_GRAINS.map((id) => [id, makeGrain(id)])) as BrushAssets['grains'],
  };
  return cached;
}
