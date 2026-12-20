import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { num, t, type MessageKey } from '../../i18n';
import { isStandalone } from '../../platform/env';
import { Icon } from '../components/icon';

type PointerEventExt = PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };

interface Live {
  pointerType: string;
  pressure: number;
  tiltX: number;
  tiltY: number;
  altitude: number | null;
  azimuth: number | null;
  twist: number;
  width: number;
  height: number;
  buttons: number;
  active: number;
  eventsPerSecond: number;
  samplesPerSecond: number;
  predicted: number;
  minPressure: number;
  maxPressure: number;
  maxTilt: number;
  twistSeen: boolean;
  peakEvents: number;
  peakSamples: number;
  frameRate: number;
}

const EMPTY: Live = {
  pointerType: '',
  pressure: 0,
  tiltX: 0,
  tiltY: 0,
  altitude: null,
  azimuth: null,
  twist: 0,
  width: 0,
  height: 0,
  buttons: 0,
  active: 0,
  eventsPerSecond: 0,
  samplesPerSecond: 0,
  predicted: 0,
  minPressure: Number.POSITIVE_INFINITY,
  maxPressure: 0,
  maxTilt: 0,
  twistSeen: false,
  peakEvents: 0,
  peakSamples: 0,
  frameRate: 0,
};

interface Row {
  label: MessageKey;
  value: string;
  /** Latin-script or numeric value that must not be reordered in RTL text. */
  ltr?: boolean;
}

const DEG = 180 / Math.PI;

function yesNo(value: boolean): string {
  return t(value ? 'common.supported' : 'common.unsupported');
}

/** Static capability probe; runs once. */
function probeSupport(): Row[] {
  const proto = typeof PointerEvent !== 'undefined' ? PointerEvent.prototype : undefined;
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2', { desynchronized: true });
  const attrs = gl?.getContextAttributes() as (WebGLContextAttributes & { desynchronized?: boolean }) | null | undefined;
  const maxTexture = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 0;
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return [
    { label: 'diag.coalesced', value: yesNo(!!proto && 'getCoalescedEvents' in proto) },
    { label: 'diag.predicted', value: yesNo(!!proto && 'getPredictedEvents' in proto) },
    { label: 'diag.rawUpdate', value: yesNo('onpointerrawupdate' in window) },
    { label: 'diag.webgl2', value: yesNo(!!gl) },
    { label: 'diag.maxTexture', value: gl ? num(maxTexture) : t('common.unknown'), ltr: true },
    { label: 'diag.desync', value: yesNo(Boolean(attrs?.desynchronized)) },
    { label: 'diag.offscreen', value: yesNo(typeof OffscreenCanvas !== 'undefined') },
    { label: 'diag.opfs', value: yesNo(typeof navigator.storage?.getDirectory === 'function') },
    { label: 'diag.webcodecs', value: yesNo('VideoEncoder' in window) },
    {
      label: 'diag.deviceMemory',
      value: memory ? t('diag.deviceMemory.value', { value: num(memory, memory < 1 ? 2 : 0) }) : t('common.unknown'),
    },
    { label: 'diag.dpr', value: num(window.devicePixelRatio || 1, 2), ltr: true },
    {
      label: 'diag.screen',
      value: t('common.size', { width: window.innerWidth, height: window.innerHeight }),
      ltr: true,
    },
    { label: 'diag.maxTouchPoints', value: num(navigator.maxTouchPoints || 0), ltr: true },
    { label: 'diag.standalone', value: t(isStandalone() ? 'common.yes' : 'common.no') },
    { label: 'diag.userAgent', value: navigator.userAgent, ltr: true },
  ];
}

function pointerTypeLabel(type: string): string {
  if (type === 'pen') return t('diag.pointerType.pen');
  if (type === 'touch') return t('diag.pointerType.touch');
  if (type === 'mouse') return t('diag.pointerType.mouse');
  return t('diag.pointerType.none');
}

const degrees = (v: number): string => t('diag.degrees', { value: num(v, 1) });

