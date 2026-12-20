import { dabSpacing, makeStamp, type DabPaint } from '../core/brush/dynamics';
import { PaintReservoir, type CanvasColor } from '../core/brush/mixing';
import { DEFAULT_PREDICT, predictPoints, type TimedPoint } from '../core/brush/predict';
import { smudgeVariant } from '../core/brush/presets';
import { StrokeSmoother } from '../core/brush/smoothing';
import { StampSpacer } from '../core/brush/spacing';
import { Stabilizer } from '../core/brush/stabilizer';
import type { BrushDef, Rgb, Stamp, StrokeSample, ToolMode } from '../core/brush/types';
import { clamp, resolvePressure, type PressureOptions } from '../core/math/curve';
import { createRandom } from '../core/math/random';
import { tiltFromEvent } from '../core/math/tilt';
import type { TileGrid } from '../core/tiles/tile-grid';
import { screenToDoc, type ViewTransform } from '../core/view/viewport';
import type { RawSample } from '../input/canvas-input';
import type { Renderer } from '../render/renderer';

export interface StrokeSettings {
  /** Surface the stroke lands on. */
  surface: string;
  /** Keep the layer's existing transparency. */
  alphaLock: boolean;
  /** The surface is a layer mask: the brush hides, the eraser reveals, colour is irrelevant. */
  onMask: boolean;
  brush: BrushDef;
  tool: ToolMode;
  /** Brush diameter chosen by the user, document pixels. */
  size: number;
  /** Stroke opacity cap, 0..1. */
  opacity: number;
  color: Rgb;
  pressure: PressureOptions;
  /** Draw a short temporary look-ahead in front of the pen. */
  prediction: boolean;
  /** Global stabiliser strength, 0..1; added to what the brush asks for. */
  stabilizer: number;
}

/** Screen speed (CSS px per ms) that counts as "fast" for velocity dynamics. */
const FAST_SPEED = 2.5;

/**
 * Drives one stroke: raw pointer samples in, dabs out.
 * raw sample -> document space -> stabiliser -> corner rounding -> even
 * spacing -> dynamics, jitter, scatter and wet mixing -> dabs.
 * The part that may still change (the gap to the pen tip plus predicted
 * motion) goes to the renderer's preview buffer and is redrawn every event.
 */
export class BrushStroke {
  private readonly brush: BrushDef;
  private readonly smoother = new StrokeSmoother(2);
  private readonly stabilizer: Stabilizer;
  private readonly spacer: StampSpacer;
  private readonly random: () => number;
  private readonly previewRandom = createRandom(7);
  private readonly reservoir: PaintReservoir | null;
  private readonly history: TimedPoint[] = [];
  private readonly touched = new Set<number>();
  private lastRaw: RawSample | null = null;
  private velocity = 0;
  private paint: DabPaint;

  constructor(
    private readonly renderer: Renderer,
    private readonly grid: TileGrid,
    private readonly view: ViewTransform,
    private readonly settings: StrokeSettings,
    private readonly sampleCanvas: (x: number, y: number, radius: number) => CanvasColor,
    first: RawSample,
  ) {
    this.brush = settings.tool === 'smudge' ? smudgeVariant(settings.brush) : settings.brush;
    const brush = this.brush;
    this.stabilizer = new Stabilizer(clamp(settings.stabilizer + brush.stabilizer, 0, 1));
    this.spacer = new StampSpacer((s) => dabSpacing(s, brush, settings.size));
    this.random = createRandom((Math.round(first.x * 31 + first.y * 17) ^ 0x9e3779b9) >>> 0);
    const color: Rgb = settings.onMask ? [1, 1, 1] : settings.color;
    const wet = settings.tool !== 'erase' && !settings.onMask && (brush.wetPickup > 0 || brush.wetLoad < 1);
    this.reservoir = wet ? new PaintReservoir(color, brush.wetPickup, brush.wetLoad) : null;
    this.paint = { r: color[0], g: color[1], b: color[2], amount: wet ? 0 : 1 };
    renderer.beginStroke({
      target: settings.surface,
      mode: settings.tool === 'erase' ? 'erase' : 'paint',
      alphaLock: settings.alphaLock,
      opacity: settings.opacity,
      shape: brush.shape,
      hardness: brush.hardness,
      grain: brush.grain,
      grainScale: brush.grainScale,
      grainStrength: brush.grainStrength,
    });
    this.commit([first]);
  }

