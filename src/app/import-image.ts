import { fitWithin, premultiply } from '../core/export/pixels';
import { extractTile, isBlank, TileGrid, TILE_SIZE } from '../core/tiles/tile-grid';
import type { StoredTile } from '../storage/gallery';

export interface DecodedImage {
  /** Straight RGBA. */
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Decodes a PNG, JPEG or WebP file, scaled down if needed to fit within `maxSide`. Throws when it is not an image. */
export async function decodeImage(file: Blob, maxSide: number): Promise<DecodedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    return { pixels: ctx.getImageData(0, 0, width, height).data, width, height };
  } finally {
    bitmap.close();
  }
}

/** Cuts an image into premultiplied tiles for the first layer of a new canvas. */
export function imageTiles(image: DecodedImage, surface: string): StoredTile[] {
  const pixels = new Uint8Array(image.pixels.buffer, image.pixels.byteOffset, image.pixels.byteLength);
  premultiply(pixels);
  const grid = new TileGrid(image.width, image.height, TILE_SIZE);
  const block = { x: 0, y: 0, w: image.width, h: image.height };
  const out: StoredTile[] = [];
  for (let index = 0; index < grid.count; index++) {
    const tile = extractTile(pixels, block, grid.rect(index));
    if (!isBlank(tile)) out.push({ surface, index, pixels: tile });
  }
  return out;
}

/**
 * Places an image on an empty document-sized premultiplied buffer, centred
 * and scaled down to fit. Returns the buffer and the box the image covers.
 */
export async function imageOnDocument(
  file: Blob,
  docWidth: number,
  docHeight: number,
): Promise<{ pixels: Uint8Array; box: { x: number; y: number; w: number; h: number } }> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, docWidth / bitmap.width, docHeight / bitmap.height);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const x = Math.round((docWidth - w) / 2);
    const y = Math.round((docHeight - h) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = docWidth;
    canvas.height = docHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, w, h);
    const data = ctx.getImageData(0, 0, docWidth, docHeight).data;
    const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    premultiply(pixels);
    return { pixels, box: { x, y, w, h } };
  } finally {
    bitmap.close();
  }
}
