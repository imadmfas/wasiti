import { clamp } from '../math/curve';
import type { Rgb } from './types';

/** Straight-alpha colour sample from the canvas, components 0..1. */
export interface CanvasColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Share of its own paint a loaded brush regains with every dab. */
const RECHARGE = 0.2;

/**
 * The paint a wet brush is carrying. With every dab the brush picks up some
 * of the canvas colour under it, and a loaded brush regains some of its own
 * paint; the carried mix is what the dab lays down. A brush with no load is
 * a smudge tool: it only moves colour it has picked up, and lays nothing on
 * an empty canvas.
 *
 * Colour is mixed premultiplied by amount, so picking up "nothing" from an
 * empty area thins the paint instead of tinting it.
 */
export class PaintReservoir {
  private r: number;
  private g: number;
  private b: number;
  /** Amount of paint carried, 0..1. */
  private amount: number;

  constructor(
    private readonly brushColor: Rgb,
    private readonly pickup: number,
    private readonly load: number,
  ) {
    this.amount = clamp(load, 0, 1);
    this.r = brushColor[0] * this.amount;
    this.g = brushColor[1] * this.amount;
    this.b = brushColor[2] * this.amount;
  }

  /** Mixes in the canvas colour under the dab and returns what the dab deposits. */
  dab(canvas: CanvasColor): CanvasColor {
    const p = clamp(this.pickup, 0, 1);
    this.r = this.r * (1 - p) + canvas.r * canvas.a * p;
    this.g = this.g * (1 - p) + canvas.g * canvas.a * p;
    this.b = this.b * (1 - p) + canvas.b * canvas.a * p;
    this.amount = this.amount * (1 - p) + canvas.a * p;

    const k = clamp(this.load, 0, 1) * RECHARGE;
    this.r = this.r * (1 - k) + this.brushColor[0] * k;
    this.g = this.g * (1 - k) + this.brushColor[1] * k;
    this.b = this.b * (1 - k) + this.brushColor[2] * k;
    this.amount = this.amount * (1 - k) + k;

    if (this.amount < 1e-4) return { r: 0, g: 0, b: 0, a: 0 };
    return { r: this.r / this.amount, g: this.g / this.amount, b: this.b / this.amount, a: this.amount };
  }
}
