import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_BRUSH } from '../../core/brush/dynamics';
import { clamp, softnessCurve } from '../../core/math/curve';
import { fitView, rotationDegrees, type ViewTransform } from '../../core/view/viewport';
import { num, t, type MessageKey } from '../../i18n';
import { CanvasInput } from '../../input/canvas-input';
import { isIOS, isStandalone } from '../../platform/env';
import { createRenderer } from '../../render/create';
import type { Renderer, Rgb } from '../../render/renderer';
import { settings, updateSettings } from '../../storage/settings';
import { BrushStroke } from '../../tools/brush-stroke';
import { ConfirmDialog } from '../components/dialog';
import { Icon } from '../components/icon';
import { VSlider } from '../components/vslider';
import { SettingsPanel } from '../panels/settings-panel';

/** Default document size; canvas presets arrive with the gallery. */
const DOC_SIZE = 2048;
const INK: Rgb = [0.09, 0.09, 0.11];
const BACKGROUND: Record<'dark' | 'light', Rgb> = {
  dark: [0.086, 0.09, 0.106],
  light: [0.835, 0.843, 0.859],
};
const MIN_BRUSH = 1;
const MAX_BRUSH = 240;

const sizeToPosition = (v: number): number => Math.log(v / MIN_BRUSH) / Math.log(MAX_BRUSH / MIN_BRUSH);
const positionToSize = (p: number): number => MIN_BRUSH * Math.pow(MAX_BRUSH / MIN_BRUSH, p);

