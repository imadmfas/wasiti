import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { activeCopies, activeGuide, assistActive } from '../../app/assist';
import { imageOnDocument } from '../../app/import-image';
import { createSession, type SaveState, type Session } from '../../app/session';
import { createFloodService } from '../../app/flood-service';
import { Painter, type PainterState, type StrokeTarget } from '../../app/painter';
import { newTextOnDocument, prepareTextFont, retypedTextOnDocument, textTitle } from '../../app/text-raster';
import { brushAssets } from '../../core/brush/shapes';
import type { Rgb, ToolMode } from '../../core/brush/types';
import { pushRecent, rgbToHex, sameColor } from '../../core/color/convert';
import { createSnapper } from '../../core/guides/snap';
import { clamp, monotoneCurve } from '../../core/math/curve';
import { translateQuad, type Quad } from '../../core/transform/homography';
import { ellipseMask, polygonMask, rectMask } from '../../core/selection/mask';
import type { Shape } from '../../core/shapes/recognize';
import { TILE_SIZE } from '../../core/tiles/tile-grid';
import {
  docToScreen,
  fitView,
  flipView,
  rotationDegrees,
  screenToDoc,
  type Point,
  type ViewTransform,
} from '../../core/view/viewport';
import { num, t, type MessageKey } from '../../i18n';
import { CanvasInput, type RawSample } from '../../input/canvas-input';
import { isIOS, isStandalone } from '../../platform/env';
import { isNative, onBack } from '../../platform/native';
import { createRenderer } from '../../render/create';
import { premultiply, unpremultiply } from '../../core/export/pixels';
import { createDeflateCodec } from '../../storage/deflate';
import { currentFrame, frameIndices } from '../../core/document/animation';
import { getArt, loadArt, resizeArt, type ArtMeta, type LoadedArt } from '../../storage/gallery';
import { DEFAULT_SETTINGS, settings, updateSettings, type AppTool } from '../../storage/settings';
import { BrushStroke } from '../../tools/brush-stroke';
import { cssColor } from '../color-css';
import { ConfirmDialog } from '../components/dialog';
import { GuidesOverlay } from '../components/guides-overlay';
import { Timeline } from '../components/timeline';
import { Icon, type IconName } from '../components/icon';
import { TransformOverlay } from '../components/transform-overlay';
import { VSlider } from '../components/vslider';
import { AnimationPanel } from '../panels/animation-panel';
import { AssistPanel } from '../panels/assist-panel';
import { brushById, brushTitle } from '../brushes';
import { BrushEditor } from '../panels/brush-editor';
import { BrushPanel } from '../panels/brush-panel';
import { ColorPanel } from '../panels/color-panel';
import { FilePanel } from '../panels/file-panel';
import { AdjustPanel } from '../panels/adjust-panel';
import { LayersPanel } from '../panels/layers-panel';
import { SettingsPanel } from '../panels/settings-panel';
import { ResizeDialog } from '../panels/resize-dialog';
import { TextDialog } from '../panels/text-dialog';
import { ToolOptions, TransformBar } from '../panels/tool-options';

const BACKGROUND: Record<'dark' | 'light', Rgb> = {
  dark: [0.086, 0.09, 0.106],
  light: [0.835, 0.843, 0.859],
};
const MIN_BRUSH = 1;
const MAX_BRUSH = 240;
/** Holding still this long picks the colour under the pointer. */
const LONG_PRESS_MS = 480;
/** Movement (CSS px) that turns a press into a drag. */
const DRAG_SLOP = 8;
/** Resting this long at the end of a stroke asks for a clean shape. */
const SHAPE_HOLD_MS = 600;
/** Movement (CSS px) that still counts as resting. */
const REST_SLOP = 5;
/** A guided stroke commits to a direction after this much travel (CSS px). */
const SNAP_LOCK = 10;

const sizeToPosition = (v: number): number => Math.log(v / MIN_BRUSH) / Math.log(MAX_BRUSH / MIN_BRUSH);
const positionToSize = (p: number): number => MIN_BRUSH * Math.pow(MAX_BRUSH / MIN_BRUSH, p);

const TOOLS: ReadonlyArray<{ mode: AppTool; icon: IconName; label: MessageKey }> = [
  { mode: 'paint', icon: 'brush', label: 'tool.paint' },
  { mode: 'erase', icon: 'eraser', label: 'tool.erase' },
  { mode: 'smudge', icon: 'smudge', label: 'tool.smudge' },
  { mode: 'fill', icon: 'bucket', label: 'tool.fill' },
  { mode: 'gradient', icon: 'gradient', label: 'tool.gradient' },
  { mode: 'shape', icon: 'shape', label: 'tool.shape' },
  { mode: 'select', icon: 'select', label: 'tool.select' },
  { mode: 'text', icon: 'text', label: 'tool.text' },
];

const SHAPE_TOAST: Record<Shape['kind'], MessageKey> = {
  line: 'shape.line',
  circle: 'shape.circle',
  ellipse: 'shape.ellipse',
  triangle: 'shape.triangle',
  rectangle: 'shape.rectangle',
  quad: 'shape.quad',
};

const isBrushTool = (tool: AppTool): tool is ToolMode => tool === 'paint' || tool === 'erase' || tool === 'smudge';

type Panel = 'settings' | 'brushes' | 'brushEdit' | 'color' | 'clear' | 'assist' | 'file' | 'animation' | 'resize' | 'adjust' | null;

/** Shape being dragged out on the canvas, in document coordinates. */
type DragShape =
  | { kind: 'line'; a: Point; b: Point }
  | { kind: 'rect' | 'ellipse'; a: Point; b: Point }
  | { kind: 'lasso'; points: Point[] };

const BLOCK_TOAST: Record<Extract<StrokeTarget, { ok: false }>['reason'], MessageKey | null> = {
  locked: 'toast.layerLocked',
  hidden: 'toast.layerHidden',
  group: 'toast.groupSelected',
  transform: 'toast.transformActive',
  busy: null,
};

