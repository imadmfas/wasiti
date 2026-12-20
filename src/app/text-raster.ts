import type { Rgb } from '../core/brush/types';

export interface TextStyle {
  /** Text height in document pixels. */
  size: number;
  weight: number;
  align: 'right' | 'center' | 'left';
  color: Rgb;
}

export interface TextImage {
  /** Premultiplied RGBA. */
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
}

/** The interface typeface: it carries both Arabic and Latin, so mixed text sets well. */
const FAMILY = "'Plex Arabic', sans-serif";
/** Arabic needs generous leading for marks above and below the line. */
const LEADING = 1.7;
const MAX_SIDE = 4096;

const font = (style: TextStyle): string => `${style.weight} ${style.size}px ${FAMILY}`;

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** Makes sure the chosen weight is loaded before it is measured or drawn. */
export async function prepareTextFont(style: TextStyle, text: string): Promise<void> {
  try {
    await document.fonts.load(font(style), text || '\u0627');
  } catch {
    // Drawing falls back to the system typeface.
  }
}

/**
 * Sets text into an image just large enough to hold it. Each line takes its
 * direction from its own content; `align` places lines within the block.
 * Returns null for empty text.
 */
export function rasterizeText(text: string, style: TextStyle): TextImage | null {
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  if (lines.length === 0) return null;
  const canvas = document.createElement('canvas');
  const measure = canvas.getContext('2d');
  if (!measure) return null;
  measure.font = font(style);
  const pad = Math.ceil(style.size * 0.35);
  const lineHeight = Math.ceil(style.size * LEADING);
  let widest = 1;
  for (const line of lines) widest = Math.max(widest, Math.ceil(measure.measureText(line).width));
  const width = Math.min(MAX_SIDE, widest + pad * 2);
  const height = Math.min(MAX_SIDE, lineHeight * lines.length + pad * 2);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.font = font(style);
  ctx.textBaseline = 'middle';
  ctx.textAlign = style.align;
  ctx.fillStyle = `rgb(${style.color.map((c) => Math.round(c * 255)).join(',')})`;
  const x = style.align === 'right' ? width - pad : style.align === 'left' ? pad : width / 2;
  lines.forEach((line, i) => {
    ctx.direction = RTL.test(line) ? 'rtl' : 'ltr';
    ctx.fillText(line, x, pad + lineHeight * (i + 0.5));
  });
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    data[i] = Math.round(data[i]! * a);
    data[i + 1] = Math.round(data[i + 1]! * a);
    data[i + 2] = Math.round(data[i + 2]! * a);
  }
  return { pixels: data, width, height };
}

/**
 * Places an image on an empty document-sized buffer, centred on a point and
 * kept inside the paper. Returns the buffer and the box the image covers.
 */
export function placeOnDocument(
  image: TextImage,
  docWidth: number,
  docHeight: number,
  cx: number,
  cy: number,
): { pixels: Uint8Array; box: { x: number; y: number; w: number; h: number } } {
  const w = Math.min(image.width, docWidth);
  const h = Math.min(image.height, docHeight);
  const x = Math.round(Math.max(0, Math.min(docWidth - w, cx - w / 2)));
  const y = Math.round(Math.max(0, Math.min(docHeight - h, cy - h / 2)));
  const pixels = new Uint8Array(docWidth * docHeight * 4);
  for (let row = 0; row < h; row++) {
    const from = row * image.width * 4;
    pixels.set(image.pixels.subarray(from, from + w * 4), ((y + row) * docWidth + x) * 4);
  }
  return { pixels, box: { x, y, w, h } };
}
