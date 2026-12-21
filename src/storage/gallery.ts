import { createDocument, shiftTexts, surfaceIds, type DocState } from '../core/document/model';
import { unzip, zip, type ZipEntry } from '../core/format/zip';
import { retile } from '../core/tiles/resize';
import { TileGrid, TILE_SIZE } from '../core/tiles/tile-grid';
import type { TileCodec } from '../core/undo/tile-ref';
import { createDeflateCodec } from './deflate';
import { fileStore } from './files';
import { kvGet, kvSet } from './idb';

/** What the gallery knows about a canvas without opening it. */
export interface ArtMeta {
  id: string;
  name: string;
  width: number;
  height: number;
  created: number;
  modified: number;
  /** Small preview as a data URL, or null before the first save. */
  thumb: string | null;
  layers: number;
  /** Whether the stored tiles hold premultiplied colour (depends on the renderer that wrote them). */
  premultiplied: boolean;
  /** Process recording: on or off, frames kept, next frame number, seconds between frames. */
  recording: boolean;
  frames: number;
  frameSeq: number;
  frameEvery: number;
}

export interface StoredTile {
  surface: string;
  index: number;
  /** Raw pixels, or null when the tile became empty. */
  pixels: Uint8Array | null;
}

const KEY = 'gallery';
const codec: TileCodec | null = createDeflateCodec();

// Every change to the list goes through one queue so concurrent saves cannot lose each other's edits.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(task: () => Promise<T>): Promise<T> => {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
};

export const listArt = async (): Promise<ArtMeta[]> => ((await kvGet<ArtMeta[]>(KEY)) ?? []).sort((a, b) => b.modified - a.modified);

export const getArt = async (id: string): Promise<ArtMeta | null> => (await listArt()).find((a) => a.id === id) ?? null;

const mutate = (change: (list: ArtMeta[]) => ArtMeta[]): Promise<void> =>
  serial(async () => {
    await kvSet(KEY, change((await kvGet<ArtMeta[]>(KEY)) ?? []));
  });

export const updateArt = (id: string, patch: Partial<ArtMeta>): Promise<void> =>
  mutate((list) => list.map((a) => (a.id === id ? { ...a, ...patch } : a)));