function liveRows(l: Live): Row[] {
  return [
    { label: 'diag.pointerType', value: pointerTypeLabel(l.pointerType) },
    { label: 'diag.pressure', value: num(l.pressure, 3), ltr: true },
    { label: 'diag.tiltX', value: degrees(l.tiltX), ltr: true },
    { label: 'diag.tiltY', value: degrees(l.tiltY), ltr: true },
    {
      label: 'diag.altitude',
      value: l.altitude === null ? t('common.unsupported') : degrees(l.altitude * DEG),
      ltr: l.altitude !== null,
    },
    {
      label: 'diag.azimuth',
      value: l.azimuth === null ? t('common.unsupported') : degrees(l.azimuth * DEG),
      ltr: l.azimuth !== null,
    },
    { label: 'diag.twist', value: degrees(l.twist), ltr: true },
    { label: 'diag.contact', value: t('common.size', { width: num(l.width, 1), height: num(l.height, 1) }), ltr: true },
    { label: 'diag.buttons', value: num(l.buttons), ltr: true },
    { label: 'diag.activePointers', value: num(l.active), ltr: true },
    { label: 'diag.eventsPerSecond', value: num(l.eventsPerSecond), ltr: true },
    { label: 'diag.samplesPerSecond', value: num(l.samplesPerSecond), ltr: true },
    { label: 'diag.predictedCount', value: num(l.predicted), ltr: true },
  ];
}

function sessionRows(l: Live): Row[] {
  const hasPressure = Number.isFinite(l.minPressure);
  return [
    {
      label: 'diag.pressureRange',
      value: hasPressure ? t('diag.range', { min: num(l.minPressure, 3), max: num(l.maxPressure, 3) }) : t('common.unknown'),
      ltr: hasPressure,
    },
    { label: 'diag.tiltMax', value: degrees(l.maxTilt), ltr: true },
    { label: 'diag.twistSeen', value: t(l.twistSeen ? 'common.yes' : 'common.no') },
    { label: 'diag.peakEvents', value: num(l.peakEvents), ltr: true },
    { label: 'diag.peakSamples', value: num(l.peakSamples), ltr: true },
    { label: 'diag.frameRate', value: l.frameRate ? t('diag.hz', { value: num(l.frameRate) }) : t('common.unknown') },
  ];
}

