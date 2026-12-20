import { effect, signal } from '@preact/signals';
import { systemReservesMultiFingerGestures } from '../platform/env';
import { kvGet, kvSet } from './idb';

export interface Settings {
  theme: 'dark' | 'light';
  leftHanded: boolean;
  drawWithFinger: boolean;
  /** Temporary look-ahead stroke in front of the pen. */
  prediction: boolean;
  /** -1 (firm hand) .. 1 (light hand). */
  pressureSoftness: number;
  /** Pressure used for devices that report none. */
  defaultPressure: number;
  /** Optional gesture; off by default where the OS reserves it. */
  fourFingerTapHidesUi: boolean;
  brushSize: number;
  brushOpacity: number;
  installHintDismissed: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  leftHanded: false,
  drawWithFinger: false,
  prediction: true,
  pressureSoftness: 0,
  defaultPressure: 0.5,
  fourFingerTapHidesUi: !systemReservesMultiFingerGestures,
  brushSize: 14,
  brushOpacity: 1,
  installHintDismissed: false,
};

const KEY = 'settings';

export const settings = signal<Settings>(DEFAULT_SETTINGS);

export function updateSettings(patch: Partial<Settings>): void {
  settings.value = { ...settings.value, ...patch };
}

/** Loads saved settings, then keeps storage in step with every change. */
export async function initSettings(): Promise<void> {
  try {
    const saved = await kvGet<Partial<Settings>>(KEY);
    if (saved) settings.value = { ...DEFAULT_SETTINGS, ...saved };
  } catch (err) {
    console.warn('Settings could not be loaded; using defaults.', err);
  }
  let first = true;
  effect(() => {
    const value = settings.value;
    if (first) {
      first = false;
      return;
    }
    kvSet(KEY, value).catch((err) => console.warn('Settings could not be saved.', err));
  });
}
