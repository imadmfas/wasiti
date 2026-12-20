import { describe, expect, it } from 'vitest';
import { layersAvailable, canvasPresets } from '../src/core/document/presets';
import { fitWithin, overWhite, premultiply, unpremultiply } from '../src/core/export/pixels';
import { packBits, unpackBits, writePsd, type PsdGroup, type PsdLayer } from '../src/core/export/psd';
import { crc32, unzip, zip } from '../src/core/format/zip';

const join = (chunks: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};

describe('zip container', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips entries, including Arabic names and empty files', () => {
    const entries = [
      { name: 'doc.json', data: new TextEncoder().encode('{"a":1}') },
      { name: 'لوحة/طبقة 1.bin', data: Uint8Array.from({ length: 1000 }, (_, i) => i % 251) },
      { name: 'empty', data: new Uint8Array(0) },
    ];
    const back = unzip(join(zip(entries)));
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    back.forEach((e, i) => expect([...e.data]).toEqual([...entries[i]!.data]));
  });

  it('notices damage', () => {
    const bytes = join(zip([{ name: 'a', data: Uint8Array.of(1, 2, 3, 4) }]));
    bytes[32] ^= 0xff;
    expect(() => unzip(bytes)).toThrow();
    expect(() => unzip(Uint8Array.of(1, 2, 3))).toThrow();
  });
});

describe('pixel conversions', () => {
  it('premultiplies and reverses within rounding', () => {
    const px = Uint8Array.of(200, 100, 50, 128, 10, 20, 30, 255, 9, 9, 9, 0);
    const copy = px.slice();
    premultiply(copy);
    expect([...copy.subarray(0, 4)]).toEqual([100, 50, 25, 128]);
    expect([...copy.subarray(4, 8)]).toEqual([10, 20, 30, 255]);
    unpremultiply(copy);
    expect(Math.abs(copy[0]! - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(copy[1]! - 100)).toBeLessThanOrEqual(2);
  });

  it('lays colour over white', () => {
    const px = Uint8Array.of(0, 0, 0, 128, 255, 0, 0, 0);
    overWhite(px);
    expect([...px]).toEqual([127, 127, 127, 255, 255, 255, 255, 255]);
  });

  it('fits sizes without enlarging', () => {
    expect(fitWithin(4000, 2000, 1000)).toEqual({ width: 1000, height: 500 });
    expect(fitWithin(300, 200, 1000)).toEqual({ width: 300, height: 200 });
  });
});

describe('PackBits', () => {
  it('round-trips runs, literals and long rows', () => {
    const rows = [
      Uint8Array.of(),
      Uint8Array.of(7),
      new Uint8Array(300).fill(9),
      Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256),
      Uint8Array.of(1, 1, 2, 3, 3, 3, 4, 5, 5, 6, 6, 6, 6, 7),
    ];
    for (const row of rows) expect([...unpackBits(packBits(row), row.length)]).toEqual([...row]);
  });

  it('shrinks flat rows', () => {
    expect(packBits(new Uint8Array(256).fill(0)).length).toBe(4);
  });
});

describe('PSD writer', () => {
  const layer = (name: string, extra: Partial<PsdLayer> = {}): PsdLayer => ({
    kind: 'layer',
    name,
    visible: true,
    opacity: 1,
    blend: 'normal',
    clip: false,
    alphaLock: false,
    read: () => ({ data: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 128), x: 1, y: 2, w: 2, h: 1 }),
    ...extra,
  });

  it('writes a valid header and the declared section lengths', () => {
    const group: PsdGroup = { kind: 'group', name: 'مجموعة', visible: true, opacity: 0.5, blend: 'normal', open: true, children: [layer('داخل')] };
    const composite = new Uint8Array(4 * 3 * 4).fill(255);
    const bytes = join(writePsd(4, 3, composite, [layer('خلفية', { blend: 'multiply', read: () => null }), group]));
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('8BPS');
    expect(view.getUint16(4)).toBe(1);
    expect(view.getUint16(12)).toBe(3);
    expect(view.getUint32(14)).toBe(3); // height
    expect(view.getUint32(18)).toBe(4); // width
    expect(view.getUint16(22)).toBe(8);
    expect(view.getUint16(24)).toBe(3);
    const sectionLength = view.getUint32(34);
    const infoLength = view.getUint32(38);
    expect(infoLength % 2).toBe(0);
    expect(sectionLength).toBe(infoLength + 8);
    // background + divider + child + group header
    expect(view.getInt16(42)).toBe(4);
    // After the layer section comes the flattened image, RLE.
    const image = 34 + 4 + sectionLength;
    expect(view.getUint16(image)).toBe(1);
    // 3 channels x 3 rows of an all-white 4-pixel row: each row packs to 2 bytes.
    expect(bytes.length).toBe(image + 2 + 9 * 2 + 9 * 2);
    const text = String.fromCharCode(...bytes);
    expect(text).toContain('8BIMmul ');
    expect(text).toContain('lsct');
    expect(text).toContain('luni');
  });
});

describe('canvas presets', () => {
  it('offers the default square first and a screen-sized canvas', () => {
    const presets = canvasPresets(1812, 2176);
    expect(presets[0]).toEqual({ id: 'square', width: 2048, height: 2048 });
    expect(presets.find((p) => p.id === 'screen')).toEqual({ id: 'screen', width: 1812, height: 2176 });
  });

  it('counts fewer layers for bigger canvases and none beyond the device limit', () => {
    const small = layersAvailable(2048, 2048, 8, 8192);
    const large = layersAvailable(4096, 4096, 8, 8192);
    expect(small).toBeGreaterThan(large);
    expect(large).toBeGreaterThan(0);
    expect(layersAvailable(4096, 4096, 8, 2048)).toBe(0);
    expect(layersAvailable(10, 10, 8, 8192)).toBe(0);
  });
});
