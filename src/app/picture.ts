import { fitWithin, unpremultiply } from '../core/export/pixels';

/** Turns a picture read from the renderer into straight RGBA, in place. */
export function toStraight(pixels: Uint8Array, premultiplied: boolean): Uint8ClampedArray {
  const view = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  if (premultiplied) unpremultiply(view);
  return view;
}

/** A canvas holding straight RGBA pixels at their own size. */
export function pixelsCanvas(pixels: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return canvas;
}

/** A copy of `source` no larger than `maxSide`, optionally on white paper. Sides are kept even for video. */
export function scaledCanvas(source: HTMLCanvasElement, maxSide: number, paper: boolean, even = false): HTMLCanvasElement {
  let { width, height } = fitWithin(source.width, source.height, maxSide);
  if (even) {
    width -= width % 2;
    height -= height % 2;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, width);
  canvas.height = Math.max(2, height);
  const ctx = canvas.getContext('2d')!;
  if (paper) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image encoding failed'))), type, quality);
  });
