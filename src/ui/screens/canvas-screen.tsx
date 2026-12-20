import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Painter, type PainterState } from '../../app/painter';
import { findBrush } from '../../core/brush/presets';
import { brushAssets } from '../../core/brush/shapes';
import type { Rgb, ToolMode } from '../../core/brush/types';
import { clamp, monotoneCurve } from '../../core/math/curve';
import { TILE_SIZE } from '../../core/tiles/tile-grid';
import { fitView, rotationDegrees, type ViewTransform } from '../../core/view/viewport';
import { num, t, type MessageKey } from '../../i18n';
import { CanvasInput } from '../../input/canvas-input';
import { isIOS, isStandalone } from '../../platform/env';
import { createRenderer } from '../../render/create';
import { createDeflateCodec } from '../../storage/deflate';
import { settings, updateSettings } from '../../storage/settings';
import { BrushStroke } from '../../tools/brush-stroke';
import { ConfirmDialog } from '../components/dialog';
import { Icon, type IconName } from '../components/icon';
import { VSlider } from '../components/vslider';
import { cssColor, paletteColor } from '../palette';
import { BrushPanel, brushName } from '../panels/brush-panel';
import { ColorPanel } from '../panels/color-panel';
import { LayersPanel } from '../panels/layers-panel';
import { SettingsPanel } from '../panels/settings-panel';

/** Default document size; canvas presets arrive with the gallery. */
const DOC_SIZE = 2048;
const BACKGROUND: Record<'dark' | 'light', Rgb> = {
  dark: [0.086, 0.09, 0.106],
  light: [0.835, 0.843, 0.859],
};
const MIN_BRUSH = 1;
const MAX_BRUSH = 240;

const sizeToPosition = (v: number): number => Math.log(v / MIN_BRUSH) / Math.log(MAX_BRUSH / MIN_BRUSH);
const positionToSize = (p: number): number => MIN_BRUSH * Math.pow(MAX_BRUSH / MIN_BRUSH, p);

const TOOLS: ReadonlyArray<{ mode: ToolMode; icon: IconName; label: MessageKey }> = [
  { mode: 'paint', icon: 'brush', label: 'tool.paint' },
  { mode: 'erase', icon: 'eraser', label: 'tool.erase' },
  { mode: 'smudge', icon: 'smudge', label: 'tool.smudge' },
];

type Panel = 'settings' | 'brushes' | 'color' | 'clear' | null;