export function CanvasScreen(): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1, rotation: 0 });
  const dirtyRef = useRef(true);
  const inputRef = useRef<CanvasInput | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const uiHiddenRef = useRef(false);

  const [rendererKind, setRendererKind] = useState<'webgl2' | 'canvas2d'>('webgl2');
  const [viewStatus, setViewStatus] = useState({ zoom: 100, angle: 0 });
  const [uiHidden, setUiHidden] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number>(0);

  const s = settings.value;

  const showToast = (key: MessageKey): void => {
    setToast(t(key));
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  };

  const setHidden = (hidden: boolean): void => {
    uiHiddenRef.current = hidden;
    setUiHidden(hidden);
    if (hidden) {
      showToast('toast.uiHidden');
    } else {
      window.clearTimeout(toastTimer.current);
      setToast(null);
    }
  };

  // Renderer, input and frame loop live for the lifetime of the screen.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const forced = new URLSearchParams(location.search).get('renderer') === '2d' ? 'canvas2d' : 'auto';
    const { renderer } = createRenderer(
      () => host.appendChild(document.createElement('canvas')),
      DOC_SIZE,
      DOC_SIZE,
      forced,
    );
    rendererRef.current = renderer;
    setRendererKind(renderer.kind);
    if (renderer.kind === 'canvas2d') showToast('toast.limitedRenderer');
    renderer.onContextRestored(() => {
      dirtyRef.current = true;
      showToast('toast.contextRestored');
    });

    const publishView = (): void => {
      const v = viewRef.current;
      setViewStatus((prev) => {
        const zoom = Math.round(v.scale * 100);
        const angle = rotationDegrees(v);
        return prev.zoom === zoom && prev.angle === angle ? prev : { zoom, angle };
      });
    };
    const setView = (v: ViewTransform): void => {
      viewRef.current = v;
      dirtyRef.current = true;
      publishView();
    };
    const fit = (): void => setView(fitView(DOC_SIZE, DOC_SIZE, host.clientWidth, host.clientHeight));
    fitRef.current = fit;

    let fitted = false;
    const resize = (): void => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === 0 || h === 0) return;
      renderer.resize(w, h, window.devicePixelRatio || 1);
      if (!fitted) {
        fitted = true;
        fit();
      }
      dirtyRef.current = true;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    let stroke: BrushStroke | null = null;
    const input = new CanvasInput(
      host,
      {
        getView: () => viewRef.current,
        setView,
        strokeStart: (sample) => {
          const cfg = settings.value;
          stroke = new BrushStroke(
            renderer,
            viewRef.current,
            {
              brush: { ...DEFAULT_BRUSH, size: cfg.brushSize, opacity: cfg.brushOpacity },
              color: INK,
              pressure: { curve: softnessCurve(cfg.pressureSoftness), defaultPressure: cfg.defaultPressure },
              prediction: cfg.prediction,
            },
            sample,
          );
          dirtyRef.current = true;
        },
        strokeMove: (samples, predicted) => {
          stroke?.move(samples, predicted);
          dirtyRef.current = true;
        },
        strokeEnd: () => {
          stroke?.end();
          stroke = null;
          dirtyRef.current = true;
        },
        strokeCancel: () => {
          stroke?.cancel();
          stroke = null;
          dirtyRef.current = true;
        },
        multiTap: (fingers) => {
          if (fingers === 4 && settings.value.fourFingerTapHidesUi) setHidden(!uiHiddenRef.current);
        },
        penDetected: () => {
          if (!settings.value.drawWithFinger) showToast('toast.penDetected');
        },
      },
      { drawWithFinger: settings.value.drawWithFinger },
    );
    inputRef.current = input;

    let raf = 0;
    const frame = (): void => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        renderer.render(viewRef.current, BACKGROUND[settings.value.theme]);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      input.dispose();
      renderer.dispose();
      host.replaceChildren();
      rendererRef.current = null;
      inputRef.current = null;
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    inputRef.current?.setOptions({ drawWithFinger: s.drawWithFinger });
  }, [s.drawWithFinger]);

  useEffect(() => {
    dirtyRef.current = true;
  }, [s.theme]);

  // Keyboard shortcuts, active when a keyboard is attached.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.getAttribute('role') === 'slider')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        setHidden(!uiHiddenRef.current);
      } else if (e.key === '0') {
        fitRef.current();
      } else if (e.key === '[' || e.key === ']') {
        const p = sizeToPosition(settings.value.brushSize) + (e.key === ']' ? 0.04 : -0.04);
        updateSettings({ brushSize: positionToSize(clamp(p, 0, 1)) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const clearCanvas = (): void => {
    rendererRef.current?.clearDocument();
    dirtyRef.current = true;
    setConfirmClear(false);
  };

  const showInstallHint = isIOS && !isStandalone() && !s.installHintDismissed;

  return (
    <div class="canvas-screen">
      <div ref={hostRef} class="canvas-host" />

      {!uiHidden && (
        <>
          <nav class="topbar" aria-label={t('app.name')}>
            <a class="icon-btn" href="#/diagnostics" aria-label={t('bar.diagnostics')} title={t('bar.diagnostics')}>
              <Icon name="diagnostics" />
            </a>
            <button
              class="icon-btn"
              aria-label={t('bar.settings')}
              title={t('bar.settings')}
              onClick={() => setShowSettings(true)}
            >
              <Icon name="settings" />
            </button>
            <span
              class="view-status ltr"
              role="status"
              aria-label={t('bar.viewStatus', { zoom: viewStatus.zoom, angle: viewStatus.angle })}
            >
              {t('bar.viewShort', { zoom: viewStatus.zoom, angle: viewStatus.angle })}
            </span>
            <button
              class="icon-btn"
              aria-label={t('bar.fitView')}
              title={t('bar.fitView')}
              onClick={() => fitRef.current()}
            >
              <Icon name="fit" />
            </button>
            <button
              class="icon-btn"
              aria-label={t('bar.clear')}
              title={t('bar.clear')}
              onClick={() => setConfirmClear(true)}
            >
              <Icon name="clear" />
            </button>
            <button
              class="icon-btn"
              aria-label={t('bar.hideUi')}
              title={t('bar.hideUi')}
              onClick={() => setHidden(true)}
            >
              <Icon name="hide" />
            </button>
          </nav>

          <div class={`side-sliders ${s.leftHanded ? 'right' : ''}`}>
            <VSlider
              label={t('slider.size')}
              icon="size"
              value={s.brushSize}
              min={MIN_BRUSH}
              max={MAX_BRUSH}
              toValue={positionToSize}
              toPosition={sizeToPosition}
              format={(v) => t('unit.px', { value: num(v, v < 10 ? 1 : 0) })}
              onChange={(v) => updateSettings({ brushSize: v })}
            />
            <VSlider
              label={t('slider.opacity')}
              icon="opacity"
              value={s.brushOpacity}
              min={0.05}
              max={1}
              format={(v) => t('unit.percent', { value: num(v * 100) })}
              onChange={(v) => updateSettings({ brushOpacity: v })}
            />
          </div>
        </>
      )}

      {uiHidden && (
        <button
          class="icon-btn show-ui"
          aria-label={t('bar.showUi')}
          title={t('bar.showUi')}
          onClick={() => setHidden(false)}
        >
          <Icon name="show" />
        </button>
      )}

      {showInstallHint && !uiHidden && (
        <aside class="install-hint">
          <h2>{t('install.title')}</h2>
          <p>{t('install.body')}</p>
          <button class="btn primary" onClick={() => updateSettings({ installHintDismissed: true })}>
            {t('install.dismiss')}
          </button>
        </aside>
      )}

      {toast && (
        <div class="toast" role="status">
          {toast}
        </div>
      )}

      {showSettings && (
        <SettingsPanel
          rendererKind={rendererKind}
          docWidth={DOC_SIZE}
          docHeight={DOC_SIZE}
          onClose={() => setShowSettings(false)}
        />
      )}

      {confirmClear && (
        <ConfirmDialog
          title={t('clear.title')}
          body={t('clear.body')}
          confirmLabel={t('clear.confirm')}
          cancelLabel={t('common.cancel')}
          danger
          onConfirm={clearCanvas}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
  );
}
