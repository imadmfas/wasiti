import { applyPinch, panBy, zoomAt, type Point, type ViewTransform } from '../core/view/viewport';

/** One raw pointer reading in CSS pixels relative to the canvas element. */
export interface RawSample {
  x: number;
  y: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  altitudeAngle?: number;
  azimuthAngle?: number;
  twist: number;
  t: number;
  pointerType: string;
}

export interface InputOptions {
  /** When false, touch is reserved for gestures once a pen has been seen. */
  drawWithFinger: boolean;
}

export interface InputHandlers {
  getView(): ViewTransform;
  setView(view: ViewTransform): void;
  strokeStart(sample: RawSample): void;
  /** `predicted` holds browser-predicted samples, empty when unsupported. */
  strokeMove(samples: RawSample[], predicted: RawSample[]): void;
  strokeEnd(): void;
  strokeCancel(): void;
  /** A quick tap with `fingers` (>= 2) fingers that never turned into a gesture. */
  multiTap(fingers: number): void;
  /** Fired the first time a pen is detected. */
  penDetected(): void;
}

interface Touch {
  x: number;
  y: number;
  startX: number;
  startY: number;
}

type PointerEventExt = PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };

/** Contact larger than this (CSS px) is treated as a resting palm. */
const PALM_CONTACT_SIZE = 60;
/** A finger that travels further than this is no longer a tap. */
const TAP_SLOP = 14;
const TAP_MAX_MS = 320;

/**
 * Turns Pointer Events on the canvas into strokes and view gestures.
 *
 * - Pen draws. Mouse draws with the primary button; the middle button pans.
 * - Touch: two fingers pan, zoom and rotate together. One finger draws only
 *   when finger drawing is allowed.
 * - Palm rejection: once a pen has been seen, single-finger touch never
 *   draws; while the pen is down all touch is ignored, and touch contacts
 *   that were already down when the pen landed are dropped.
 * - A finger stroke is cancelled the moment a second finger lands, so a
 *   gesture never leaves a stray mark behind.
 */
export class CanvasInput {
  private penSeen = false;
  private strokePointer: number | null = null;
  private strokeIsTouch = false;
  private panPointer: number | null = null;
  private lastPan: Point = { x: 0, y: 0 };

  private readonly touches = new Map<number, Touch>();
  private readonly ignored = new Set<number>();
  private pinchIds: [number, number] | null = null;
  /** True from the second finger landing until every finger has lifted. */
  private gestureLock = false;
  private maxFingers = 0;
  private touchStartTime = 0;
  private touchMoved = false;