export function CanvasScreen(): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const painterRef = useRef<Painter | null>(null);
  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1, rotation: 0 });
  const dirtyRef = useRef(true);
  const inputRef = useRef<CanvasInput | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const strokeActiveRef = useRef(false);
  const uiHiddenRef = useRef(false);
  const stateRef = useRef<PainterState | null>(null);

  const [rendererKind, setRendererKind] = useState<'webgl2' | 'canvas2d'>('webgl2');
  const [viewStatus, setViewStatus] = useState({ zoom: 100, angle: 0 });
  const [painterState, setPainterState] = useState<PainterState | null>(null);
  const [showLayers, setShowLayers] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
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

  const undo = (): void => {
    if (strokeActiveRef.current) return;
    if (!stateRef.current?.canUndo) showToast('toast.undoLimit');
    painterRef.current?.undo();
  };
  const redo = (): void => {
    if (!strokeActiveRef.current) painterRef.current?.redo();
  };

  // Renderer, painter, input and frame loop live for the lifetime of the screen.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const forced = new URLSearchParams(location.search).get('renderer') === '2d' ? 'canvas2d' : 'auto';
    const renderer = createRenderer(
      () => host.appendChild(document.createElement('canvas')),
      { docWidth: DOC_SIZE, docHeight: DOC_SIZE, tileSize: TILE_SIZE, assets: brushAssets() },
      forced,
    );
    const painter = new Painter(renderer, {
      tileSize: TILE_SIZE,
      codec: createDeflateCodec(),
      deviceMemoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      firstLayerName: t('layers.defaultName', { n: 1 }),
      onState: (state) => {
        stateRef.current = state;
        setPainterState(state);
      },
      onRepaint: () => {
        dirtyRef.current = true;
      },
    });
    stateRef.current = painter.state;
    setPainterState(painter.state);
    painterRef.current = painter;
    setRendererKind(renderer.kind);
    if (renderer.kind === 'canvas2d') showToast('toast.limitedRenderer');
    // The GPU surface can be taken away at any time; repaint it from the CPU copy.
    renderer.onContextRestored(() => painter.restoreSurfaces());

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
    const fit = (): void => {
      // Leave room for the bars and the side sliders unless the interface is hidden.
      const slider = settings.value.leftHanded ? 'right' : 'left';
      const insets = uiHiddenRef.current
        ? 16
        : { top: 64, bottom: 68, left: slider === 'left' ? 66 : 12, right: slider === 'right' ? 66 : 12 };
      setView(fitView(DOC_SIZE, DOC_SIZE, host.clientWidth, host.clientHeight, insets));
    };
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
    let strokeSurface = '';
    const input = new CanvasInput(
      host,
      {
        getView: () => viewRef.current,
        setView,
        strokeStart: (sample) => {
          const target = painter.strokeTarget();
          if (!target.ok) {
            if (target.reason === 'locked') showToast('toast.layerLocked');
            else if (target.reason === 'hidden') showToast('toast.layerHidden');
            else if (target.reason === 'group') showToast('toast.groupSelected');
            return;
          }
          const cfg = settings.value;
          strokeSurface = target.surface;
          stroke = new BrushStroke(
            renderer,
            painter.grid,
            viewRef.current,
            {
              surface: target.surface,
              alphaLock: target.alphaLock,
              onMask: target.onMask,
              brush: findBrush(cfg.brushId),
              tool: cfg.tool,
              size: cfg.brushSize,
              opacity: cfg.brushOpacity,
              color: paletteColor(cfg.colorIndex),
              pressure: { curve: monotoneCurve(cfg.pressureCurve), defaultPressure: cfg.defaultPressure },
              prediction: cfg.prediction,
              stabilizer: cfg.stabilizer,
            },
            painter.sampler(target.surface),
            sample,
          );
          strokeActiveRef.current = true;
          dirtyRef.current = true;
        },
        strokeMove: (samples, predicted) => {
          stroke?.move(samples, predicted);
          dirtyRef.current = true;
        },
        strokeEnd: () => {
          if (stroke) painter.commitStroke(strokeSurface, stroke.end());
          stroke = null;
          strokeActiveRef.current = false;
          dirtyRef.current = true;
        },
        strokeCancel: () => {
          stroke?.cancel();
          stroke = null;
          strokeActiveRef.current = false;
          dirtyRef.current = true;
        },
        multiTap: (fingers) => {
          const cfg = settings.value;
          if (fingers === 2 && cfg.twoFingerTapUndo) undo();
          else if (fingers === 3 && cfg.threeFingerTapRedo) redo();
          else if (fingers === 4 && cfg.fourFingerTapHidesUi) setHidden(!uiHiddenRef.current);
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
        const { ops, revision } = painter.frame;
        renderer.render(viewRef.current, BACKGROUND[settings.value.theme], ops, revision);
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
      painterRef.current = null;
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
      const key = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (key === 'y') {
          e.preventDefault();
          redo();
        }
        return;
      }
      if (e.altKey) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        setHidden(!uiHiddenRef.current);
      } else if (key === '0') {
        fitRef.current();
      } else if (key === 'b') {
        updateSettings({ tool: 'paint' });
      } else if (key === 'e') {
        updateSettings({ tool: 'erase' });
      } else if (key === 's') {
        updateSettings({ tool: 'smudge' });
      } else if (key === '[' || key === ']') {
        const p = sizeToPosition(settings.value.brushSize) + (key === ']' ? 0.04 : -0.04);
        updateSettings({ brushSize: positionToSize(clamp(p, 0, 1)) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const clearLayer = (): void => {
    const painter = painterRef.current;
    const doc = stateRef.current?.doc;
    if (painter && doc) painter.clear(doc.activeId);
    setPanel(null);
  };

  const showInstallHint = isIOS && !isStandalone() && !s.installHintDismissed;
  const barButton = (icon: IconName, label: MessageKey, onClick: () => void, disabled = false): JSX.Element => (
    <button class="icon-btn" aria-label={t(label)} title={t(label)} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );

  return (
    <div class="canvas-screen">
      <div ref={hostRef} class="canvas-host" />

      {!uiHidden && (
        <>
          <nav class="topbar" aria-label={t('app.name')}>
            {barButton('undo', 'bar.undo', undo, !painterState?.canUndo)}
            {barButton('redo', 'bar.redo', redo, !painterState?.canRedo)}
            <span class="bar-sep" />
            <span
              class="view-status ltr"
              role="status"
              aria-label={t('bar.viewStatus', { zoom: viewStatus.zoom, angle: viewStatus.angle })}
            >
              {t('bar.viewShort', { zoom: viewStatus.zoom, angle: viewStatus.angle })}
            </span>
            {barButton('fit', 'bar.fitView', () => fitRef.current())}
            {barButton('clear', 'bar.clear', () => setPanel('clear'))}
            {barButton('settings', 'bar.settings', () => setPanel('settings'))}
            {barButton('hide', 'bar.hideUi', () => setHidden(true))}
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

          <nav class="toolbar" aria-label={t('tool.paint')}>
            {TOOLS.map((tool) => (
              <button
                key={tool.mode}
                class="icon-btn"
                aria-label={t(tool.label)}
                title={t(tool.label)}
                aria-pressed={s.tool === tool.mode}
                onClick={() => updateSettings({ tool: tool.mode })}
              >
                <Icon name={tool.icon} />
              </button>
            ))}
            <span class="bar-sep" />
            <button
              class="brush-btn"
              aria-label={t('tool.brushList')}
              title={t('tool.brushList')}
              onClick={() => setPanel('brushes')}
            >
              <span>{brushName(s.brushId)}</span>
              <Icon name="chevron" />
            </button>
            <button
              class="icon-btn"
              aria-label={t('tool.layers')}
              title={t('tool.layers')}
              aria-pressed={showLayers}
              onClick={() => setShowLayers(!showLayers)}
            >
              <Icon name="layers" />
            </button>
            <button class="color-btn" aria-label={t('tool.color')} title={t('tool.color')} onClick={() => setPanel('color')}>
              <i style={{ background: cssColor(paletteColor(s.colorIndex)) }} />
            </button>
          </nav>
        </>
      )}

      {showLayers && !uiHidden && painterState && painterRef.current && (
        <LayersPanel
          state={painterState}
          painter={painterRef.current}
          side={s.leftHanded ? 'left' : 'right'}
          onClose={() => setShowLayers(false)}
          onToast={showToast}
        />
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

      {panel === 'settings' && (
        <SettingsPanel
          rendererKind={rendererKind}
          docWidth={DOC_SIZE}
          docHeight={DOC_SIZE}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'brushes' && <BrushPanel onClose={() => setPanel(null)} />}
      {panel === 'color' && <ColorPanel onClose={() => setPanel(null)} />}
      {panel === 'clear' && (
        <ConfirmDialog
          title={t('clear.title')}
          body={t('clear.body')}
          confirmLabel={t('clear.confirm')}
          cancelLabel={t('common.cancel')}
          danger
          onConfirm={clearLayer}
          onCancel={() => setPanel(null)}
        />
      )}
    </div>
  );
}
