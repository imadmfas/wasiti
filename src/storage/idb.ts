/** Minimal promise wrapper around one IndexedDB key-value store. */

const DB_NAME = 'mirsam';
const DB_VERSION = 2;
const KV_STORE = 'kv';
/** Fallback file storage for browsers without a writable origin private file system. */
const FILE_STORE = 'files';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(KV_STORE)) request.result.createObjectStore(KV_STORE);
      if (!request.result.objectStoreNames.contains(FILE_STORE)) request.result.createObjectStore(FILE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
  return dbPromise;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const request = db.transaction(KV_STORE, 'readonly').objectStore(KV_STORE).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
  });
}

function fileRequest<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(FILE_STORE, mode);
        const request = run(tx.objectStore(FILE_STORE));
        tx.oncomplete = () => resolve(request ? request.result : undefined);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB file operation failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB file operation aborted'));
      }),
  );
}

const prefixRange = (prefix: string): IDBKeyRange => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

export const idbFiles = {
  write: (path: string, data: Uint8Array): Promise<void> => fileRequest('readwrite', (s) => void s.put(data, path)).then(() => undefined),
  read: (path: string): Promise<Uint8Array | null> => fileRequest<Uint8Array>('readonly', (s) => s.get(path)).then((v) => v ?? null),
  remove: (path: string): Promise<void> => fileRequest('readwrite', (s) => void s.delete(path)).then(() => undefined),
  removeTree: (prefix: string): Promise<void> => fileRequest('readwrite', (s) => void s.delete(prefixRange(prefix))).then(() => undefined),
  list: (prefix: string): Promise<string[]> =>
    fileRequest<IDBValidKey[]>('readonly', (s) => s.getAllKeys(prefixRange(prefix))).then((keys) => (keys ?? []).map(String)),
};