/** Opens a saved canvas: reads it from storage, then hands it to the drawing view. */
export function CanvasScreen({ artId }: { artId: string }): JSX.Element {
  const [opened, setOpened] = useState<{ meta: ArtMeta; loaded: LoadedArt | null } | 'missing' | null>(null);
  useEffect(() => {
    let current = true;
    setOpened(null);
    void (async () => {
      try {
        const meta = await getArt(artId);
        const loaded = meta ? await loadArt(artId) : null;
        if (current) setOpened(meta ? { meta, loaded } : 'missing');
      } catch (err) {
        console.warn('The canvas could not be opened.', err);
        if (current) setOpened('missing');
      }
    })();
    return () => {
      current = false;
    };
  }, [artId]);
  if (opened === null) {
    return (
      <div class="canvas-screen notice" role="status">
        {t('gallery.opening')}
      </div>
    );
  }
  if (opened === 'missing') {
    return (
      <div class="canvas-screen notice">
        <p>{t('gallery.missing')}</p>
        <a class="btn primary link" href="#/" onClick={() => updateSettings({ openArtId: '' })}>
          {t('file.gallery')}
        </a>
      </div>
    );
  }
  return <CanvasView key={opened.meta.id} meta={opened.meta} loaded={opened.loaded} />;
}

