import { Capacitor } from '@capacitor/core';

/** True inside the Android (or later iOS) app shell, false in a browser. */
export const isNative: boolean = Capacitor.isNativePlatform();

/** Bytes per write; a multiple of three so the base64 pieces join cleanly. */
const CHUNK = 3 * 256 * 1024;

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Native app only: writes the file to the device (Documents/Wasiti where the
 * system allows it, the app's cache otherwise) and opens the share sheet on
 * it, so it can be saved elsewhere or sent on.
 */
export async function saveAndShare(blob: Blob, name: string): Promise<void> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const write = async (directory: (typeof Directory)[keyof typeof Directory]): Promise<string> => {
    const path = `Wasiti/${name}`;
    await Filesystem.writeFile({ path, directory, data: base64(bytes.subarray(0, CHUNK)), recursive: true });
    for (let at = CHUNK; at < bytes.length; at += CHUNK) {
      await Filesystem.appendFile({ path, directory, data: base64(bytes.subarray(at, at + CHUNK)) });
    }
    return (await Filesystem.getUri({ path, directory })).uri;
  };
  let uri: string;
  try {
    uri = await write(Directory.Documents);
  } catch (err) {
    console.warn('Documents folder not writable; using the app cache.', err);
    uri = await write(Directory.Cache);
  }
  try {
    await Share.share({ title: name, files: [uri] });
  } catch (err) {
    // Closing the share sheet is not a failure; the file is already saved.
    console.info('Share sheet closed.', err);
  }
}

type BackHandler = () => boolean;
const handlers: BackHandler[] = [];

/**
 * Registers what the device's back button does while a screen is showing.
 * The newest handler is asked first; returning false passes the press on.
 * Returns a function that removes the handler.
 */
export function onBack(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Native app only: routes the hardware back button to the handlers; unhandled, it sends the app to the background. */
export function listenForBack(): () => void {
  if (!isNative) return () => undefined;
  let remove: (() => void) | null = null;
  let cancelled = false;
  void import('@capacitor/app').then(async ({ App }) => {
    const listener = await App.addListener('backButton', () => {
      for (let i = handlers.length - 1; i >= 0; i--) if (handlers[i]!()) return;
      void App.minimizeApp();
    });
    if (cancelled) void listener.remove();
    else remove = () => void listener.remove();
  });
  return () => {
    cancelled = true;
    remove?.();
  };
}