const newId = (): string => `a${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

const root = (id: string): string => `art/${id}/`;
const docPath = (id: string): string => `${root(id)}doc.json`;
// Mask surfaces are named "<layer>:mask"; a colon is not a safe file name everywhere.
const surfaceFolder = (surface: string): string => surface.replace(':', '~');
const folderSurface = (folder: string): string => folder.replace('~', ':');
const tilePath = (id: string, surface: string, index: number): string => `${root(id)}t/${surfaceFolder(surface)}/${index}`;
export const framePath = (id: string, seq: number): string => `${root(id)}rec/${String(seq).padStart(7, '0')}.jpg`;
export const frameFolder = (id: string): string => `${root(id)}rec/`;

const text = new TextEncoder();

/** A tile on disk: one flag byte (1 = deflate) followed by the data. */
async function packTile(pixels: Uint8Array): Promise<Uint8Array> {
  const packed = codec ? await codec.pack(pixels) : pixels;
  const out = new Uint8Array(packed.length + 1);
  out[0] = codec ? 1 : 0;
  out.set(packed, 1);
  return out;
}

async function unpackTile(file: Uint8Array): Promise<Uint8Array | null> {
  if (file.length < 1) return null;
  if (file[0] === 0) return file.slice(1);
  if (!codec) return null;
  try {
    return await codec.unpack(file.subarray(1), 0);
  } catch {
    return null;
  }
}

export async function createArt(name: string, width: number, height: number): Promise<ArtMeta> {
  const now = Date.now();
  const meta: ArtMeta = {
    id: newId(),
    name,
    width,
    height,
    created: now,
    modified: now,
    thumb: null,
    layers: 1,
    premultiplied: true,
    recording: true,
    frames: 0,
    frameSeq: 0,
    frameEvery: 4,
  };
  await mutate((list) => [...list, meta]);
  return meta;
}

export async function deleteArt(id: string): Promise<void> {
  await mutate((list) => list.filter((a) => a.id !== id));
  await (await fileStore()).removeTree(root(id));
}

/**
 * Writes changed tiles, then the document. The document goes last, so an
 * interrupted save leaves the previous document in place.
 */
export async function saveArt(id: string, doc: DocState, tiles: readonly StoredTile[]): Promise<void> {
  const files = await fileStore();
  await Promise.all(
    tiles.map(async (tile) => {
      const path = tilePath(id, tile.surface, tile.index);
      if (tile.pixels) await files.write(path, await packTile(tile.pixels));
      else await files.remove(path);
    }),
  );
  await files.write(docPath(id), text.encode(JSON.stringify(doc)));
  // Surfaces that left the document take their files with them.
  const wanted = new Set(surfaceIds(doc).map(surfaceFolder));
  const stale = new Set<string>();
  for (const path of await files.list(`${root(id)}t/`)) {
    const folder = path.split('/')[3];
    if (folder && !wanted.has(folder)) stale.add(folder);
  }
  await Promise.all([...stale].map((folder) => files.removeTree(`${root(id)}t/${folder}/`)));
}

export interface LoadedArt {
  doc: DocState;
  tiles: Array<{ surface: string; index: number; pixels: Uint8Array }>;
}

/** Reads a canvas back, or null when nothing has been saved for it yet. */
export async function loadArt(id: string): Promise<LoadedArt | null> {
  const files = await fileStore();
  const raw = await files.read(docPath(id));
  if (!raw) return null;
  const doc = JSON.parse(new TextDecoder().decode(raw)) as DocState;
  const wanted = new Set(surfaceIds(doc));
  const tiles: LoadedArt['tiles'] = [];
  await Promise.all(
    (await files.list(`${root(id)}t/`)).map(async (path) => {
      const parts = path.split('/');
      const surface = folderSurface(parts[3] ?? '');
      const index = Number(parts[4]);
      if (!wanted.has(surface) || !Number.isInteger(index)) return;
      const file = await files.read(path);
      const pixels = file && (await unpackTile(file));
      if (pixels) tiles.push({ surface, index, pixels });
    }),
  );
  return { doc, tiles };
}

export async function duplicateArt(id: string, name: string): Promise<ArtMeta | null> {
  const source = await getArt(id);
  if (!source) return null;
  const files = await fileStore();
  const now = Date.now();
  const copy: ArtMeta = { ...source, id: newId(), name, created: now, modified: now, frames: 0, frameSeq: 0 };
  for (const path of await files.list(root(id))) {
    if (path.startsWith(frameFolder(id))) continue;
    const data = await files.read(path);
    if (data) await files.write(root(copy.id) + path.slice(root(id).length), data);
  }
  await mutate((list) => [...list, copy]);
  return copy;
}

const FORMAT = 1;
/** File extension of the app's own format. */
export const NATIVE_EXTENSION = 'wasiti';
/** Extensions accepted on import: the current one and the one used before the app was renamed. */
export const NATIVE_EXTENSIONS: readonly string[] = ['.wasiti', '.mirsam'];
const MANIFEST = 'wasiti.json';
const OLD_MANIFEST = 'mirsam.json';

interface Manifest {
  format: number;
  name: string;
  width: number;
  height: number;
  premultiplied: boolean;
  created: number;
  modified: number;
  thumb: string | null;
}

/** The canvas as one file in the app's own format: a ZIP of the document and its tiles. */
export async function exportArt(id: string): Promise<Uint8Array[] | null> {
  const meta = await getArt(id);
  const files = await fileStore();
  const doc = await files.read(docPath(id));
  if (!meta || !doc) return null;
  const manifest: Manifest = {
    format: FORMAT,
    name: meta.name,
    width: meta.width,
    height: meta.height,
    premultiplied: meta.premultiplied,
    created: meta.created,
    modified: meta.modified,
    thumb: meta.thumb,
  };
  const entries: ZipEntry[] = [
    { name: MANIFEST, data: text.encode(JSON.stringify(manifest)) },
    { name: 'doc.json', data: doc },
  ];
  for (const path of await files.list(`${root(id)}t/`)) {
    const data = await files.read(path);
    if (data) entries.push({ name: path.slice(root(id).length), data });
  }
  return zip(entries);
}

const validSide = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 16384;

/** Adds a canvas from a file made by `exportArt`. Throws when the file is not one. */
export async function importArt(bytes: Uint8Array): Promise<ArtMeta> {
  const entries = unzip(bytes);
  const find = (name: string): Uint8Array | undefined => entries.find((e) => e.name === name)?.data;
  const manifestBytes = find(MANIFEST) ?? find(OLD_MANIFEST);
  const docBytes = find('doc.json');
  if (!manifestBytes || !docBytes) throw new Error('Not a Wasiti file');
  const decoder = new TextDecoder();
  const manifest = JSON.parse(decoder.decode(manifestBytes)) as Partial<Manifest>;
  const doc = JSON.parse(decoder.decode(docBytes)) as DocState;
  if (manifest.format !== FORMAT || !validSide(manifest.width) || !validSide(manifest.height)) throw new Error('Unsupported Wasiti file');
  if (!Array.isArray(doc.nodes) || doc.width !== manifest.width || doc.height !== manifest.height) throw new Error('Damaged Wasiti file');
  const files = await fileStore();
  const now = Date.now();
  const meta: ArtMeta = {
    id: newId(),
    name: typeof manifest.name === 'string' && manifest.name ? manifest.name : 'Wasiti',
    width: manifest.width,
    height: manifest.height,
    created: typeof manifest.created === 'number' ? manifest.created : now,
    modified: now,
    thumb: typeof manifest.thumb === 'string' ? manifest.thumb : null,
    layers: surfaceIds(doc).length,
    premultiplied: manifest.premultiplied !== false,
    recording: true,
    frames: 0,
    frameSeq: 0,
    frameEvery: 4,
  };
  for (const entry of entries) {
    if (/^t\/[A-Za-z0-9~]+\/\d+$/.test(entry.name)) await files.write(root(meta.id) + entry.name, entry.data);
  }
  await files.write(docPath(meta.id), docBytes);
  await mutate((list) => [...list, meta]);
  return meta;
}

/** Creates a canvas holding one image as its first layer. `pixels` are document-sized RGBA in `premultiplied` form. */
export async function createArtFromImage(
  name: string,
  layerName: string,
  width: number,
  height: number,
  tiles: readonly StoredTile[],
  premultiplied: boolean,
  thumb: string | null,
): Promise<ArtMeta> {
  const meta = await createArt(name, width, height);
  await saveArt(meta.id, createDocument(width, height, layerName), tiles);
  await updateArt(meta.id, { premultiplied, thumb });
  return { ...meta, premultiplied, thumb };
}

/**
 * Makes a copy of a canvas at another size, with the old picture's top-left
 * corner at (`dx`, `dy`), then removes the original. Working on a copy means
 * an interruption can never leave a half-converted canvas. The process
 * recording moves with it. Returns the new entry, or null when the canvas
 * does not exist.
 */
export async function resizeArt(id: string, width: number, height: number, dx: number, dy: number): Promise<ArtMeta | null> {
  const source = await getArt(id);
  if (!source) return null;
  const files = await fileStore();
  const loaded = await loadArt(id);
  const now = Date.now();
  const next: ArtMeta = { ...source, id: newId(), width, height, modified: now, thumb: null };
  if (loaded) {
    const from = new TileGrid(loaded.doc.width, loaded.doc.height, TILE_SIZE);
    const to = new TileGrid(width, height, TILE_SIZE);
    const bySurface = new Map<string, Map<number, Uint8Array>>();
    for (const tile of loaded.tiles) {
      let map = bySurface.get(tile.surface);
      if (!map) bySurface.set(tile.surface, (map = new Map()));
      map.set(tile.index, tile.pixels);
    }
    const tiles: StoredTile[] = [];
    for (const [surface, map] of bySurface) {
      for (const [index, pixels] of retile(map, from, to, dx, dy)) tiles.push({ surface, index, pixels });
    }
    await saveArt(next.id, shiftTexts({ ...loaded.doc, width, height }, dx, dy), tiles);
  }
  for (const path of await files.list(frameFolder(id))) {
    const data = await files.read(path);
    if (data) await files.write(root(next.id) + path.slice(root(id).length), data);
  }
  await mutate((list) => [...list, next]);
  await deleteArt(id);
  return next;
}
