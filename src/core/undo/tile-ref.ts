/** Lossless byte codec used to shrink tiles that are only kept for undo. */
export interface TileCodec {
  pack(raw: Uint8Array): Promise<Uint8Array>;
  unpack(packed: Uint8Array, rawLength: number): Promise<Uint8Array>;
}

/**
 * The pixels of one tile at one moment. The same object is shared between
 * the live canvas and the undo entries that mention it, so an unchanged tile
 * is never stored twice. A ref that is no longer on the canvas can be packed
 * to save memory; `raw()` brings it back on demand.
 */
export class TileRef {
  private rawData: Uint8Array | null;
  private packedData: Uint8Array | null = null;
  private packing: Promise<void> | null = null;
  readonly rawLength: number;
  /** True while this is the tile currently on the canvas; live tiles stay unpacked. */
  live = false;

  constructor(raw: Uint8Array) {
    this.rawData = raw;
    this.rawLength = raw.length;
  }

  /** Pixels if currently unpacked, otherwise null. */
  get rawNow(): Uint8Array | null {
    return this.rawData;
  }

  /** Bytes this ref currently holds in memory. */
  get bytes(): number {
    return (this.rawData?.length ?? 0) + (this.packedData?.length ?? 0);
  }

  get isPacked(): boolean {
    return this.rawData === null;
  }

  /** Replaces the raw pixels with a packed copy, unless the tile is live. */
  async pack(codec: TileCodec): Promise<void> {
    if (this.live || this.rawData === null) return;
    this.packing ??= (async () => {
      const raw = this.rawData;
      if (raw === null) return;
      const packed = await codec.pack(raw);
      // The tile may have gone live again while it was being packed.
      if (!this.live && this.rawData === raw) {
        this.packedData = packed;
        this.rawData = null;
      }
    })().finally(() => {
      this.packing = null;
    });
    await this.packing;
  }

  /** Returns the pixels, unpacking them first if needed. */
  async raw(codec: TileCodec): Promise<Uint8Array> {
    if (this.packing) await this.packing;
    if (this.rawData) return this.rawData;
    if (!this.packedData) throw new Error('TileRef has no data');
    this.rawData = await codec.unpack(this.packedData, this.rawLength);
    this.packedData = null;
    return this.rawData;
  }
}