function CanvasView({ meta, loaded }: { meta: ArtMeta; loaded: LoadedArt | null }): JSX.Element {
  const docW = meta.width;
  const docH = meta.height;
  const sessionRef = useRef<Session | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [art, setArt] = useState<ArtMeta>(meta);
  const hostRef = useRef<HTMLDivElement>(null);
  const painterRef = useRef<Painter | null>(null);
  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1, rotation: 0 });
  const dirtyRef = useRef(true);
  const inputRef = useRef<CanvasInput | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const busyRef = useRef(false);
  const uiHiddenRef = useRef(false);
  const stateRef = useRef<PainterState | null>(null);
  const supportsDistortRef = useRef(true);

  const flipRef = useRef<() => void>(() => undefined);
  /** Move tool: touching another element adds it to those held instead of replacing them. */
  const [gathering, setGathering] = useState(false);
  const gatheringRef = useRef(false);
  gatheringRef.current = gathering;
  const [rendererKind, setRendererKind] = useState<'webgl2' | 'canvas2d'>('webgl2');
  const [perf, setPerf] = useState<{ fps: number; worst: number } | null>(null);
  const [view, setViewState] = useState<ViewTransform>(viewRef.current);
  const [painterState, setPainterState] = useState<PainterState | null>(null);
  const holding = painterState?.transform != null;
  // Gathering ends with the hold it belongs to.
  useEffect(() => {
    if (!holding) setGathering(false);
  }, [holding]);
  const [showLayers, setShowLayers] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragShape, setDragShape] = useState<DragShape | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number; color: Rgb } | null>(null);
  const [transformMode, setTransformMode] = useState<'free' | 'distort'>('free');
  const [textAt, setTextAt] = useState<Point | null>(null);
  /** Id of the text layer being retyped. */
  const [textEdit, setTextEdit] = useState<string | null>(null);
  const openTextEditRef = useRef<(id: string) => void>(() => undefined);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const playingRef = useRef(false);
  /** Set when this canvas has been replaced (resized into a new one): nothing more is saved to it. */
  const abandonedRef = useRef(false);
  const toastTimer = useRef<number>(0);

  const s = settings.value;

  const showText = (text: string): void => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  };
  const showToast = (key: MessageKey): void => showText(t(key));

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

  const reportBlock = (target: StrokeTarget): void => {
    if (target.ok) return;
    const key = BLOCK_TOAST[target.reason];
    if (key) showToast(key);
  };

  const undo = (): void => {
    if (busyRef.current) return;
    if (stateRef.current?.transform) return showToast('toast.transformActive');
    if (!stateRef.current?.canUndo) showToast('toast.undoLimit');
    painterRef.current?.undo();
  };
  const redo = (): void => {
    if (busyRef.current) return;
    if (stateRef.current?.transform) return showToast('toast.transformActive');
    painterRef.current?.redo();
  };

  /** Remembers the colour as used, for the recent colours list. */
  const noteColorUse = (): void => {
    const cfg = settings.value;
    if (!cfg.recentColors[0] || !sameColor(cfg.recentColors[0], cfg.color)) {
      updateSettings({ recentColors: pushRecent(cfg.recentColors, cfg.color) });
    }
  };

  // Renderer, painter, input and frame loop live for the lifetime of the screen.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const forced = new URLSearchParams(location.search).get('renderer') === '2d' ? 'canvas2d' : 'auto';
    const renderer = createRenderer(
      () => host.appendChild(document.createElement('canvas')),
      { docWidth: docW, docHeight: docH, tileSize: TILE_SIZE, assets: brushAssets() },
      forced,
    );
    const floodService = createFloodService();
    // Tiles written by the other renderer hold colour in the other form; convert once and save everything back.
    let initial: (LoadedArt & { resave?: boolean }) | null = loaded;
    if (initial && meta.premultiplied !== renderer.premultipliedTiles) {
      for (const tile of initial.tiles) (renderer.premultipliedTiles ? premultiply : unpremultiply)(tile.pixels);
      initial = { ...initial, resave: true };
    }
    const session = createSession(
      meta,
      () => painterRef.current,
      (state, latest) => {
        setSaveState(state);
        setArt(latest);
      },
    );
    sessionRef.current = session;
    updateSettings({ openArtId: meta.id });
    // Guides laid out for another canvas size would sit off the paper.
    const sizeKey = `${docW}x${docH}`;
    if (settings.value.assistFor !== sizeKey) {
      const place = (list: readonly number[]): number[] => list.map((v, i) => Math.round((v * (i % 2 === 0 ? docW : docH)) / 2048));
      updateSettings({
        assistFor: sizeKey,
        rulerLine: place(DEFAULT_SETTINGS.rulerLine),
        vanishing: place(DEFAULT_SETTINGS.vanishing),
        symmetryCenter: place(DEFAULT_SETTINGS.symmetryCenter),
      });
    }
    const saveOnHide = (): void => {
      if (document.visibilityState === 'hidden') void session.flush(true);
    };
    document.addEventListener('visibilitychange', saveOnHide);
    window.addEventListener('pagehide', saveOnHide);
    const painter = new Painter(renderer, {
      initial,
      onChange: () => session.schedule(),
      tileSize: TILE_SIZE,
      codec: createDeflateCodec(),
      deviceMemoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      firstLayerName: t('layers.defaultName', { n: 1 }),
      flood: floodService.flood,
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
    // A canvas opened for the first time has nothing on disk yet.
    session.schedule();
    supportsDistortRef.current = renderer.supportsDistort;
    setRendererKind(renderer.kind);
    if (renderer.kind === 'canvas2d') showToast('toast.limitedRenderer');
    // The GPU surface can be taken away at any time; repaint it from the CPU copy.
    renderer.onContextRestored(() => painter.restoreSurfaces());

    const setView = (v: ViewTransform): void => {
      viewRef.current = v;
      dirtyRef.current = true;
      setViewState(v);
    };
    flipRef.current = () => setView(flipView(viewRef.current, host.clientWidth));
    const fit = (): void => {
      // Leave room for the bars and the side sliders unless the interface is hidden.
      const slider = settings.value.leftHanded ? 'right' : 'left';
      const insets = uiHiddenRef.current
        ? 16
        : { top: stateRef.current?.doc.animation ? 116 : 64, bottom: 68, left: slider === 'left' ? 66 : 12, right: slider === 'right' ? 66 : 12 };
      setView(fitView(docW, docH, host.clientWidth, host.clientHeight, insets));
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

    // ---- one press on the canvas: a stroke, a tap, a drag or a colour pick ----

    type Action =
      | { kind: 'stroke'; stroke: BrushStroke; surface: string; smart: boolean }
      | { kind: 'pick' }
      /** Dragging an element picked with the move tool: its box follows the pointer. */
      | { kind: 'object'; start: Point; quad: Quad }
      | { kind: 'press'; tool: Exclude<AppTool, ToolMode | 'move'>; shape: DragShape | null };
    let action: Action | null = null;
    let pressStart: RawSample | null = null;
    let lastSample: RawSample | null = null;
    let moved = false;
    let longPress = 0;
    let shapeHold = 0;
    let rest: RawSample | null = null;

    const toDoc = (sample: RawSample): Point => screenToDoc(viewRef.current, sample.x, sample.y);

    const updatePicker = (sample: RawSample): void => {
      const color = painter.pickColor(toDoc(sample));
      setPicker(color ? { x: sample.x, y: sample.y, color } : null);
    };

    const finish = (): void => {
      window.clearTimeout(longPress);
      window.clearTimeout(shapeHold);
      rest = null;
      action = null;
      pressStart = null;
      lastSample = null;
      busyRef.current = false;
      setDragShape(null);
      dirtyRef.current = true;
    };

    /**
     * Runs `then` once the pointer has rested for `ms`. A timer that fires
     * late means the app itself was stalled, with motion possibly still
     * waiting to be handled, so that proves nothing and the wait starts over.
     * Returns a handle for `clearTimeout`; a restarted wait keeps it valid.
     */
    const afterRest = (ms: number, then: () => void): number => {
      const armed = performance.now();
      const id = window.setTimeout(() => {
        if (performance.now() - armed <= ms + 120) return then();
        const again = afterRest(ms, then);
        if (longPress === id) longPress = again;
        if (shapeHold === id) shapeHold = again;
      }, ms);
      return id;
    };

    const newStroke = (
      target: Extract<StrokeTarget, { ok: true }>,
      sample: RawSample,
      tool: ToolMode,
      snap: ReturnType<typeof createSnapper> | null,
    ): BrushStroke => {
      const cfg = settings.value;
      return new BrushStroke(
        renderer,
        painter.grid,
        viewRef.current,
        {
          surface: target.surface,
          alphaLock: target.alphaLock,
          onMask: target.onMask,
          brush: brushById(cfg.brushId),
          tool,
          size: cfg.brushSize,
          opacity: cfg.brushOpacity,
          color: cfg.color,
          pressure: { curve: monotoneCurve(cfg.pressureCurve), defaultPressure: cfg.defaultPressure },
          prediction: cfg.prediction,
          stabilizer: cfg.stabilizer,
          snap,
          copies: activeCopies(cfg),
        },
        painter.sampler(target.surface),
        sample,
      );
    };

    /** Shape tool: the dragged box becomes a line, rectangle or ellipse, outlined with the brush or filled. */
    const drawShape = (a: Point, b: Point, press: RawSample): void => {
      const cfg = settings.value;
      const kind = cfg.shapeKind;
      if (cfg.shapeFilled && kind !== 'line') {
        const mask = (kind === 'rect' ? rectMask : ellipseMask)(docW, docH, a.x, a.y, b.x, b.y);
        noteColorUse();
        return reportBlock(painter.fillMask(mask, cfg.color, cfg.brushOpacity));
      }
      const target = painter.strokeTarget();
      if (!target.ok) return reportBlock(target);
      const shape: Shape =
        kind === 'line'
          ? { kind: 'line', a, b }
          : kind === 'rect'
            ? { kind: 'rectangle', points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] }
            : { kind: 'ellipse', cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.abs(b.x - a.x) / 2, ry: Math.abs(b.y - a.y) / 2, rotation: 0 };
      const stroke = newStroke(target, press, 'paint', null);
      if (!stroke.drawShape(shape)) return stroke.cancel();
      painter.commitStroke(target.surface, stroke.end());
      noteColorUse();
    };

    const startBrush = (sample: RawSample, tool: ToolMode): void => {
      const target = painter.strokeTarget();
      if (!target.ok) return reportBlock(target);
      const cfg = settings.value;
      const guide = cfg.guideSnap ? activeGuide(cfg) : null;
      const snap = guide ? createSnapper(guide, toDoc(sample), SNAP_LOCK / viewRef.current.scale) : null;
      const stroke = newStroke(target, sample, tool, snap);
      // A guide already makes the stroke regular, and smudging has no outline to tidy.
      const smart = cfg.smartShapes && !snap && tool !== 'smudge';
      action = { kind: 'stroke', stroke, surface: target.surface, smart };
      // Holding the pointer still turns the press into a colour pick.
      longPress = afterRest(LONG_PRESS_MS, () => {
        if (action?.kind !== 'stroke' || moved) return;
        action.stroke.cancel();
        action = { kind: 'pick' };
        updatePicker(lastSample ?? sample);
        dirtyRef.current = true;
      });
    };

    /** Called when the pointer has rested at the end of a stroke: tidy it into a shape. */
    const holdForShape = (): void => {
      if (action?.kind !== 'stroke') return;
      const shape = action.stroke.snapToShape();
      if (!shape) return;
      showToast(SHAPE_TOAST[shape.kind]);
      dirtyRef.current = true;
    };

    /**
     * Move tool: a press outside the box being placed settles it, then takes
     * hold of whatever is painted under the pointer, on its own layer, ready
     * to be dragged in the same gesture.
     */
    let grabToken = 0;
    const grabObject = (sample: RawSample): void => {
      const point = toDoc(sample);
      pressStart = sample;
      lastSample = sample;
      moved = false;
      busyRef.current = true;
      const token = ++grabToken;
      void (async () => {
        // What is held now, lifted layer first, in case this press adds to it.
        const before = stateRef.current;
        const held = before?.transform && !before.hasSelection ? [before.doc.activeId, ...before.transform.companions] : [];
        if (before?.transform) painter.commitTransform();
        await painter.idle;
        // A newer press takes over if one began while pending work finished.
        if (grabToken !== token) return;
        const hit = painter.elementAt(point);
        const gather = gatheringRef.current && held.length > 0;
        if (!hit || hit.locked) {
          showToast(hit ? 'toast.elementLocked' : 'toast.nothingHere');
          // While gathering, a miss keeps hold of what was held.
          if (gather) {
            painter.selectNode(held[0]!);
            if (painter.beginTransform(held.slice(1)) === 'ok') setTransformMode('free');
          } else painter.deselect();
          return;
        }
        const together = gather ? [...held.filter((h) => h !== hit.id), hit.id] : [hit.id];
        if (together.length > Painter.MAX_HELD) {
          together.length = Painter.MAX_HELD;
          showToast('toast.gatherLimit');
        }
        painter.deselect();
        painter.selectNode(together[0]!);
        if (painter.beginTransform(together.slice(1)) !== 'ok') return;
        setTransformMode('free');
        const quad = painter.state.transform?.quad;
        // Still pressed: the element follows the pointer. A quick tap only takes hold of it.
        if (quad && pressStart === sample) action = { kind: 'object', start: point, quad };
        dirtyRef.current = true;
      })();
    };

    const shapeFor = (tool: Exclude<AppTool, ToolMode>, a: Point, b: Point, previous: DragShape | null): DragShape | null => {
      if (tool === 'gradient') return { kind: 'line', a, b };
      if (tool === 'shape') return { kind: settings.value.shapeKind, a, b };
      if (tool !== 'select') return null;
      const shape = settings.value.selectShape;
      if (shape === 'rect' || shape === 'ellipse') return { kind: shape, a, b };
      if (shape === 'lasso') {
        const points = previous?.kind === 'lasso' ? previous.points : [a];
        return { kind: 'lasso', points: [...points, b] };
      }
      return null;
    };

    const completePress = (tool: Exclude<AppTool, ToolMode>, shape: DragShape | null, at: Point): void => {
      const cfg = settings.value;
      const flood = { tolerance: cfg.fillTolerance, gap: cfg.fillGap };
      const reference = cfg.fillAllLayers ? 'all' : 'layer';
      if (tool === 'fill') {
        if (at.x < 0 || at.y < 0 || at.x >= docW || at.y >= docH) return showToast('toast.fillOutside');
        if (!painter.selectionCovers(at)) return showToast('toast.fillOutsideSelection');
        noteColorUse();
        void painter.fill(at, cfg.color, cfg.brushOpacity, flood, reference).then(reportBlock);
        return;
      }
      if (tool === 'text') {
        if (at.x < 0 || at.y < 0 || at.x >= docW || at.y >= docH) return showToast('toast.textOutside');
        // Touching text that is still editable opens it for retyping; anywhere else starts new text.
        const hit = painter.textAt(at);
        if (hit) {
          if (hit.locked) return showToast('toast.elementLocked');
          painter.selectNode(hit.id);
          openTextEditRef.current(hit.id);
          return;
        }
        setTextAt(at);
        return;
      }
      if (tool === 'shape') {
        if (!moved || !shape || shape.kind === 'lasso' || !pressStart) return;
        drawShape(shape.a, shape.b, pressStart);
        return;
      }
      if (tool === 'gradient') {
        if (shape?.kind !== 'line' || !moved) return;
        // "Previous colour" is the most recent colour other than the current one.
        const previous = cfg.recentColors.find((c) => !sameColor(c, cfg.color)) ?? [1, 1, 1];
        const end = cfg.gradientToTransparent ? null : previous;
        noteColorUse();
        reportBlock(painter.gradient(shape.a, shape.b, cfg.gradientKind, cfg.color, end, cfg.brushOpacity));
        return;
      }
      // Selection.
      if (cfg.selectShape === 'wand') {
        void painter.selectByColor(at, { tolerance: cfg.fillTolerance, gap: 0 }, reference, cfg.selectMode);
        return;
      }
      if (!moved || !shape) {
        // A tap with a shape tool clears the selection, as tapping outside one does.
        if (cfg.selectMode === 'replace') painter.deselect();
        return;
      }
      const mask =
        shape.kind === 'rect'
          ? rectMask(docW, docH, shape.a.x, shape.a.y, shape.b.x, shape.b.y)
          : shape.kind === 'ellipse'
            ? ellipseMask(docW, docH, shape.a.x, shape.a.y, shape.b.x, shape.b.y)
            : shape.kind === 'lasso'
              ? polygonMask(docW, docH, shape.points)
              : null;
      if (mask) painter.select(mask, cfg.selectMode);
    };

    const input = new CanvasInput(
      host,
      {
        getView: () => viewRef.current,
        setView,
        strokeStart: (sample) => {
          if (playingRef.current) return showToast('toast.playing');
          if (settings.value.tool === 'move') return grabObject(sample);
          if (stateRef.current?.transform) return showToast('toast.transformActive');
          pressStart = sample;
          lastSample = sample;
          moved = false;
          busyRef.current = true;
          const tool = settings.value.tool;
          if (isBrushTool(tool)) {
            startBrush(sample, tool);
            if (!action) finish();
          } else {
            action = { kind: 'press', tool, shape: null };
          }
          dirtyRef.current = true;
        },
        strokeMove: (samples, predicted) => {
          const last = samples[samples.length - 1];
          if (!action || !last || !pressStart) return;
          lastSample = last;
          if (!moved && Math.hypot(last.x - pressStart.x, last.y - pressStart.y) > DRAG_SLOP) {
            moved = true;
            window.clearTimeout(longPress);
          }
          if (action.kind === 'stroke') {
            action.stroke.move(samples, predicted);
            if (action.smart && moved && (!rest || Math.hypot(last.x - rest.x, last.y - rest.y) > REST_SLOP)) {
              rest = last;
              window.clearTimeout(shapeHold);
              shapeHold = afterRest(SHAPE_HOLD_MS, holdForShape);
            }
          } else if (action.kind === 'pick') {
            updatePicker(last);
          } else if (action.kind === 'object') {
            const now = toDoc(last);
            painter.setTransformQuad(translateQuad(action.quad, now.x - action.start.x, now.y - action.start.y));
          } else if (moved) {
            action.shape = shapeFor(action.tool, toDoc(pressStart), toDoc(last), action.shape);
            setDragShape(action.shape);
          }
          dirtyRef.current = true;
        },
        strokeEnd: () => {
          window.clearTimeout(shapeHold);
          const done = action;
          const at = lastSample ? toDoc(lastSample) : null;
          if (done?.kind === 'stroke') {
            painter.commitStroke(done.surface, done.stroke.end());
            if (settings.value.tool === 'paint') noteColorUse();
          } else if (done?.kind === 'pick') {
            const color = at ? painter.pickColor(at) : null;
            if (color) {
              updateSettings({ color });
              showText(t('toast.colorPicked', { hex: rgbToHex(color) }));
            }
            setPicker(null);
          } else if (done?.kind === 'press' && at) {
            completePress(done.tool, done.shape, at);
          }
          finish();
        },
        strokeCancel: () => {
          if (action?.kind === 'stroke') action.stroke.cancel();
          setPicker(null);
          finish();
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
    let lastAnts = 0;
    // Frame pacing while something is being redrawn, for the optional readout.
    let lastFrame = 0;
    let wasDrawing = false;
    let paced = { since: 0, frames: 0, total: 0, worst: 0 };
    const frame = (now: number): void => {
      const drawing = dirtyRef.current;
      if (settings.value.showPerf) {
        // Only gaps between two consecutive redrawn frames say how fast redrawing is.
        if (drawing && wasDrawing) {
          const gap = now - lastFrame;
          paced.frames++;
          paced.total += gap;
          paced.worst = Math.max(paced.worst, gap);
        }
        if (now - paced.since > 500) {
          if (paced.frames > 0) setPerf({ fps: Math.round((1000 * paced.frames) / paced.total), worst: Math.round(paced.worst) });
          paced = { since: now, frames: 0, total: 0, worst: 0 };
        }
      }
      wasDrawing = drawing;
      lastFrame = now;
      // The selection outline moves, so it is redrawn a few times a second.
      if (stateRef.current?.hasSelection && now - lastAnts > 120) {
        lastAnts = now;
        dirtyRef.current = true;
      }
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
      window.clearTimeout(longPress);
      window.clearTimeout(shapeHold);
      observer.disconnect();
      input.dispose();
      floodService.dispose();
      document.removeEventListener('visibilitychange', saveOnHide);
      window.removeEventListener('pagehide', saveOnHide);
      inputRef.current = null;
      // Save what is pending before the canvas and its pixels are let go.
      session.dispose();
      void (abandonedRef.current ? Promise.resolve() : session.flush()).finally(() => {
        if (painterRef.current === painter) painterRef.current = null;
        renderer.dispose();
        host.replaceChildren();
      });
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
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.getAttribute('role') === 'slider') return;
      const painter = painterRef.current;
      const key = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (key === 'y') {
          e.preventDefault();
          redo();
        } else if (key === 'd') {
          e.preventDefault();
          painter?.deselect();
        }
        return;
      }
      if (e.altKey) return;
      if (stateRef.current?.transform) {
        if (e.key === 'Enter') painter?.commitTransform();
        else if (e.key === 'Escape') painter?.cancelTransform();
        return;
      }
      const tools: Record<string, AppTool> = { b: 'paint', e: 'erase', s: 'smudge', g: 'fill', m: 'select', t: 'text', v: 'move', u: 'shape' };
      if (e.key === 'Tab') {
        e.preventDefault();
        setHidden(!uiHiddenRef.current);
      } else if (key === '0') {
        fitRef.current();
      } else if (key === 'h') {
        flipRef.current();
      } else if (tools[key]) {
        updateSettings({ tool: tools[key] });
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

  const beginTransform = (): void => {
    const result = painterRef.current?.beginTransform();
    if (result === 'ok') {
      setTransformMode('free');
      setShowLayers(false);
    } else if (result === 'empty') showToast('toast.transformEmpty');
    else if (result === 'locked') showToast('toast.layerLocked');
    else if (result === 'hidden') showToast('toast.layerHidden');
    else if (result === 'group') showToast('toast.groupSelected');
  };

  /** Puts the selection on its own layer (cut or copy) and opens it for placing. */
  const liftSelection = async (copy: boolean): Promise<void> => {
    const painter = painterRef.current;
    const doc = stateRef.current?.doc;
    if (!painter || !doc) return;
    const result = await painter.liftSelection(t('move.objectName', { n: num(doc.nextId) }), copy);
    if (result === 'ok') {
      updateSettings({ tool: 'move' });
      beginTransform();
    } else if (result === 'empty') showToast('toast.nothingSelected');
    else if (result === 'full') showToast('toast.layerLimit');
    else if (result === 'locked') showToast('toast.layerLocked');
    else if (result === 'hidden') showToast('toast.layerHidden');
    else if (result === 'group') showToast('toast.groupSelected');
  };

  /** Settles the element being placed and carries on with a copy of it, nudged aside so it can be seen. */
  const copyObject = async (): Promise<void> => {
    const painter = painterRef.current;
    const state = stateRef.current;
    if (!painter || !state?.transform) return;
    const partial = state.hasSelection;
    // A transform always works on the active layer.
    const sourceId = state.doc.activeId;
    const sourceName = state.doc.nodes.flatMap((n) => (n.kind === 'group' ? n.children : [n])).find((n) => n.id === sourceId)?.name ?? '';
    const name = t('move.copyName', { name: sourceName });
    if (partial) {
      // A selected part: copy it to a layer first, at its original place.
      painter.cancelTransform();
      const result = await painter.liftSelection(name, true);
      if (result !== 'ok') return showToast(result === 'full' ? 'toast.layerLimit' : 'toast.nothingSelected');
    } else {
      painter.commitTransform();
      await painter.idle;
      if (!painter.duplicate(sourceId, name)) return showToast('toast.layerLimit');
      await painter.idle;
    }
    if (painter.beginTransform() !== 'ok') return;
    setTransformMode('free');
    const quad = painter.state.transform?.quad;
    const nudge = 24 / viewRef.current.scale;
    if (quad) painter.setTransformQuad(translateQuad(quad, nudge, nudge));
  };

  /** Sets the typed text on a new layer at the tapped point and opens it for positioning. */
  const placeText = async (text: string): Promise<void> => {
    const at = textAt;
    const painter = painterRef.current;
    setTextAt(null);
    if (!at || !painter) return;
    const cfg = settings.value;
    const style = { size: cfg.textSize, weight: cfg.textWeight, align: cfg.textAlign, color: cfg.color };
    await prepareTextFont(style, text);
    const placed = newTextOnDocument(text, style, docW, docH, at.x, at.y);
    if (!placed) return;
    const result = await painter.addImageLayer(t('text.layerName', { text: textTitle(text) }), placed.pixels, placed.box, placed.source);
    if (result === 'full') return showToast('toast.layerLimit');
    if (result !== 'ok') return;
    noteColorUse();
    beginTransform();
  };

  /** Opens a text layer's words for retyping, with the size, weight and alignment it was set in. */
  const openTextEdit = (id: string): void => {
    const source = painterRef.current?.textOf(id);
    if (!source) return;
    updateSettings({ textSize: source.size, textWeight: source.weight, textAlign: source.align });
    setShowLayers(false);
    setTextEdit(id);
  };
  openTextEditRef.current = openTextEdit;

  /** Redraws the text layer from what was typed, in the place and at the scale it already had. */
  const retypeText = async (text: string, keepColor: boolean): Promise<void> => {
    const id = textEdit;
    const painter = painterRef.current;
    setTextEdit(null);
    const previous = id ? painter?.textOf(id) : null;
    if (!id || !painter || !previous) return;
    const cfg = settings.value;
    const style = { size: cfg.textSize, weight: cfg.textWeight, align: cfg.textAlign, color: keepColor ? previous.color : cfg.color };
    await prepareTextFont(style, text);
    const placed = retypedTextOnDocument(text, style, previous, docW, docH);
    if (!placed) return;
    const result = painter.replaceText(id, t('text.layerName', { text: textTitle(text) }), placed.pixels, placed.box, placed.source);
    if (result === 'locked') showToast('toast.layerLocked');
    else if (result === 'ok' && !keepColor) noteColorUse();
  };

  /** Brings a picture in as a new layer, fitted to the paper and ready to be placed. */
  const insertImage = async (file: File): Promise<void> => {
    const painter = painterRef.current;
    if (!painter) return;
    setPanel(null);
    try {
      const placed = await imageOnDocument(file, docW, docH);
      const base = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || t('file.insert.layer');
      const result = await painter.addImageLayer(base, placed.pixels, placed.box);
      if (result === 'full') return showToast('toast.layerLimit');
      if (result === 'ok') beginTransform();
    } catch (err) {
      console.warn('Image import failed.', err);
      showToast('toast.importFailed');
    }
  };

  // Playback: show each frame in turn without touching the document.
  playingRef.current = playing;
  const animation = painterState?.doc.animation ?? null;
  useEffect(() => {
    const painter = painterRef.current;
    if (!playing || !painter || !animation) return;
    let frame = stateRef.current ? currentFrame(stateRef.current.doc) : 0;
    const step = (): void => {
      const count = stateRef.current ? frameIndices(stateRef.current.doc).length : 0;
      if (count === 0) return;
      frame = (frame + 1) % count;
      setPlayhead(frame);
      painter.previewFrame(frame);
    };
    setPlayhead(frame);
    painter.previewFrame(frame);
    const timer = window.setInterval(step, 1000 / animation.fps);
    return () => {
      window.clearInterval(timer);
      painter.previewFrame(null);
    };
  }, [playing, animation?.fps]);
  // Playback ends when animation is switched off or anything else takes over the screen.
  useEffect(() => {
    if (playing && (!animation || panel !== null || painterState?.transform)) setPlaying(false);
  }, [playing, animation, panel, painterState?.transform]);

  // The timeline takes room at the top; fit the paper again when it appears or goes.
  const animated = animation !== null;
  const wasAnimated = useRef(animated);
  useEffect(() => {
    if (wasAnimated.current !== animated) fitRef.current();
    wasAnimated.current = animated;
  }, [animated]);

  const addFrame = (): void => {
    const painter = painterRef.current;
    const doc = stateRef.current?.doc;
    if (!painter || !doc) return;
    if (!painter.addFrame(t('anim.frameName', { n: num(doc.nodes.length + 1) }))) showToast('toast.layerLimit');
  };

  /** Replaces the canvas with a copy at the new size and opens that copy. */
  const applyResize = async (width: number, height: number, dx: number, dy: number): Promise<void> => {
    setPanel(null);
    showToast('toast.resizing');
    try {
      await sessionRef.current?.flush(true);
      const next = await resizeArt(art.id, width, height, dx, dy);
      if (!next) return showToast('toast.resizeFailed');
      abandonedRef.current = true;
      location.hash = `#/art/${next.id}`;
    } catch (err) {
      console.warn('Resizing the canvas failed.', err);
      showToast('toast.resizeFailed');
    }
  };

  const goGallery = async (): Promise<void> => {
    await sessionRef.current?.flush(true);
    updateSettings({ openArtId: '' });
    location.hash = '#/';
  };

  // The device's back button closes whatever is open, then leaves for the gallery.
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (playing) setPlaying(false);
    else if (textAt) setTextAt(null);
    else if (textEdit) setTextEdit(null);
    else if (panel === 'brushEdit') setPanel('brushes');
    else if (panel) setPanel(null);
    else if (showLayers) setShowLayers(false);
    else if (painterState?.transform) painterRef.current?.cancelTransform();
    else void goGallery();
    return true;
  };
  useEffect(() => onBack(() => backRef.current()), []);

  const painter = painterRef.current;
  const transform = painterState?.transform ?? null;
  const showInstallHint = isIOS && !isNative && !isStandalone() && !s.installHintDismissed;
  const barButton = (icon: IconName, label: MessageKey, onClick: () => void, disabled = false): JSX.Element => (
    <button class="icon-btn" aria-label={t(label)} title={t(label)} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );

  /** Outline of the shape being dragged, converted to screen space. */
  const drawDragShape = (shape: DragShape, look: string): JSX.Element => {
    const at = (p: Point): Point => docToScreen(view, p.x, p.y);
    if (shape.kind === 'line') {
      const a = at(shape.a);
      const b = at(shape.b);
      return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} class={look} />;
    }
    if (shape.kind === 'lasso') {
      return <polygon points={shape.points.map((p) => `${at(p).x},${at(p).y}`).join(' ')} class={look} />;
    }
    const { a, b } = shape;
    if (shape.kind === 'rect') {
      const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }].map(at);
      return <polygon points={corners.map((p) => `${p.x},${p.y}`).join(' ')} class={look} />;
    }
    const centre = at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    return (
      <ellipse
        cx={centre.x}
        cy={centre.y}
        rx={(Math.abs(b.x - a.x) / 2) * view.scale}
        ry={(Math.abs(b.y - a.y) / 2) * view.scale}
        transform={`rotate(${(view.rotation * 180) / Math.PI} ${centre.x} ${centre.y})`}
        class={look}
      />
    );
  };
  /** A dark line under the light one keeps the outline readable on any paper, without a filter. */
  const renderDragShape = (shape: DragShape): JSX.Element => (
    <>
      {drawDragShape(shape, 'shade')}
      {drawDragShape(shape, shape.kind === 'line' ? 'guide' : 'guide guide-fill')}
    </>
  );

  return (
    <div class="canvas-screen">
      <div ref={hostRef} class="canvas-host" />

      <GuidesOverlay view={view} docWidth={docW} docHeight={docH} handles={!uiHidden && !transform} />
      {dragShape && <svg class="overlay">{renderDragShape(dragShape)}</svg>}
      {transform && painter && (
        <TransformOverlay
          view={view}
          quad={transform.quad}
          mode={transformMode}
          onChange={(quad) => painter.setTransformQuad(quad)}
        />
      )}
      {picker && (
        <div
          class="picker"
          role="img"
          aria-label={t('eyedropper.label')}
          style={{ left: `${picker.x}px`, top: `${picker.y}px`, background: cssColor(picker.color) }}
        />
      )}

      {!uiHidden && (
        <>
          <nav class="topbar" aria-label={t('app.name')}>
            {barButton('gallery', 'bar.file', () => setPanel('file'))}
            {barButton('undo', 'bar.undo', undo, !painterState?.canUndo || transform !== null)}
            {barButton('redo', 'bar.redo', redo, !painterState?.canRedo || transform !== null)}
            <span class="bar-sep" />
            <span
              class="view-status ltr"
              role="status"
              aria-label={t(view.flipped ? 'bar.viewStatusFlipped' : 'bar.viewStatus', { zoom: Math.round(view.scale * 100), angle: rotationDegrees(view) })}
            >
              {t(view.flipped ? 'bar.viewShortFlipped' : 'bar.viewShort', { zoom: Math.round(view.scale * 100), angle: rotationDegrees(view) })}
            </span>
            {barButton('fit', 'bar.fitView', () => fitRef.current())}
            <button
              class="icon-btn"
              aria-label={t('bar.assist')}
              title={t('bar.assist')}
              aria-pressed={assistActive(s)}
              onClick={() => setPanel('assist')}
            >
              <Icon name="assist" />
            </button>
            {barButton('settings', 'bar.settings', () => setPanel('settings'))}
            {barButton('hide', 'bar.hideUi', () => setHidden(true))}
          </nav>

          {painter && painterState && animation && (
            <Timeline
              doc={painterState.doc}
              painter={painter}
              playing={playing}
              playhead={playhead}
              onPlay={setPlaying}
              onAdd={addFrame}
              onMore={() => setPanel('animation')}
            />
          )}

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

          {painter && painterState && transform && (
            <TransformBar
              state={painterState}
              painter={painter}
              mode={transformMode}
              canDistort={supportsDistortRef.current}
              onMode={setTransformMode}
              onToast={showToast}
              onCopy={() => void copyObject()}
              gathering={gathering}
              onGather={setGathering}
            />
          )}
          {painter && painterState && !transform && (
            <ToolOptions
            state={painterState}
            painter={painter}
            onToast={showToast}
            onBlocked={reportBlock}
            onLift={(copy) => void liftSelection(copy)}
          />
          )}

          <nav class="toolbar" aria-label={t('tool.paint')}>
            <div class="toolbar-group">
              {TOOLS.map((tool) => (
                <button
                  key={tool.mode}
                  class="icon-btn"
                  aria-label={t(tool.label)}
                  title={t(tool.label)}
                  aria-pressed={s.tool === tool.mode}
                  disabled={transform !== null && s.tool !== 'move'}
                  onClick={() => {
                    // Leaving the move tool settles the element it was holding.
                    if (transform) painter?.commitTransform();
                    updateSettings({ tool: tool.mode });
                  }}
                >
                  <Icon name={tool.icon} />
                </button>
              ))}
            </div>
            <div class="toolbar-group">
              <button
                class="icon-btn"
                aria-label={t('tool.move')}
                title={t('tool.move')}
                aria-pressed={s.tool === 'move'}
                onClick={() => {
                  if (s.tool === 'move') return;
                  updateSettings({ tool: 'move' });
                  // Start with what is already chosen: the selection, or the active layer.
                  if (!transform && painterRef.current?.beginTransform() === 'ok') setTransformMode('free');
                }}
              >
                <Icon name="move" />
              </button>
              <button
                class="brush-btn"
                aria-label={t('tool.brushList')}
                title={t('tool.brushList')}
                onClick={() => setPanel('brushes')}
              >
                <span>{brushTitle(s.brushId)}</span>
                <Icon name="chevron" />
              </button>
              <button
                class="icon-btn"
                aria-label={t('tool.layers')}
                title={t('tool.layers')}
                aria-pressed={showLayers}
                disabled={transform !== null}
                onClick={() => setShowLayers(!showLayers)}
              >
                <Icon name="layers" />
              </button>
              <button class="color-btn" aria-label={t('tool.color')} title={t('tool.color')} onClick={() => setPanel('color')}>
                <i style={{ background: cssColor(s.color) }} />
              </button>
            </div>
          </nav>
        </>
      )}

      {showLayers && !uiHidden && !transform && painterState && painter && (
        <LayersPanel
          state={painterState}
          painter={painter}
          side={s.leftHanded ? 'left' : 'right'}
          onClose={() => setShowLayers(false)}
          onToast={showToast}
          onClear={() => setPanel('clear')}
          onEditText={openTextEdit}
          onAdjust={() => {
            void painter.beginAdjust().then((result) => {
              if (result === 'ok') {
                setShowLayers(false);
                setPanel('adjust');
              } else if (result === 'empty') showToast('toast.transformEmpty');
              else reportBlock({ ok: false, reason: result });
            });
          }}
        />
      )}
      {panel === 'adjust' && painter && <AdjustPanel painter={painter} onClose={() => setPanel(null)} />}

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

      {s.showPerf && (
        <div class="perf" role="status">
          {t('perf.readout', {
            renderer: t(rendererKind === 'webgl2' ? 'perf.webgl2' : 'perf.canvas2d'),
            size: `${docW}×${docH}`,
            fps: perf?.fps ?? 0,
            worst: perf?.worst ?? 0,
          })}
        </div>
      )}
      {toast && (
        <div class="toast" role="status">
          {toast}
        </div>
      )}

      {panel === 'settings' && (
        <SettingsPanel
          rendererKind={rendererKind}
          docWidth={docW}
          docHeight={docH}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'brushes' && <BrushPanel onClose={() => setPanel(null)} onEdit={() => setPanel('brushEdit')} />}
      {panel === 'brushEdit' && <BrushEditor id={s.brushId} onClose={() => setPanel('brushes')} />}
      {panel === 'color' && <ColorPanel onClose={() => setPanel(null)} />}
      {panel === 'file' && painter && painterState && sessionRef.current && (
        <FilePanel
          art={art}
          saveState={saveState}
          painter={painter}
          doc={painterState.doc}
          session={sessionRef.current}
          busy={transform !== null}
          onGallery={() => void goGallery()}
          onInsertImage={(file) => void insertImage(file)}
          onResize={() => setPanel('resize')}
          onToast={showToast}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'animation' && painter && painterState && animation && (
        <AnimationPanel
          doc={painterState.doc}
          animation={animation}
          painter={painter}
          artName={art.name}
          onToast={showToast}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'resize' && painterState && (
        <ResizeDialog
          width={docW}
          height={docH}
          surfaces={painterState.surfaceCount}
          onApply={(width, height, dx, dy) => void applyResize(width, height, dx, dy)}
          onCancel={() => setPanel(null)}
        />
      )}
      {panel === 'assist' && (
        <AssistPanel docWidth={docW} docHeight={docH} flipped={view.flipped === true} onFlip={() => flipRef.current()} onClose={() => setPanel(null)} />
      )}
      {textAt && <TextDialog onConfirm={(text) => void placeText(text)} onCancel={() => setTextAt(null)} />}
      {textEdit && painter?.textOf(textEdit) && (
        <TextDialog
          edit={painter.textOf(textEdit)!}
          onConfirm={(text, keepColor) => void retypeText(text, keepColor)}
          onCancel={() => setTextEdit(null)}
        />
      )}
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
