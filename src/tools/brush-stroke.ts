import { stampFromSample, stampSpacing } from '../core/brush/dynamics';
import { DEFAULT_PREDICT, predictPoints, type TimedPoint } from '../core/brush/predict';
import { StrokeSmoother } from '../core/brush/smoothing';
import { StampSpacer } from '../core/brush/spacing';
import type { BrushParams, Stamp, StrokeSample } from '../core/brush/types';
import { resolvePressure, type PressureOptions } from '../core/math/curve';
import { tiltFromEvent } from '../core/math/tilt';
import { screenToDoc, type ViewTransform } from '../core/view/viewport';
import type { RawSample } from '../input/canvas-input';
import type { Renderer, Rgb } from '../render/renderer';

export interface StrokeSettings {
  brush: BrushParams;
  color: Rgb;
  pressure: PressureOptions;
  /** Draw a short temporary look-ahead in front of the pen. */
  prediction: boolean;
}

/**
 * Drives one brush stroke: raw pointer samples in, dabs out.
 * raw sample -> document space -> corner rounding -> even spacing -> dabs.
 * The part of the stroke that may still change (the stretch up to the pen
 * tip plus any predicted motion) goes to the renderer's preview buffer and
 * is redrawn on every event.
 */
export class BrushStroke {
  private readonly smoother = new StrokeSmoother(2);
  private readonly spacer: StampSpacer;
  private readonly history: TimedPoint[] = [];
  private lastSample: StrokeSample | null = null;

  constructor(
    private readonly renderer: Renderer,
    private readonly view: ViewTransform,
    private readonly settings: StrokeSettings,
    first: RawSample,
  ) {
    this.spacer = new StampSpacer((s) => stampSpacing(s, settings.brush));
    renderer.beginStroke({
      color: settings.color,
      opacity: settings.brush.opacity,
      hardness: settings.brush.hardness,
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
      t: raw.t,
    };
  }

  private stamps(spacer: StampSpacer, vertices: readonly StrokeSample[]): Stamp[] {
    const out: Stamp[] = [];
    spacer.feed(vertices, (s) => out.push(stampFromSample(s, this.settings.brush)));
    return out;
  }

  private commit(raws: readonly RawSample[]): void {
    const vertices: StrokeSample[] = [];
    for (const raw of raws) {
      const s = this.toDoc(raw);
      this.lastSample = s;
      this.history.push({ x: s.x, y: s.y, t: s.t });
      vertices.push(...this.smoother.push(s));
    }
    if (this.history.length > 8) this.history.splice(0, this.history.length - 8);
    this.renderer.addStamps(this.stamps(this.spacer, vertices));
  }

  move(raws: readonly RawSample[], predicted: readonly RawSample[]): void {
    this.commit(raws);
    const tail = this.smoother.tail();
    const last = this.lastSample;
    if (this.settings.prediction && last) {
      if (predicted.length > 0) {
        for (const raw of predicted) tail.push(this.toDoc(raw));
      } else {
        // The horizon is in screen time, but history is in document pixels,
        // so the result needs no further scaling.
        for (const p of predictPoints(this.history, DEFAULT_PREDICT)) {
          tail.push({ ...last, x: p.x, y: p.y, t: p.t });
        }
      }
    }
    this.renderer.setPreviewStamps(tail.length > 0 ? this.stamps(this.spacer.clone(), tail) : []);
  }

  end(): void {
    this.renderer.addStamps(this.stamps(this.spacer, this.smoother.finish()));
    this.renderer.setPreviewStamps([]);
    this.renderer.commitStroke();
  }

  cancel(): void {
    this.renderer.cancelStroke();
  }
}