  private toDoc(raw: RawSample): StrokeSample {
    const p = screenToDoc(this.view, raw.x, raw.y);
    const tilt = tiltFromEvent(raw.tiltX, raw.tiltY, raw.altitudeAngle, raw.azimuthAngle);
    return {
      x: p.x,
      y: p.y,
      pressure: resolvePressure(raw.pressure, raw.pointerType, this.settings.pressure),
      tilt: tilt.magnitude,
      azimuth: tilt.azimuth - this.view.rotation,
      velocity: this.velocity,
      direction: 0,
      t: raw.t,
    };
  }

  private trackVelocity(raw: RawSample): void {
    const prev = this.lastRaw;
    this.lastRaw = raw;
    if (!prev) return;
    const dt = raw.t - prev.t;
    if (dt <= 0) return;
    const speed = Math.hypot(raw.x - prev.x, raw.y - prev.y) / dt;
    this.velocity += (clamp(speed / FAST_SPEED, 0, 1) - this.velocity) * 0.25;
  }

  /** Final dabs: advance the wet reservoir and remember which tiles they touch. */
  private finalStamp(sample: StrokeSample, out: Stamp[]): void {
    if (this.reservoir) {
      const radius = Math.max(1, this.settings.size * 0.5);
      const mixed = this.reservoir.dab(this.sampleCanvas(sample.x, sample.y, radius));
      this.paint = { r: mixed.r, g: mixed.g, b: mixed.b, amount: mixed.a };
    }
    const stamp = makeStamp(sample, this.brush, this.settings.size, this.paint, this.random);
    this.grid.addTilesForStamp(stamp, this.touched);
    out.push(stamp);
  }

  private commit(raws: readonly RawSample[]): void {
    const vertices: StrokeSample[] = [];
    for (const raw of raws) {
      this.trackVelocity(raw);
      const s = this.stabilizer.push(this.toDoc(raw));
      this.history.push({ x: s.x, y: s.y, t: s.t });
      vertices.push(...this.smoother.push(s));
    }
    if (this.history.length > 8) this.history.splice(0, this.history.length - 8);
    const stamps: Stamp[] = [];
    this.spacer.feed(vertices, (s) => this.finalStamp(s, stamps));
    this.renderer.addStamps(stamps);
  }

  move(raws: readonly RawSample[], predicted: readonly RawSample[]): void {
    this.commit(raws);
    const tail = this.smoother.tail();
    // With the stabiliser on, the ink trails the pen; bridge the gap in the preview.
    const tip = this.stabilizer.enabled ? this.stabilizer.penTip : null;
    if (tip) tail.push(tip);
    const last = tail[tail.length - 1];
    // Look-ahead is for pens only: a finger hides its own contact point, so a
    // predicted tip that is later corrected reads as the line shifting about.
    if (this.settings.prediction && last && this.lastRaw?.pointerType === 'pen') {
      if (predicted.length > 0) {
        for (const raw of predicted) tail.push(this.toDoc(raw));
      } else if (!tip) {
        for (const p of predictPoints(this.history, DEFAULT_PREDICT)) tail.push({ ...last, x: p.x, y: p.y, t: p.t });
      }
    }
    const stamps: Stamp[] = [];
    if (tail.length > 0) {
      const spacer = this.spacer.clone();
      const emit = (s: StrokeSample): void => {
        stamps.push(makeStamp(s, this.brush, this.settings.size, this.paint, this.previewRandom));
      };
      spacer.feed(tail, emit);
    }
    this.renderer.setPreviewStamps(stamps);
  }

  /** Finishes the stroke and returns the tiles it changed. */
  end(): Set<number> {
    const vertices: StrokeSample[] = [];
    for (const s of this.stabilizer.finish()) vertices.push(...this.smoother.push(s));
    vertices.push(...this.smoother.finish());
    const stamps: Stamp[] = [];
    this.spacer.feed(vertices, (s) => this.finalStamp(s, stamps));
    this.spacer.finish((s) => this.finalStamp(s, stamps));
    this.renderer.addStamps(stamps);
    this.renderer.setPreviewStamps([]);
    this.renderer.commitStroke();
    return this.touched;
  }

  cancel(): void {
    this.renderer.cancelStroke();
  }
}
