import { effect, signal } from '@preact/signals';
import { normalizeCustomBrushes, type CustomBrush } from '../core/brush/custom';
import { DEFAULT_BRUSH_ID } from '../core/brush/presets';
import type { Rgb, ToolMode } from '../core/brush/types';
import type { GradientKind } from '../core/fill/gradient';
import type { SymmetryMode } from '../core/guides/symmetry';
import type { CombineMode } from '../core/selection/mask';
import type { CurvePoint } from '../core/math/curve';
import { t } from '../i18n';
import { systemReservesMultiFingerGestures } from '../platform/env';
import { kvGet, kvSet } from './idb';

export const LINEAR_PRESSURE: readonly CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 2 / 3 },
  { x: 1, y: 1 },
];

/** Every tool of the bottom bar: the three brush tools plus fill, gradient and selection. */
export type AppTool = ToolMode | 'fill' | 'gradient' | 'select' | 'text' | 'move' | 'shape';
export type ShapeKind = 'line' | 'rect' | 'ellipse';
export type GuideKind = 'none' | 'ruler' | 'grid' | 'perspective';
export type TextAlign = 'right' | 'center' | 'left';
export type SelectShape = 'rect' | 'ellipse' | 'lasso' | 'wand';

export interface Palette {
  name: string;
  colors: Rgb[];
}

/** The starter swatches, shipped as the first saved palette. */
export const STARTER_COLORS: readonly Rgb[] = [
  [0.09, 0.09, 0.11],
  [0.78, 0.13, 0.17],
  [0.93, 0.47, 0.12],
  [0.97, 0.8, 0.18],
  [0.18, 0.56, 0.32],
  [0.14, 0.36, 0.76],
  [0.46, 0.24, 0.64],
  [0.44, 0.27, 0.16],
  [1, 1, 1],
];

export interface Settings {
  theme: 'dark' | 'light';
  leftHanded: boolean;
  drawWithFinger: boolean;
  /** Temporary look-ahead stroke in front of the pen. */
  prediction: boolean;
  /** Shows renderer, canvas size and frame rate on the canvas, for reporting slowness. */
  showPerf: boolean;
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
  tool: AppTool;
  brushId: string;
  /** Brushes made by editing copies of library brushes. */
  customBrushes: CustomBrush[];
  /** Source of ids for custom brushes. */
  customBrushSeq: number;
  brushSize: number;
  brushOpacity: number;
  color: Rgb;
  /** Most recent first. */
  recentColors: Rgb[];
  /** Saved palettes; the first is created from the starter swatches on first run. */
  palettes: Palette[];
  /** 0..1 */
  fillTolerance: number;
  /** Gap closing, document pixels. */
  fillGap: number;
  /** Fill and magic wand look at the whole picture (true) or the active layer only. */
  fillAllLayers: boolean;
  gradientKind: GradientKind;
  /** The gradient ends in transparency (true) or in the previously used colour. */
  gradientToTransparent: boolean;
  /** Shape tool: what a drag draws, and whether closed shapes are filled or outlined with the brush. */
  shapeKind: ShapeKind;
  shapeFilled: boolean;
  selectShape: SelectShape;
  selectMode: CombineMode;
  /** Feather radius offered in the selection options, document pixels. */
  featherRadius: number;
  /** Holding still at the end of a stroke turns it into a clean shape. */
  smartShapes: boolean;
  guide: GuideKind;
  /** Strokes follow the guide (true) or the guide is only shown. */
  guideSnap: boolean;
  /** Ruler end points, document pixels: x1, y1, x2, y2. */
  rulerLine: number[];
  /** Grid cell size, document pixels. */
  gridSpacing: number;
  /** Grid rotation, degrees. */
  gridAngle: number;
  /** 1 or 2 vanishing points in use. */
  perspectivePoints: number;
  /** Vanishing points, document pixels: x1, y1, x2, y2. */
  vanishing: number[];
  symmetry: SymmetryMode;
  /** Sectors of radial symmetry. */
  symmetrySegments: number;
  /** Radial symmetry also mirrors within each sector. */
  symmetryMirror: boolean;
  /** Symmetry centre, document pixels: x, y. */
  symmetryCenter: number[];
  /** Text height, document pixels. */
  textSize: number;
  /** 400, 500 or 700: the weights of the bundled typeface. */
  textWeight: number;
  textAlign: TextAlign;
  /** PNG export keeps the background transparent. */
  exportTransparent: boolean;
  /** Canvas that was open when the app was last used, reopened on start; empty when the gallery was. */
  openArtId: string;
  /** Canvas size the guide positions were last laid out for, as "WxH". */
  assistFor: string;
  installHintDismissed: boolean;
  /** Bumped when a default changes in a way saved settings must follow. */
  version: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  leftHanded: false,
  drawWithFinger: false,
  prediction: true,
  showPerf: false,
  pressureCurve: LINEAR_PRESSURE.map((p) => ({ ...p })),
  defaultPressure: 0.5,
  stabilizer: 0,
  twoFingerTapUndo: true,
  threeFingerTapRedo: !systemReservesMultiFingerGestures,
  fourFingerTapHidesUi: !systemReservesMultiFingerGestures,
  tool: 'paint',
  brushId: DEFAULT_BRUSH_ID,
  customBrushes: [],
  customBrushSeq: 0,
  brushSize: 12,
  brushOpacity: 1,
  color: [0.09, 0.09, 0.11],
  recentColors: [],
  palettes: [],
  fillTolerance: 0.15,
  fillGap: 0,
  fillAllLayers: true,
  gradientKind: 'linear',
  gradientToTransparent: true,
  shapeKind: 'rect',
  shapeFilled: false,
  selectShape: 'rect',
  selectMode: 'replace',
  featherRadius: 12,
  smartShapes: true,
  guide: 'none',
  guideSnap: true,
  rulerLine: [512, 1024, 1536, 1024],
  gridSpacing: 128,
  gridAngle: 0,
  perspectivePoints: 2,
  vanishing: [-300, 820, 2348, 820],
  symmetry: 'none',
  symmetrySegments: 6,
  symmetryMirror: false,
  symmetryCenter: [1024, 1024],
  textSize: 140,
  textWeight: 500,
  textAlign: 'right',
  exportTransparent: false,
  openArtId: '',
  assistFor: '2048x2048',
  installHintDismissed: false,
  version: 3,
};

const KEY = 'settings';

const starterPalette = (): Palette => ({ name: t('color.palette.starter'), colors: STARTER_COLORS.map((c) => [...c] as Rgb) });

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
    if (Array.isArray(fallback) !== Array.isArray(value)) continue;
    if (key === 'pressureCurve' && (value as unknown[]).length < 2) continue;
    // Coordinate lists must keep their length and hold only finite numbers.
    if (Array.isArray(fallback) && typeof fallback[0] === 'number') {
      const list = value as unknown[];
      if (list.length !== fallback.length || !list.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    }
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
      // Version 3: saved palettes arrive, starting with the starter swatches.
      if ((clean.version ?? 1) < 3) clean.palettes = [starterPalette()];
      clean.customBrushes = normalizeCustomBrushes(clean.customBrushes);
      settings.value = { ...DEFAULT_SETTINGS, ...clean, version: DEFAULT_SETTINGS.version };
    }
    else settings.value = { ...DEFAULT_SETTINGS, palettes: [starterPalette()] };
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
