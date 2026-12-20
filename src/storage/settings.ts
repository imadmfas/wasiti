import { effect, signal } from '@preact/signals';
import { DEFAULT_BRUSH_ID } from '../core/brush/presets';
import type { ToolMode } from '../core/brush/types';
import type { CurvePoint } from '../core/math/curve';
import { systemReservesMultiFingerGestures } from '../platform/env';
import { kvGet, kvSet } from './idb';

export const LINEAR_PRESSURE: readonly CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 2 / 3 },
  { x: 1, y: 1 },
];

export interface Settings {
  theme: 'dark' | 'light';
  leftHanded: boolean;
  drawWithFinger: boolean;
  /** Temporary look-ahead stroke in front of the pen. */
  prediction: boolean;
  /** Control points of the pressure response curve, sorted by x. */
  pressureCurve: CurvePoint[];
  /** Pressure used for devices that report none. */
  defaultPressure: number;
  /** Global stroke stabiliser strength, 0..1. */
  stabilizer: number;
  twoFingerTapUndo: boolean;
  /** Optional gestures; off by default where the OS reserves multi-finger gestures. */
  threeFingerTapRedo: boolean;
  fourFingerTapHidesUi: boolean;
  tool: ToolMode;
  brushId: string;
  brushSize: number;
  brushOpacity: number;
  colorIndex: number;
  installHintDismissed: boolean;
  /** Bumped when a default changes in a way saved settings must follow. */
  version: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  leftHanded: false,
  drawWithFinger: false,
  prediction: true,
  pressureCurve: LINEAR_PRESSURE.map((p) => ({ ...p })),
  defaultPressure: 0.5,
  stabilizer: 0,
  twoFingerTapUndo: true,
  threeFingerTapRedo: !systemReservesMultiFingerGestures,
  fourFingerTapHidesUi: !systemReservesMultiFingerGestures,
  tool: 'paint',
  brushId: DEFAULT_BRUSH_ID,
  brushSize: 12,
  brushOpacity: 1,
  colorIndex: 0,
  installHintDismissed: false,
  version: 2,
};

const KEY = 'settings';

export const settings = signal<Settings>(DEFAULT_SETTINGS);

export function updateSettings(patch: Partial<Settings>): void {
  settings.value = { ...settings.value, ...patch };
}

/** Keeps only known keys with the expected type, so stale saved data cannot break the app. */
function sanitize(saved: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const value = saved[key];
    if (value === undefined || typeof value !== typeof fallback) continue;
    if (Array.isArray(fallback) && !(Array.isArray(value) && value.length >= 2)) continue;
    out[key] = value;
  }
  return out as Partial<Settings>;
}

/** Loads saved settings, then keeps storage in step with every change. */
export async function initSettings(): Promise<void> {
  try {
    const saved = await kvGet<Record<string, unknown>>(KEY);
    if (saved) {
      const clean = sanitize(saved);
      // Version 2: the stabiliser is opt-in; earlier builds enabled it by default.
      if ((clean.version ?? 1) < 2) clean.stabilizer = 0;
      settings.value = { ...DEFAULT_SETTINGS, ...clean, version: DEFAULT_SETTINGS.version };
    }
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
