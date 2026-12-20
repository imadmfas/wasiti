import type { BlendMode } from '../document/model';

/**
 * Writes a layered Photoshop document (8-bit RGB). Layer names, opacity,
 * visibility, blend modes, clipping, transparency lock, masks and groups are
 * carried over; channel data is PackBits-compressed.
 */

export interface PsdPixels {
  /** Straight (not premultiplied) RGBA, `w * h * 4` bytes. */
  data: Uint8Array;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PsdMask {
  /** One byte per pixel, 255 = layer shows, 0 = hidden. Outside the rectangle the layer shows. */
  data: Uint8Array;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
}

interface PsdBase {
  name: string;
  visible: boolean;
  /** 0..1 */
  opacity: number;
  blend: BlendMode;
}

export interface PsdLayer extends PsdBase {
  kind: 'layer';
  clip: boolean;
  alphaLock: boolean;
  /** Called once; return null for an empty layer. */
  read: () => PsdPixels | null;
  readMask?: () => PsdMask | null;
}

export interface PsdGroup extends PsdBase {
  kind: 'group';
  open: boolean;
  children: PsdLayer[];
}

const BLEND_KEYS: Record<BlendMode, string> = {
  normal: 'norm',
  multiply: 'mul ',
  screen: 'scrn',
  overlay: 'over',
  'soft-light': 'sLit',
  add: 'lddg',
  darken: 'dark',
  lighten: 'lite',
  color: 'colr',
  luminosity: 'lum ',
};

/** PackBits run-length encoding of one row. */
export function packBits(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = row.length;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 2) {
      out.push(257 - run, row[i]!);
      i += run;
      continue;
    }
    const start = i;
    i++;
    while (i < n && i - start < 128) {
      // Stop the literal where a run of three begins; shorter runs cost more to break out.
      if (i + 2 < n && row[i] === row[i + 1] && row[i] === row[i + 2]) break;
      i++;
    }
    out.push(i - start - 1);
    for (let k = start; k < i; k++) out.push(row[k]!);
  }
  return Uint8Array.from(out);
}

/** Inverse of `packBits`, for tests and checks. */
export function unpackBits(packed: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let o = 0;
  let i = 0;
  while (i < packed.length && o < length) {
    const n = packed[i++]!;
    if (n < 128) {
      out.set(packed.subarray(i, i + n + 1), o);
      i += n + 1;
      o += n + 1;
    } else if (n > 128) {
      out.fill(packed[i++]!, o, o + 257 - n);
      o += 257 - n;
    }
  }
  return out;
}

