import type { Rgb } from '../core/brush/types';
import { refitQuad, textScale, type TextSource } from '../core/document/text';
import { quadBounds, rectQuad } from '../core/transform/homography';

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
function setText(text: string, style: TextStyle): HTMLCanvasElement | null {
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
  return canvas;
}

export function rasterizeText(text: string, style: TextStyle): TextImage | null {
  const canvas = setText(text, style);
  const ctx = canvas?.getContext('2d', { willReadFrequently: true });
  if (!canvas || !ctx) return null;
  const { width, height } = canvas;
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

const titleOf = (text: string): string => text.trim().replace(/\s+/g, ' ');

/** A short version of the text, for the layer's name. */
export function textTitle(text: string): string {
  const title = titleOf(text);
  return title.length > 18 ? `${title.slice(0, 18)}…` : title;
}

export interface PlacedText {
  pixels: Uint8Array;
  box: { x: number; y: number; w: number; h: number };
  source: TextSource;
}

/** New text, set upright and centred on a point of the paper. */
export function newTextOnDocument(content: string, style: TextStyle, docWidth: number, docHeight: number, cx: number, cy: number): PlacedText | null {
  const image = rasterizeText(content, style);
  if (!image) return null;
  const placed = placeOnDocument(image, docWidth, docHeight, cx, cy);
  const source: TextSource = {
    content,
    size: style.size,
    weight: style.weight,
    align: style.align,
    color: [style.color[0], style.color[1], style.color[2]],
    w: image.width,
    h: image.height,
    quad: rectQuad(placed.box.x, placed.box.y, image.width, image.height),
  };
  return { ...placed, source };
}

/**
 * Retyped text, set where the text it replaces stood: same centre, turn and
 * scaling. The letters are drawn at their final size, so text that had been
 * enlarged comes out sharp again.
 */
export function retypedTextOnDocument(content: string, style: TextStyle, previous: TextSource, docWidth: number, docHeight: number): PlacedText | null {
  const base = setText(content, style);
  if (!base) return null;
  const quad = refitQuad(previous, base.width, base.height);
  const source: TextSource = {
    content,
    size: style.size,
    weight: style.weight,
    align: style.align,
    color: [style.color[0], style.color[1], style.color[2]],
    w: base.width,
    h: base.height,
    quad,
  };
  // Draw the letters at the size they will have on the paper, within what a canvas can hold.
  const wanted = textScale(source);
  const room = MAX_SIDE / Math.max(base.width, base.height);
  const k = Math.max(0.25, Math.min(wanted, room));
  const sharp = Math.abs(k - 1) < 0.02 ? base : (setText(content, { ...style, size: style.size * k }) ?? base);
  const sheet = document.createElement('canvas');
  sheet.width = docWidth;
  sheet.height = docHeight;
  const ctx = sheet.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const [a, b, , d] = quad;
  ctx.setTransform((b.x - a.x) / sharp.width, (b.y - a.y) / sharp.width, (d.x - a.x) / sharp.height, (d.y - a.y) / sharp.height, a.x, a.y);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sharp, 0, 0);
  const bounds = quadBounds(quad);
  const x = Math.max(0, Math.floor(bounds.x0) - 1);
  const y = Math.max(0, Math.floor(bounds.y0) - 1);
  const w = Math.min(docWidth, Math.ceil(bounds.x1) + 1) - x;
  const h = Math.min(docHeight, Math.ceil(bounds.y1) + 1) - y;
  const pixels = new Uint8Array(docWidth * docHeight * 4);
  if (w <= 0 || h <= 0) return { pixels, box: { x: 0, y: 0, w: 1, h: 1 }, source };
  const data = ctx.getImageData(x, y, w, h).data;
  for (let row = 0; row < h; row++) {
    const to = ((y + row) * docWidth + x) * 4;
    for (let i = 0; i < w * 4; i += 4) {
      const from = row * w * 4 + i;
      const alpha = data[from + 3]! / 255;
      pixels[to + i] = Math.round(data[from]! * alpha);
      pixels[to + i + 1] = Math.round(data[from + 1]! * alpha);
      pixels[to + i + 2] = Math.round(data[from + 2]! * alpha);
      pixels[to + i + 3] = data[from + 3]!;
    }
  }
  return { pixels, box: { x, y, w, h }, source };
}