function RowList({ rows }: { rows: Row[] }): JSX.Element {
  return (
    <dl class="diag-list">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{t(row.label)}</dt>
          <dd class={row.ltr ? 'ltr' : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const reportText = (sections: Array<[MessageKey, Row[]]>): string =>
  sections
    .map(([title, rows]) => `${t(title)}\n${rows.map((r) => `${t(r.label)}: ${r.value}`).join('\n')}`)
    .join('\n\n');

export function DiagnosticsScreen(): JSX.Element {
  const padRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<Live>({ ...EMPTY });
  const clearPadRef = useRef<() => void>(() => {});
  const [live, setLive] = useState<Live>(EMPTY);
  const [drawn, setDrawn] = useState(false);
  const [note, setNote] = useState('');
  const support = useMemo(probeSupport, []);

  useEffect(() => {
    const pad = padRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!pad || !canvas || !ctx) return;

    const data = liveRef.current;
    const active = new Map<number, { x: number; y: number }>();
    const eventTimes: number[] = [];
    const sampleTimes: number[] = [];

    const resize = (): void => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(pad.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(pad.clientHeight * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#17171c';
    };
    const observer = new ResizeObserver(resize);
    observer.observe(pad);
    resize();
    clearPadRef.current = () => {
      ctx.clearRect(0, 0, pad.clientWidth, pad.clientHeight);
      setDrawn(false);
    };

    const record = (e: PointerEventExt): void => {
      data.pointerType = e.pointerType;
      data.pressure = e.pressure;
      data.tiltX = e.tiltX;
      data.tiltY = e.tiltY;
      data.altitude = typeof e.altitudeAngle === 'number' ? e.altitudeAngle : null;
      data.azimuth = typeof e.azimuthAngle === 'number' ? e.azimuthAngle : null;
      data.twist = e.twist;
      data.width = e.width;
      data.height = e.height;
      data.buttons = e.buttons;
      data.active = active.size;
      track(e);
    };

    /** Session extremes; called for every sample, including coalesced ones. */
    const track = (e: PointerEvent): void => {
      if (e.buttons !== 0 || e.pointerType === 'touch') {
        data.minPressure = Math.min(data.minPressure, e.pressure);
        data.maxPressure = Math.max(data.maxPressure, e.pressure);
      }
      data.maxTilt = Math.max(data.maxTilt, Math.abs(e.tiltX), Math.abs(e.tiltY));
      if (e.twist !== 0) data.twistSeen = true;
    };

    const onDown = (e: PointerEvent): void => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      try {
        pad.setPointerCapture(e.pointerId);
      } catch {
        // Pointer already released.
      }
      const rect = pad.getBoundingClientRect();
      active.set(e.pointerId, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      record(e);
      setDrawn(true);
    };

    const onMove = (e: PointerEvent): void => {
      const now = performance.now();
      const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const events = coalesced.length > 0 ? coalesced : [e];
      eventTimes.push(now);
      for (let i = 0; i < events.length; i++) sampleTimes.push(now);
      data.predicted = typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents().length : 0;
      record(e);
      for (const ev of events) track(ev);
      const last = active.get(e.pointerId);
      if (!last) return;
      const rect = pad.getBoundingClientRect();
      for (const ev of events) {
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        const pressure = ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0.5;
        ctx.lineWidth = 1 + pressure * 9;
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(x, y);
        ctx.stroke();
        last.x = x;
        last.y = y;
      }
    };

    const onUp = (e: PointerEvent): void => {
      active.delete(e.pointerId);
      data.active = active.size;
      data.buttons = e.buttons;
      if (active.size === 0) data.pressure = 0;
    };

    pad.addEventListener('pointerdown', onDown);
    pad.addEventListener('pointermove', onMove);
    pad.addEventListener('pointerup', onUp);
    pad.addEventListener('pointercancel', onUp);
    const block = (e: Event): void => e.preventDefault();
    pad.addEventListener('touchstart', block, { passive: false });
    pad.addEventListener('touchmove', block, { passive: false });
    pad.addEventListener('contextmenu', block);

    // Rates are counted over a sliding one-second window and published a few times a second.
    let raf = 0;
    let lastPublish = 0;
    const frameTimes: number[] = [];
    const tick = (now: number): void => {
      frameTimes.push(now);
      while (frameTimes.length > 0 && frameTimes[0]! < now - 1000) frameTimes.shift();
      if (now - lastPublish > 150) {
        lastPublish = now;
        while (eventTimes.length > 0 && eventTimes[0]! < now - 1000) eventTimes.shift();
        while (sampleTimes.length > 0 && sampleTimes[0]! < now - 1000) sampleTimes.shift();
        data.eventsPerSecond = eventTimes.length;
        data.samplesPerSecond = sampleTimes.length;
        data.peakEvents = Math.max(data.peakEvents, eventTimes.length);
        data.peakSamples = Math.max(data.peakSamples, sampleTimes.length);
        if (frameTimes.length > 10) {
          const span = frameTimes[frameTimes.length - 1]! - frameTimes[0]!;
          data.frameRate = Math.round(((frameTimes.length - 1) * 1000) / span);
        }
        setLive({ ...data });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      pad.removeEventListener('pointerdown', onDown);
      pad.removeEventListener('pointermove', onMove);
      pad.removeEventListener('pointerup', onUp);
      pad.removeEventListener('pointercancel', onUp);
      pad.removeEventListener('touchstart', block);
      pad.removeEventListener('touchmove', block);
      pad.removeEventListener('contextmenu', block);
    };
  }, []);

  const report = reportText([
    ['diag.session', sessionRows(live)],
    ['diag.live', liveRows(live)],
    ['diag.support', support],
  ]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(report);
      setNote(t('diag.copied'));
    } catch {
      setNote(t('diag.copyFailed'));
    }
  };

  return (
    <div class="diag">
      <header class="diag-head">
        <a class="icon-btn" href="#/" aria-label={t('diag.back')} title={t('diag.back')}>
          <Icon name="back" />
        </a>
        <h1>{t('diag.title')}</h1>
        <button class="btn primary" onClick={() => void copy()}>
          {t('diag.copy')}
        </button>
      </header>
      <div class="diag-main">
        <div ref={padRef} class="diag-pad">
          <canvas ref={canvasRef} />
          {!drawn && <div class="diag-pad-label">{t('diag.pad')}</div>}
          {drawn && (
            <button
              class="icon-btn diag-pad-clear"
              aria-label={t('diag.pad.clear')}
              title={t('diag.pad.clear')}
              onClick={() => clearPadRef.current()}
            >
              <Icon name="clear" />
            </button>
          )}
        </div>
        <div class="diag-side">
          <h2 class="section-title">{t('diag.live')}</h2>
          <RowList rows={liveRows(live)} />
          <h2 class="section-title">{t('diag.session')}</h2>
          <RowList rows={sessionRows(live)} />
          <h2 class="section-title">{t('diag.support')}</h2>
          <RowList rows={support} />
          <h2 class="section-title">{t('diag.report')}</h2>
          <textarea class="diag-report" readOnly value={report} aria-label={t('diag.report')} />
          <p class="diag-note" role="status">
            {note}
          </p>
        </div>
      </div>
    </div>
  );
}
