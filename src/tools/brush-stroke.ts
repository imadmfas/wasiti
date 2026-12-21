import { dabSpacing, makeStamp, type DabPaint } from '../core/brush/dynamics';
import { PaintReservoir, type CanvasColor } from '../core/brush/mixing';
import { DEFAULT_PREDICT, predictPoints, type TimedPoint } from '../core/brush/predict';
import { smudgeVariant } from '../core/brush/presets';
import { StrokeSmoother } from '../core/brush/smoothing';
import { StampSpacer } from '../core/brush/spacing';
import { Stabilizer } from '../core/brush/stabilizer';
import type { BrushDef, Rgb, Stamp, StrokeSample, ToolMode } from '../core/brush/types';
import { transformStamp, type Affine } from '../core/guides/symmetry';
import { clamp, resolvePressure, type PressureOptions } from '../core/math/curve';
import { createRandom } from '../core/math/random';
import { tiltFromEvent } from '../core/math/tilt';
import type { TileGrid } from '../core/tiles/tile-grid';
import { recognizeShape, shapePath, type Shape } from '../core/shapes/recognize';
import { screenToDoc, type Point, type ViewTransform } from '../core/view/viewport';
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
  /** Pulls document points onto a drawing guide, or null to draw freely. */
  snap: ((p: Point) => Point) | null;
  /** Symmetry: every dab is repeated through each of these. */
  copies: readonly Affine[];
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
  private spacer!: StampSpacer;
  private random!: () => number;
  private readonly previewRandom = createRandom(7);
  private reservoir: PaintReservoir | null = null;
  private readonly history: TimedPoint[] = [];
  private readonly touched = new Set<number>();
  /** The stroke as drawn, kept so it can be recognised as a shape. */
  private readonly path: StrokeSample[] = [];
  private readonly seed: number;
  private lastRaw: RawSample | null = null;
  private velocity = 0;
  private paint!: DabPaint;
  /** Set once the stroke has been replaced by a clean shape; further motion is ignored. */
  private frozen = false;

  constructor(
    private readonly renderer: Renderer,
    private readonly grid: TileGrid,
    private readonly view: ViewTransform,
    private readonly settings: StrokeSettings,
    private readonly sampleCanvas: (x: number, y: number, radius: number) => CanvasColor,
    first: RawSample,
  ) {
    this.brush = settings.tool === 'smudge' ? smudgeVariant(settings.brush) : settings.brush;
    this.stabilizer = new Stabilizer(clamp(settings.stabilizer + this.brush.stabilizer, 0, 1));
    this.seed = (Math.round(first.x * 31 + first.y * 17) ^ 0x9e3779b9) >>> 0;
    this.begin();
    this.commit([first]);
  }

  /** Opens the stroke on the renderer with fresh spacing, paint and randomness. */
  private begin(): void {
    const { settings, brush } = this;
    this.spacer = new StampSpacer((s) => dabSpacing(s, brush, settings.size));
    this.random = createRandom(this.seed);
    const color: Rgb = settings.onMask ? [1, 1, 1] : settings.color;
    const wet = settings.tool !== 'erase' && !settings.onMask && (brush.wetPickup > 0 || brush.wetLoad < 1);
    this.reservoir = wet ? new PaintReservoir(color, brush.wetPickup, brush.wetLoad) : null;
    this.paint = { r: color[0], g: color[1], b: color[2], amount: wet ? 0 : 1 };
    this.touched.clear();
    this.renderer.beginStroke({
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
  }

  private toDoc(raw: RawSample): StrokeSample {
    const free = screenToDoc(this.view, raw.x, raw.y);
    const p = this.settings.snap ? this.settings.snap(free) : free;
    const tilt = tiltFromEvent(raw.tiltX, raw.tiltY, raw.altitudeAngle, raw.azimuthAngle);
    // The pen's lean as it falls on the document: turn back the view's rotation, then its mirror.
    const lean = tilt.azimuth - this.view.rotation;
    return {
      x: p.x,
      y: p.y,
      pressure: resolvePressure(raw.pressure, raw.pointerType, this.settings.pressure),
      tilt: tilt.magnitude,
      azimuth: this.view.flipped ? Math.PI - lean : lean,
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
    this.emit(makeStamp(sample, this.brush, this.settings.size, this.paint, this.random), out, true);
  }

  /** Adds a dab and its symmetric copies. */
  private emit(stamp: Stamp, out: Stamp[], final: boolean): void {
    out.push(stamp);
    if (final) this.grid.addTilesForStamp(stamp, this.touched);
    for (const copy of this.settings.copies) {
      const mirrored = transformStamp(stamp, copy);
      out.push(mirrored);
      if (final) this.grid.addTilesForStamp(mirrored, this.touched);
    }
  }

  private commit(raws: readonly RawSample[]): void {
    const vertices: StrokeSample[] = [];
    for (const raw of raws) {
      this.trackVelocity(raw);
      const s = this.stabilizer.push(this.toDoc(raw));
      this.path.push(s);
      this.history.push({ x: s.x, y: s.y, t: s.t });
      vertices.push(...this.smoother.push(s));
    }
    if (this.history.length > 8) this.history.splice(0, this.history.length - 8);
    const stamps: Stamp[] = [];
    this.spacer.feed(vertices, (s) => this.finalStamp(s, stamps));
    this.renderer.addStamps(stamps);
  }

  move(raws: readonly RawSample[], predicted: readonly RawSample[]): void {
    if (this.frozen) return;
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
        this.emit(makeStamp(s, this.brush, this.settings.size, this.paint, this.previewRandom), stamps, false);
      };
      spacer.feed(tail, emit);
    }
    this.renderer.setPreviewStamps(stamps);
  }

  /**
   * Replaces what has been drawn so far with the clean shape it resembles,
   * drawn with the same brush at an even pressure. Returns the shape, or null
   * (and changes nothing) when the stroke is not a recognisable shape.
   */
  snapToShape(): Shape | null {
    if (this.frozen || this.path.length < 3) return null;
    const shape = recognizeShape(this.path);
    if (!shape) return null;
    // An even hand: the typical pressure and tilt of the stroke, held throughout.
    const sorted = this.path.map((s) => s.pressure).sort((a, b) => a - b);
    const template: StrokeSample = {
      ...this.path[this.path.length >> 1]!,
      pressure: sorted[sorted.length >> 1]!,
      velocity: 0.3,
      direction: 0,
    };
    this.redraw(shape, template);
    return shape;
  }

  /**
   * Replaces whatever the stroke holds with the outline of `shape`, drawn
   * with the brush at an even, firm pressure. Used by the shape tool.
   */
  drawShape(shape: Shape): boolean {
    const first = this.path[0];
    if (!first) return false;
    this.redraw(shape, { ...first, pressure: 0.7, velocity: 0.3, direction: 0 });
    return true;
  }

  private redraw(shape: Shape, template: StrokeSample): void {
    this.renderer.cancelStroke();
    this.begin();
    const step = Math.max(1, Math.min(4, this.settings.size * 0.2));
    const vertices = shapePath(shape, step).map((p, i) => ({ ...template, x: p.x, y: p.y, t: template.t + i }));
    const stamps: Stamp[] = [];
    this.spacer.feed(vertices, (s) => this.finalStamp(s, stamps));
    this.renderer.addStamps(stamps);
    this.renderer.setPreviewStamps([]);
    this.frozen = true;
  }

  /** Finishes the stroke and returns the tiles it changed. */
  end(): Set<number> {
    const vertices: StrokeSample[] = [];
    if (!this.frozen) {
      for (const s of this.stabilizer.finish()) vertices.push(...this.smoother.push(s));
      vertices.push(...this.smoother.finish());
    }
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
