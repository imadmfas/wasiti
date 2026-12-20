import type { TileCodec } from '../core/undo/tile-ref';

async function pipe(data: Uint8Array, transform: TransformStream<BufferSource, Uint8Array>): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Tile codec backed by the browser's built-in deflate. Painted tiles are
 * mostly flat colour and transparency, so they shrink to a small fraction
 * of their raw size. Returns null where the browser lacks CompressionStream,
 * in which case undo tiles simply stay unpacked.
 */
export function createDeflateCodec(): TileCodec | null {
  if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') return null;
  return {
    pack: (raw) => pipe(raw, new CompressionStream('deflate-raw')),
    unpack: (packed) => pipe(packed, new DecompressionStream('deflate-raw')),
  };
}