  private readonly listeners: Array<[string, EventListener, AddEventListenerOptions?]> = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly handlers: InputHandlers,
    private options: InputOptions,
  ) {
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      el.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([type, fn as EventListener, opts]);
    };
    on('pointerdown', this.onDown);
    on('pointermove', this.onMove);
    on('pointerup', this.onUp);
    on('pointercancel', this.onCancel);
    on('wheel', this.onWheel, { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => e.preventDefault());
    // Safari: stop page-level pinch zoom and the touch callout from stealing the gesture.
    on('touchstart', (e) => e.preventDefault(), { passive: false });
    on('touchmove', (e) => e.preventDefault(), { passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const fn: EventListener = (e) => e.preventDefault();
      el.addEventListener(type, fn, { passive: false });
      this.listeners.push([type, fn, { passive: false }]);
    }
  }

  setOptions(options: InputOptions): void {
    this.options = options;
  }

  get penDetected(): boolean {
    return this.penSeen;
  }

  dispose(): void {
    for (const [type, fn, opts] of this.listeners) this.el.removeEventListener(type, fn, opts);
    this.listeners.length = 0;
  }

  private sample(e: PointerEventExt, rect: DOMRect): RawSample {
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pressure,
      tiltX: e.tiltX,
      tiltY: e.tiltY,
      altitudeAngle: e.altitudeAngle,
      azimuthAngle: e.azimuthAngle,
      twist: e.twist,
      t: e.timeStamp,
      pointerType: e.pointerType,
    };
  }

  private capture(e: PointerEvent): void {
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone (synthetic or cancelled events).
    }
  }

  private beginStroke(e: PointerEvent, isTouch: boolean): void {
    this.strokePointer = e.pointerId;
    this.strokeIsTouch = isTouch;
    this.handlers.strokeStart(this.sample(e, this.el.getBoundingClientRect()));
  }

  private cancelStroke(): void {
    if (this.strokePointer === null) return;
    this.strokePointer = null;
    this.handlers.strokeCancel();
  }

  private readonly onDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.capture(e);

    if (e.pointerType === 'pen') {
      if (!this.penSeen) {
        this.penSeen = true;
        this.handlers.penDetected();
      }
      // Whatever touch is on the glass when the pen lands is the drawing hand.
      if (this.strokeIsTouch) this.cancelStroke();
      for (const id of this.touches.keys()) this.ignored.add(id);
      this.touches.clear();
      this.pinchIds = null;
      this.resetTapTracking();
      if (this.strokePointer === null && (e.buttons & 1) === 1) this.beginStroke(e, false);
      return;
    }

    if (e.pointerType === 'mouse') {
      if (e.button === 1) {
        this.panPointer = e.pointerId;
        this.lastPan = { x: e.clientX, y: e.clientY };
      } else if (e.button === 0 && this.strokePointer === null) {
        this.beginStroke(e, false);
      }
      return;
    }

    // Touch.
    const penIsDown = this.strokePointer !== null && !this.strokeIsTouch;
    if (penIsDown || Math.max(e.width, e.height) > PALM_CONTACT_SIZE) {
      this.ignored.add(e.pointerId);
      return;
    }
    const rect = this.el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (this.touches.size === 0) {
      this.touchStartTime = e.timeStamp;
      this.touchMoved = false;
      this.maxFingers = 0;
    }
    this.touches.set(e.pointerId, { x, y, startX: x, startY: y });
    this.maxFingers = Math.max(this.maxFingers, this.touches.size);

    if (this.touches.size === 1 && !this.gestureLock) {
      const fingerDraws = this.options.drawWithFinger || !this.penSeen;
      if (fingerDraws && this.strokePointer === null) this.beginStroke(e, true);
    } else if (this.touches.size >= 2) {
      if (this.strokeIsTouch) this.cancelStroke();
      this.gestureLock = true;
      const ids = [...this.touches.keys()];
      this.pinchIds = [ids[0]!, ids[1]!];
    }
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (this.ignored.has(e.pointerId)) return;

    if (e.pointerId === this.strokePointer) {
      const rect = this.el.getBoundingClientRect();
      const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const events = coalesced.length > 0 ? coalesced : [e];
      const predictedEvents = typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents() : [];
      if (this.strokeIsTouch) this.trackTouchMove(e, rect);
      this.handlers.strokeMove(
        events.map((ev) => this.sample(ev, rect)),
        predictedEvents.map((ev) => this.sample(ev, rect)),
      );
      return;
    }

    if (e.pointerId === this.panPointer) {
      this.handlers.setView(panBy(this.handlers.getView(), e.clientX - this.lastPan.x, e.clientY - this.lastPan.y));
      this.lastPan = { x: e.clientX, y: e.clientY };
      return;
    }

    if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return;
    const rect = this.el.getBoundingClientRect();
    if (this.pinchIds && (e.pointerId === this.pinchIds[0] || e.pointerId === this.pinchIds[1])) {
      const a = this.touches.get(this.pinchIds[0])!;
      const b = this.touches.get(this.pinchIds[1])!;
      const prevA = { x: a.x, y: a.y };
      const prevB = { x: b.x, y: b.y };
      this.trackTouchMove(e, rect);
      this.handlers.setView(applyPinch(this.handlers.getView(), prevA, prevB, a, b));
    } else {
      this.trackTouchMove(e, rect);
    }
  };

  private trackTouchMove(e: PointerEvent, rect: DOMRect): void {
    const touch = this.touches.get(e.pointerId);
    if (!touch) return;
    touch.x = e.clientX - rect.left;
    touch.y = e.clientY - rect.top;
    if (Math.hypot(touch.x - touch.startX, touch.y - touch.startY) > TAP_SLOP) this.touchMoved = true;
  }

  private readonly onUp = (e: PointerEvent): void => {
    this.release(e, false);
  };

  private readonly onCancel = (e: PointerEvent): void => {
    this.release(e, true);
  };

  private release(e: PointerEvent, cancelled: boolean): void {
    if (this.ignored.delete(e.pointerId)) return;

    if (e.pointerId === this.panPointer) {
      this.panPointer = null;
      return;
    }

    const wasStroke = e.pointerId === this.strokePointer;
    if (wasStroke) {
      this.strokePointer = null;
      if (cancelled) this.handlers.strokeCancel();
      else this.handlers.strokeEnd();
      if (!this.strokeIsTouch) return;
    }

    if (!this.touches.delete(e.pointerId)) return;
    if (this.pinchIds && (e.pointerId === this.pinchIds[0] || e.pointerId === this.pinchIds[1])) {
      const ids = [...this.touches.keys()];
      this.pinchIds = ids.length >= 2 ? [ids[0]!, ids[1]!] : null;
    }
    if (this.touches.size > 0) return;

    const fingers = this.maxFingers;
    const quick = e.timeStamp - this.touchStartTime <= TAP_MAX_MS;
    const isTap = !cancelled && fingers >= 2 && quick && !this.touchMoved;
    this.resetTapTracking();
    if (isTap) this.handlers.multiTap(fingers);
  }

  private resetTapTracking(): void {
    this.gestureLock = false;
    this.maxFingers = 0;
    this.touchMoved = false;
    this.strokeIsTouch = this.strokePointer !== null && this.strokeIsTouch;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = this.el.getBoundingClientRect();
    const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const unit = e.deltaMode === 1 ? 16 : 1;
    const factor = Math.exp((-e.deltaY * unit) / (e.ctrlKey ? 100 : 400));
    this.handlers.setView(zoomAt(this.handlers.getView(), at, factor));
  };
}
