import { idbFiles } from './idb';

/**
 * Where canvases are kept: small files addressed by a slash-separated path.
 * The origin private file system is used where it can be written from the
 * page; otherwise the same files go into IndexedDB.
 */
export interface FileStore {
  readonly kind: 'opfs' | 'idb';
  write(path: string, data: Uint8Array): Promise<void>;
  read(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
  /** Removes everything under a folder path ending in a slash. */
  removeTree(prefix: string): Promise<void>;
  /** Full paths of every file under a folder path ending in a slash. */
  list(prefix: string): Promise<string[]>;
}

const isMissing = (err: unknown): boolean => err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError');

function opfsStore(root: FileSystemDirectoryHandle): FileStore {
  const folder = async (parts: string[], create: boolean): Promise<FileSystemDirectoryHandle | null> => {
    let dir = root;
    for (const part of parts) {
      try {
        dir = await dir.getDirectoryHandle(part, { create });
      } catch (err) {
        if (!create && isMissing(err)) return null;
        throw err;
      }
    }
    return dir;
  };
  const split = (path: string): { parts: string[]; name: string } => {
    const parts = path.split('/').filter(Boolean);
    return { name: parts.pop() ?? '', parts };
  };
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string, out: string[]): Promise<void> => {
    const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
    for await (const [name, handle] of entries) {
      if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`, out);
      else out.push(prefix + name);
    }
  };
  return {
    kind: 'opfs',
    async write(path, data) {
      const { parts, name } = split(path);
      const dir = (await folder(parts, true))!;
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(data as unknown as BufferSource);
      await writable.close();
    },
    async read(path) {
      const { parts, name } = split(path);
      const dir = await folder(parts, false);
      if (!dir) return null;
      try {
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async remove(path) {
      const { parts, name } = split(path);
      const dir = await folder(parts, false);
      try {
        await dir?.removeEntry(name);
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
    async removeTree(prefix) {
      const { parts, name } = split(prefix);
      const dir = await folder(parts, false);
      try {
        await dir?.removeEntry(name, { recursive: true });
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
    async list(prefix) {
      const parts = prefix.split('/').filter(Boolean);
      const dir = await folder(parts, false);
      const out: string[] = [];
      if (dir) await walk(dir, parts.length ? `${parts.join('/')}/` : '', out);
      return out;
    },
  };
}

let storePromise: Promise<FileStore> | null = null;

/** The file store for this browser; decided once. */
export function fileStore(): Promise<FileStore> {
  storePromise ??= (async (): Promise<FileStore> => {
    try {
      const writable = typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
      if (writable && navigator.storage?.getDirectory) {
        const root = await navigator.storage.getDirectory();
        // Private browsing can expose the API and still refuse to write.
        const probe = await root.getFileHandle('.probe', { create: true });
        await (await probe.createWritable()).close();
        await root.removeEntry('.probe');
        return opfsStore(root);
      }
    } catch (err) {
      console.warn('Origin private file system unavailable; storing canvases in IndexedDB.', err);
    }
    return { kind: 'idb', ...idbFiles };
  })();
  return storePromise;
}

export interface StorageStatus {
  persisted: boolean;
  /** Bytes used and available to this site, when the browser reports them. */
  usage: number | null;
  quota: number | null;
}

/** Asks the browser not to evict this site's data, and reports where things stand. */
export async function requestPersistence(): Promise<StorageStatus> {
  let persisted = false;
  try {
    persisted = (await navigator.storage?.persisted?.()) ?? false;
    if (!persisted) persisted = (await navigator.storage?.persist?.()) ?? false;
  } catch {
    persisted = false;
  }
  return { persisted, ...(await storageEstimate()) };
}

export async function storageStatus(): Promise<StorageStatus> {
  let persisted = false;
  try {
    persisted = (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    persisted = false;
  }
  return { persisted, ...(await storageEstimate()) };
}

async function storageEstimate(): Promise<{ usage: number | null; quota: number | null }> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    return { usage: estimate?.usage ?? null, quota: estimate?.quota ?? null };
  } catch {
    return { usage: null, quota: null };
  }
}