class Writer {
  readonly chunks: Uint8Array[] = [];
  length = 0;
  bytes(data: Uint8Array): void {
    this.chunks.push(data);
    this.length += data.length;
  }
  private fixed(size: number, write: (v: DataView) => void): void {
    const view = new DataView(new ArrayBuffer(size));
    write(view);
    this.bytes(new Uint8Array(view.buffer));
  }
  u8(v: number): void {
    this.fixed(1, (d) => d.setUint8(0, v));
  }
  u16(v: number): void {
    this.fixed(2, (d) => d.setUint16(0, v));
  }
  i16(v: number): void {
    this.fixed(2, (d) => d.setInt16(0, v));
  }
  u32(v: number): void {
    this.fixed(4, (d) => d.setUint32(0, v));
  }
  i32(v: number): void {
    this.fixed(4, (d) => d.setInt32(0, v));
  }
  ascii(text: string): void {
    this.bytes(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  }
  zeros(count: number): void {
    if (count > 0) this.bytes(new Uint8Array(count));
  }
}

/** One plane of a w x h image, RLE-compressed with its row table: the PSD channel payload. */
function encodePlane(plane: (row: number) => Uint8Array, w: number, h: number): Uint8Array {
  if (w === 0 || h === 0) return Uint8Array.of(0, 1);
  const rows: Uint8Array[] = [];
  let total = 0;
  for (let y = 0; y < h; y++) {
    const packed = packBits(plane(y));
    rows.push(packed);
    total += packed.length;
  }
  const out = new Uint8Array(2 + h * 2 + total);
  const view = new DataView(out.buffer);
  view.setUint16(0, 1);
  let at = 2 + h * 2;
  rows.forEach((row, y) => {
    view.setUint16(2 + y * 2, row.length);
    out.set(row, at);
    at += row.length;
  });
  return out;
}

function channelOf(pixels: PsdPixels, channel: number): Uint8Array {
  const row = new Uint8Array(pixels.w);
  return encodePlane(
    (y) => {
      let p = y * pixels.w * 4 + channel;
      for (let x = 0; x < pixels.w; x++, p += 4) row[x] = pixels.data[p]!;
      return row;
    },
    pixels.w,
    pixels.h,
  );
}

interface LayerRecord {
  rect: { x: number; y: number; w: number; h: number };
  channels: Array<{ id: number; data: Uint8Array }>;
  blend: string;
  opacity: number;
  clip: boolean;
  flags: number;
  mask: PsdMask | null;
  name: string;
  /** Section divider type for group markers (lsct), or 0. */
  section: number;
}

const EMPTY = { x: 0, y: 0, w: 0, h: 0 };
const emptyChannels = (): LayerRecord['channels'] => [-1, 0, 1, 2].map((id) => ({ id, data: Uint8Array.of(0, 0) }));

function layerRecord(layer: PsdLayer): LayerRecord {
  const pixels = layer.read();
  const mask = layer.readMask?.() ?? null;
  const channels = pixels
    ? [-1, 0, 1, 2].map((id) => ({ id, data: channelOf(pixels, id === -1 ? 3 : id) }))
    : emptyChannels();
  if (mask) {
    const row = (y: number): Uint8Array => mask.data.subarray(y * mask.w, (y + 1) * mask.w);
    channels.push({ id: -2, data: encodePlane(row, mask.w, mask.h) });
  }
  return {
    rect: pixels ?? EMPTY,
    channels,
    blend: BLEND_KEYS[layer.blend],
    opacity: layer.opacity,
    clip: layer.clip,
    flags: (layer.alphaLock ? 1 : 0) | (layer.visible ? 0 : 2),
    mask,
    name: layer.name,
    section: 0,
  };
}

function writeRecord(w: Writer, r: LayerRecord): void {
  w.i32(r.rect.y);
  w.i32(r.rect.x);
  w.i32(r.rect.y + r.rect.h);
  w.i32(r.rect.x + r.rect.w);
  w.u16(r.channels.length);
  for (const channel of r.channels) {
    w.i16(channel.id);
    w.u32(channel.data.length);
  }
  w.ascii('8BIM');
  w.ascii(r.blend);
  w.u8(Math.round(Math.max(0, Math.min(1, r.opacity)) * 255));
  w.u8(r.clip ? 1 : 0);
  w.u8(r.flags);
  w.u8(0);

  const extra = new Writer();
  if (r.mask) {
    extra.u32(20);
    extra.i32(r.mask.y);
    extra.i32(r.mask.x);
    extra.i32(r.mask.y + r.mask.h);
    extra.i32(r.mask.x + r.mask.w);
    extra.u8(255);
    extra.u8(r.mask.enabled ? 0 : 2);
    extra.zeros(2);
  } else {
    extra.u32(0);
  }
  extra.u32(0); // blending ranges
  // Legacy name: single-byte, padded so length byte + text is a multiple of four.
  const legacy = Uint8Array.from(r.name.slice(0, 255), (c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63));
  extra.u8(legacy.length);
  extra.bytes(legacy);
  extra.zeros((4 - ((legacy.length + 1) % 4)) % 4);
  // Unicode name.
  extra.ascii('8BIM');
  extra.ascii('luni');
  extra.u32(4 + r.name.length * 2);
  extra.u32(r.name.length);
  for (let i = 0; i < r.name.length; i++) extra.u16(r.name.charCodeAt(i));
  if (r.section) {
    extra.ascii('8BIM');
    extra.ascii('lsct');
    extra.u32(12);
    extra.u32(r.section);
    extra.ascii('8BIM');
    extra.ascii(r.blend);
  }
  w.u32(extra.length);
  for (const chunk of extra.chunks) w.bytes(chunk);
}

/**
 * @param composite the flattened picture, straight RGBA, document-sized; it
 *   is written opaque, so lay it over the paper colour first.
 * @param nodes layers and groups from bottom to top.
 */
export function writePsd(width: number, height: number, composite: Uint8Array, nodes: ReadonlyArray<PsdLayer | PsdGroup>): Uint8Array[] {
  const records: LayerRecord[] = [];
  const marker = (group: PsdGroup, section: number, name: string): LayerRecord => ({
    rect: EMPTY,
    channels: emptyChannels(),
    blend: BLEND_KEYS[group.blend],
    opacity: group.opacity,
    clip: false,
    flags: (group.visible ? 0 : 2) | 0x18,
    mask: null,
    name,
    section,
  });
  for (const node of nodes) {
    if (node.kind === 'layer') {
      records.push(layerRecord(node));
      continue;
    }
    records.push(marker(node, 3, '</Layer group>'));
    for (const child of node.children) records.push(layerRecord(child));
    records.push(marker(node, node.open ? 1 : 2, node.name));
  }

  const info = new Writer();
  info.i16(records.length);
  for (const record of records) writeRecord(info, record);
  for (const record of records) for (const channel of record.channels) info.bytes(channel.data);
  if (info.length % 2 === 1) info.zeros(1);

  const out = new Writer();
  out.ascii('8BPS');
  out.u16(1);
  out.zeros(6);
  out.u16(3);
  out.u32(height);
  out.u32(width);
  out.u16(8);
  out.u16(3);
  out.u32(0); // colour mode data
  out.u32(0); // image resources
  out.u32(4 + info.length + 4);
  out.u32(info.length);
  for (const chunk of info.chunks) out.bytes(chunk);
  out.u32(0); // global layer mask info

  // Flattened picture: all row lengths for R, G, B, then the rows.
  out.u16(1);
  const table = new DataView(new ArrayBuffer(3 * height * 2));
  const rows: Uint8Array[] = [];
  const row = new Uint8Array(width);
  for (let channel = 0; channel < 3; channel++) {
    for (let y = 0; y < height; y++) {
      let p = y * width * 4 + channel;
      for (let x = 0; x < width; x++, p += 4) row[x] = composite[p]!;
      const packed = packBits(row);
      table.setUint16((channel * height + y) * 2, packed.length);
      rows.push(packed);
    }
  }
  out.bytes(new Uint8Array(table.buffer));
  for (const packed of rows) out.bytes(packed);
  return out.chunks;
}
