import { GRAIN_SIZE, SHAPE_SIZE, TEXTURE_GRAINS, TEXTURE_SHAPES } from '../../core/brush/shapes';
import type { Stamp } from '../../core/brush/types';
import { extractTile, TileGrid, type Rect } from '../../core/tiles/tile-grid';
import { invert3, squareToQuad, type Quad } from '../../core/transform/homography';
import type { CompositeOp } from '../../core/document/composite';
import { BLEND_MODES, type BlendMode } from '../../core/document/model';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, RendererInit, Rgb, StrokeStyle } from '../renderer';
import { FLOAT_FS, HOLE_FS, LAYER_FS, MERGE_FS, QUAD_VS, STAMP_FS, STAMP_VS, VIEW_FS, VIEW_VS } from './shaders';

const FLOATS_PER_STAMP = 9;
const MAX_BATCH = 4096;

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('createShader failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? '';
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error('createProgram failed');
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(program) ?? ''}`);
  }
  return program;
}

export class WebGL2Renderer implements Renderer {
  readonly kind = 'webgl2' as const;
  readonly premultipliedTiles = true;
  readonly supportsDistort = true;
  readonly docWidth: number;
  readonly docHeight: number;
  desynchronized = false;

  private readonly gl: WebGL2RenderingContext;
  private readonly grid: TileGrid;
  private cssWidth = 1;
  private cssHeight = 1;

  private stampProgram!: WebGLProgram;
  private mergeProgram!: WebGLProgram;
  private viewProgram!: WebGLProgram;
  private layerProgram!: WebGLProgram;
  private holeProgram!: WebGLProgram;
  private floatProgram!: WebGLProgram;
  private stampVao!: WebGLVertexArrayObject;
  private quadVao!: WebGLVertexArrayObject;
  private instanceBuffer!: WebGLBuffer;
  private cornerBuffer!: WebGLBuffer;
  private shapeTexture!: WebGLTexture;
  private grainTextures: WebGLTexture[] = [];
  private readonly instanceData = new Float32Array(MAX_BATCH * FLOATS_PER_STAMP);
  private readonly blankTile: Uint8Array;

  private readonly surfaces = new Map<string, Target>();
  private stroke!: Target;
  private preview!: Target;
  /** Ping-pong buffers the layer stack is accumulated in. */
  private accum!: [Target, Target];
  /** Second pair for a group's isolated contents; allocated when first needed. */
  private groupPair: [Target, Target] | null = null;
  /** Everything below the layer being painted, reused for the length of a stroke. */
  private belowCache: Target | null = null;
  private belowKey = '';
  /** 1x1 transparent texture standing in for "nothing" and for unused samplers. */
  private blank!: WebGLTexture;
  private finalImage: Target | null = null;
  private finalValid = false;
  /** Selection coverage (R8), allocated when a selection is first set. */
  private selectionTexture: WebGLTexture | null = null;
  private hasSelection = false;
  /** Copy of the lifted pixels while they are being repositioned. */
  private floatSource: Target | null = null;
  private floatActive = false;
  /** Other layers moved along with the float: what each looks like for now. */
  private readonly companions = new Map<string, Target>();
  private finalKey = '';
  /** Bumped whenever any surface's pixels change. */
  private contentRevision = 0;

  private style: StrokeStyle = {
    target: '',
    mode: 'paint',
    alphaLock: false,
    opacity: 1,
    shape: 'round',
    hardness: 0.8,
    grain: 'none',
    grainScale: 256,
    grainStrength: 0,
  };
  private strokeActive = false;
  private previewDirty = false;
  private restoredCallback: (() => void) | null = null;
  private disposed = false;

  private readonly onLost = (e: Event): void => {
    e.preventDefault();
  };
  private readonly onRestored = (): void => {
    this.surfaces.clear();
    this.groupPair = null;
    this.belowCache = null;
    this.belowKey = '';
    this.finalKey = '';
    this.finalImage = null;
    this.finalValid = false;
    this.selectionTexture = null;
    this.hasSelection = false;
    this.floatSource = null;
    this.floatActive = false;
    this.initResources();
    this.strokeActive = false;
    this.restoredCallback?.();
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly init: RendererInit,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      desynchronized: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (init.docWidth > maxSize || init.docHeight > maxSize) {
      throw new Error(`Document ${init.docWidth}x${init.docHeight} exceeds MAX_TEXTURE_SIZE ${maxSize}`);
    }
    this.gl = gl;
    this.docWidth = init.docWidth;
    this.docHeight = init.docHeight;
    this.grid = new TileGrid(init.docWidth, init.docHeight, init.tileSize);
    this.blankTile = new Uint8Array(init.tileSize * init.tileSize * 4);
    this.desynchronized = Boolean(
      (gl.getContextAttributes() as (WebGLContextAttributes & { desynchronized?: boolean }) | null)?.desynchronized,
    );
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.initResources();
  }

  private createTarget(): Target {
    const gl = this.gl;
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) throw new Error('Failed to allocate render target');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.docWidth, this.docHeight);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Framebuffer incomplete');
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, framebuffer };
  }

  private createBrushTextures(): void {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    const shapes = gl.createTexture();
    if (!shapes) throw new Error('Failed to allocate shape texture');
    this.shapeTexture = shapes;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, shapes);
    const levels = Math.floor(Math.log2(SHAPE_SIZE)) + 1;
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.R8, SHAPE_SIZE, SHAPE_SIZE, TEXTURE_SHAPES.length);
    TEXTURE_SHAPES.forEach((id, layer) => {
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SHAPE_SIZE, SHAPE_SIZE, 1, gl.RED, gl.UNSIGNED_BYTE,
        this.init.assets.shapes[id],
      );
    });
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.grainTextures = TEXTURE_GRAINS.map((id) => {
      const texture = gl.createTexture();
      if (!texture) throw new Error('Failed to allocate grain texture');
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const grainLevels = Math.floor(Math.log2(GRAIN_SIZE)) + 1;
      gl.texStorage2D(gl.TEXTURE_2D, grainLevels, gl.R8, GRAIN_SIZE, GRAIN_SIZE);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRAIN_SIZE, GRAIN_SIZE, gl.RED, gl.UNSIGNED_BYTE, this.init.assets.grains[id]);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      return texture;
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  private initResources(): void {
    const gl = this.gl;
    this.stampProgram = link(gl, STAMP_VS, STAMP_FS);
    this.mergeProgram = link(gl, QUAD_VS, MERGE_FS);
    this.viewProgram = link(gl, VIEW_VS, VIEW_FS);
    this.layerProgram = link(gl, QUAD_VS, LAYER_FS);
    this.holeProgram = link(gl, QUAD_VS, HOLE_FS);
    this.floatProgram = link(gl, QUAD_VS, FLOAT_FS);

    const corners = gl.createBuffer();
    const instances = gl.createBuffer();
    const stampVao = gl.createVertexArray();
    const quadVao = gl.createVertexArray();
    if (!corners || !instances || !stampVao || !quadVao) throw new Error('Failed to allocate buffers');
    this.cornerBuffer = corners;
    this.instanceBuffer = instances;
    this.stampVao = stampVao;
    this.quadVao = quadVao;

    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(stampVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_STAMP * 4;
    const layout: Array<[number, number, number]> = [
      [1, 2, 0], // i_pos
      [2, 2, 8], // i_shape (size, roundness)
      [3, 2, 16], // i_angleAlpha
      [4, 3, 24], // i_color
    ];
    for (const [location, size, offset] of layout) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);

    this.createBrushTextures();
    const blank = gl.createTexture();
    if (!blank) throw new Error('Failed to allocate blank texture');
    this.blank = blank;
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.stroke = this.createTarget();
    this.preview = this.createTarget();
    this.accum = [this.createTarget(), this.createTarget()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
  }

  onContextRestored(cb: () => void): void {
    this.restoredCallback = cb;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  private clearTarget(target: Target): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private drawStamps(target: Target, stamps: readonly Stamp[]): void {
    if (stamps.length === 0) return;
    const gl = this.gl;
    const p = this.stampProgram;
    const style = this.style;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(p);
    gl.uniform2f(gl.getUniformLocation(p, 'u_docSize'), this.docWidth, this.docHeight);
    gl.uniform1f(gl.getUniformLocation(p, 'u_hardness'), style.hardness);
    const shapeLayer = style.shape === 'round' ? -1 : TEXTURE_SHAPES.indexOf(style.shape);
    gl.uniform1i(gl.getUniformLocation(p, 'u_shape'), shapeLayer);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.shapeTexture);
    gl.uniform1i(gl.getUniformLocation(p, 'u_shapes'), 0);
    const grainIndex = style.grain === 'none' ? -1 : TEXTURE_GRAINS.indexOf(style.grain);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.grainTextures[Math.max(0, grainIndex)]!);
    gl.uniform1i(gl.getUniformLocation(p, 'u_grain'), 1);
    gl.uniform1f(gl.getUniformLocation(p, 'u_grainStrength'), grainIndex < 0 ? 0 : style.grainStrength);
    gl.uniform1f(gl.getUniformLocation(p, 'u_grainScale'), Math.max(8, style.grainScale));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.stampVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    const data = this.instanceData;
    for (let start = 0; start < stamps.length; start += MAX_BATCH) {
      const count = Math.min(MAX_BATCH, stamps.length - start);
      for (let i = 0; i < count; i++) {
        const s = stamps[start + i]!;
        const o = i * FLOATS_PER_STAMP;
        data[o] = s.x;
        data[o + 1] = s.y;
        data[o + 2] = s.size;
        data[o + 3] = s.roundness;
        data[o + 4] = s.angle;
        data[o + 5] = s.alpha;
        data[o + 6] = s.r;
        data[o + 7] = s.g;
        data[o + 8] = s.b;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * FLOATS_PER_STAMP);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  beginStroke(style: StrokeStyle): void {
    this.style = style;
    this.clearTarget(this.stroke);
    this.clearTarget(this.preview);
    this.previewDirty = false;
    this.strokeActive = true;
  }

  addStamps(stamps: readonly Stamp[]): void {
    if (!this.strokeActive) return;
    this.drawStamps(this.stroke, stamps);
  }

  setPreviewStamps(stamps: readonly Stamp[]): void {
    if (!this.strokeActive) return;
    if (this.previewDirty) this.clearTarget(this.preview);
    this.drawStamps(this.preview, stamps);
    this.previewDirty = stamps.length > 0;
  }

  createSurface(id: string): void {
    if (!this.surfaces.has(id)) this.surfaces.set(id, this.createTarget());
    this.contentRevision++;
  }

  deleteSurface(id: string): void {
    const target = this.surfaces.get(id);
    if (!target) return;
    this.gl.deleteTexture(target.texture);
    this.gl.deleteFramebuffer(target.framebuffer);
    this.surfaces.delete(id);
    this.contentRevision++;
  }

  hasSurface(id: string): boolean {
    return this.surfaces.has(id);
  }

  clearSurface(id: string): void {
    const target = this.surfaces.get(id);
    if (!target) return;
    this.clearTarget(target);
    this.contentRevision++;
  }

  /** Binds the selection for a program that has `u_selection` / `u_hasSelection`. */
  private bindSelection(program: WebGLProgram, unit: number, enabled: boolean): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, (enabled && this.selectionTexture) || this.blank);
    gl.uniform1i(gl.getUniformLocation(program, 'u_selection'), unit);
    gl.uniform1i(gl.getUniformLocation(program, 'u_hasSelection'), enabled && this.selectionTexture ? 1 : 0);
  }

  /** Draws `source` scaled by `opacity` (and by the selection when asked) into `into` with the current blend state. */
  private drawMerge(into: Target, source: WebGLTexture, opacity: number, useSelection: boolean): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(this.mergeProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(gl.getUniformLocation(this.mergeProgram, 'u_stroke'), 0);
    gl.uniform1f(gl.getUniformLocation(this.mergeProgram, 'u_opacity'), opacity);
    this.bindSelection(this.mergeProgram, 1, useSelection && this.hasSelection);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  commitStroke(): void {
    if (!this.strokeActive) return;
    this.strokeActive = false;
    const target = this.surfaces.get(this.style.target);
    if (!target) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    if (this.style.mode === 'erase') {
      // Erasing scales the target by (1 - stroke alpha) and adds nothing.
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    } else if (this.style.alphaLock) {
      // Colour lands only where the target already has paint; its alpha is untouched.
      gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    } else {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    this.drawMerge(target, this.stroke.texture, this.style.opacity, true);
    gl.disable(gl.BLEND);
    this.contentRevision++;
  }

  loadStroke(style: StrokeStyle, pixels: Uint8Array): void {
    const gl = this.gl;
    this.beginStroke(style);
    gl.bindTexture(gl.TEXTURE_2D, this.stroke.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.docWidth, this.docHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }

  setSelection(mask: Uint8Array | null): void {
    const gl = this.gl;
    this.hasSelection = mask !== null;
    if (!mask) return;
    if (!this.selectionTexture) {
      this.selectionTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.selectionTexture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, this.docWidth, this.docHeight);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.selectionTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.docWidth, this.docHeight, gl.RED, gl.UNSIGNED_BYTE, mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  beginFloat(surface: string): void {
    const source = this.surfaces.get(surface);
    if (!source) return;
    this.floatSource ??= this.createTarget();
    // The lifted copy is the surface limited to the selection.
    this.drawMerge(this.floatSource, source.texture, 1, true);
    this.beginStroke({ ...this.style, target: surface, mode: 'paint', alphaLock: false, opacity: 1 });
    this.floatActive = true;
  }

  setFloat(source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    if (!this.floatActive || !this.floatSource) return;
    this.drawMoved(this.stroke, this.floatSource.texture, source, quad);
  }

  setCompanion(surface: string, source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    const layer = this.surfaces.get(surface);
    if (!this.floatActive || !layer) return;
    let moved = this.companions.get(surface);
    if (!moved) this.companions.set(surface, (moved = this.createTarget()));
    this.drawMoved(moved, layer.texture, source, quad);
  }

  private dropCompanions(): void {
    for (const target of this.companions.values()) {
      this.gl.deleteTexture(target.texture);
      this.gl.deleteFramebuffer(target.framebuffer);
    }
    this.companions.clear();
  }

  /** Clears `into` and draws the part of `texture` inside `source` onto `quad`. */
  private drawMoved(into: Target, texture: WebGLTexture, source: { x: number; y: number; w: number; h: number }, quad: Quad): void {
    const inverse = invert3(squareToQuad(quad));
    this.clearTarget(into);
    if (!inverse) return;
    const gl = this.gl;
    const p = this.floatProgram;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(p, 'u_float'), 0);
    const m = inverse;
    // GLSL matrices are column-major; ours are row-major.
    gl.uniformMatrix3fv(gl.getUniformLocation(p, 'u_inverse'), false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
    gl.uniform4f(gl.getUniformLocation(p, 'u_source'), source.x, source.y, source.w, source.h);
    gl.uniform2f(gl.getUniformLocation(p, 'u_docSize'), this.docWidth, this.docHeight);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  commitFloat(): void {
    if (!this.floatActive) return;
    this.floatActive = false;
    this.strokeActive = false;
    for (const [surface, moved] of this.companions) {
      const layer = this.surfaces.get(surface);
      if (layer) this.copy(moved, layer);
    }
    this.dropCompanions();
    this.contentRevision++;
    const target = this.surfaces.get(this.style.target);
    if (!target) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    // Cut the lifted part out of the surface ...
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(this.holeProgram);
    this.bindSelection(this.holeProgram, 0, this.hasSelection);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    // ... and lay the repositioned copy over it.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawMerge(target, this.stroke.texture, 1, false);
    gl.disable(gl.BLEND);
    this.contentRevision++;
  }

  cancelFloat(): void {
    this.floatActive = false;
    this.strokeActive = false;
    this.dropCompanions();
  }

  cancelStroke(): void {
    this.strokeActive = false;
  }

  /**
   * Reads a rectangle of a buffer without blocking: the read is queued behind
   * everything drawn so far and lands in a pixel buffer, which is only mapped
   * once the GPU reports it is done.
   */
  private readRect(source: Target, block: Rect): Promise<Uint8Array> {
    const gl = this.gl;
    const byteLength = block.w * block.h * 4;
    const buffer = gl.createBuffer();
    if (!buffer) return Promise.reject(new Error('Failed to allocate read buffer'));
    gl.bindFramebuffer(gl.FRAMEBUFFER, source.framebuffer);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
    gl.readPixels(block.x, block.y, block.w, block.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!sync) {
      gl.deleteBuffer(buffer);
      return Promise.reject(new Error('fenceSync failed'));
    }
    return new Promise((resolve, reject) => {
      const poll = (): void => {
        if (this.disposed || gl.isContextLost()) {
          gl.deleteSync(sync);
          gl.deleteBuffer(buffer);
          reject(new Error('Rendering context lost during readback'));
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          setTimeout(poll, 4);
          return;
        }
        gl.deleteSync(sync);
        if (status === gl.WAIT_FAILED) {
          gl.deleteBuffer(buffer);
          reject(new Error('clientWaitSync failed'));
          return;
        }
        const pixels = new Uint8Array(byteLength);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.deleteBuffer(buffer);
        resolve(pixels);
      };
      setTimeout(poll, 0);
    });
  }

  readTiles(surface: string, indices: readonly number[]): Promise<Map<number, Uint8Array>> {
    const source = this.surfaces.get(surface);
    const block = this.grid.bounds(indices);
    if (!source || !block || this.gl.isContextLost()) return Promise.resolve(new Map());
    return this.readRect(source, block).then((pixels) => {
      const out = new Map<number, Uint8Array>();
      for (const index of indices) out.set(index, extractTile(pixels, block, this.grid.rect(index)));
      return out;
    });
  }

  private get whole(): Rect {
    return { x: 0, y: 0, w: this.docWidth, h: this.docHeight };
  }

  readSurface(surface: string): Promise<Uint8Array> {
    const source = this.surfaces.get(surface);
    if (!source || this.gl.isContextLost()) return Promise.resolve(new Uint8Array(this.docWidth * this.docHeight * 4));
    return this.readRect(source, this.whole);
  }

  readPicture(ops: readonly CompositeOp[], revision: number): Promise<Uint8Array> {
    const picture = this.gl.isContextLost() ? null : this.composite(ops, revision);
    if (!picture) return Promise.resolve(new Uint8Array(this.docWidth * this.docHeight * 4));
    return this.readRect(picture, this.whole);
  }

  pickColor(x: number, y: number, ops: readonly CompositeOp[], revision: number): Rgb | null {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.docWidth || py >= this.docHeight) return null;
    const gl = this.gl;
    const picture = gl.isContextLost() ? null : this.composite(ops, revision);
    if (!picture) return [1, 1, 1];
    const pixel = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, picture.framebuffer);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    // Premultiplied colour over white paper.
    const paper = 255 - pixel[3]!;
    return [(pixel[0]! + paper) / 255, (pixel[1]! + paper) / 255, (pixel[2]! + paper) / 255];
  }

  writeTile(surface: string, index: number, pixels: Uint8Array | null): void {
    const gl = this.gl;
    const target = this.surfaces.get(surface);
    if (!target || gl.isContextLost()) return;
    const r = this.grid.rect(index);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.texSubImage2D(
      gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE,
      pixels ?? this.blankTile.subarray(0, r.w * r.h * 4),
    );
    this.contentRevision++;
  }

  /** Draws one compositing step into `into`, reading the backdrop accumulated so far. */
  private drawLayer(
    into: Target,
    backdrop: WebGLTexture,
    source: WebGLTexture,
    opts: {
      opacity: number;
      blend: BlendMode;
      mask: WebGLTexture | null;
      clip: WebGLTexture | null;
      clipMask: WebGLTexture | null;
      strokeTarget: 0 | 1 | 2;
    },
  ): void {
    const gl = this.gl;
    const p = this.layerProgram;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(p);
    // Every sampler gets a texture; unused ones get the blank texture so a
    // stale binding can never alias the buffer being written.
    const textures: Array<[string, WebGLTexture | null]> = [
      ['u_backdrop', backdrop],
      ['u_layer', source],
      ['u_mask', opts.mask],
      ['u_clip', opts.clip],
      ['u_clipMask', opts.clipMask],
      ['u_stroke', opts.strokeTarget ? this.stroke.texture : null],
      ['u_preview', opts.strokeTarget && !this.floatActive ? this.preview.texture : null],
    ];
    textures.forEach(([name, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture ?? this.blank);
      gl.uniform1i(gl.getUniformLocation(p, name), unit);
    });
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), opts.opacity);
    gl.uniform1i(gl.getUniformLocation(p, 'u_blend'), BLEND_MODES.indexOf(opts.blend));
    gl.uniform1i(gl.getUniformLocation(p, 'u_hasMask'), opts.mask ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(p, 'u_hasClip'), opts.clip ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(p, 'u_hasClipMask'), opts.clipMask ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(p, 'u_strokeTarget'), opts.strokeTarget);
    this.bindSelection(p, textures.length, opts.strokeTarget !== 0 && this.hasSelection);
    gl.uniform1i(gl.getUniformLocation(p, 'u_strokeMode'), this.floatActive ? 3 : this.style.mode === 'erase' ? 2 : 1);
    gl.uniform1i(gl.getUniformLocation(p, 'u_alphaLock'), this.style.alphaLock ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'u_strokeOpacity'), this.style.opacity);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  /**
   * Runs compositing steps `from..to` on top of `start` (null = nothing) and
   * returns the buffer holding the result, or null when nothing was drawn.
   */
  private runOps(
    ops: readonly CompositeOp[],
    from: number,
    to: number,
    start: Target | null,
    withStroke: boolean,
  ): Target | null {
    const other = (pair: [Target, Target], current: Target | null): Target => (pair[0] === current ? pair[1] : pair[0]);
    let back = start;
    let outer: Target | null = null;
    let inGroup = false;
    for (let i = from; i < to; i++) {
      const op = ops[i]!;
      if (op.type === 'beginGroup') {
        this.groupPair ??= [this.createTarget(), this.createTarget()];
        outer = back;
        back = null;
        inGroup = true;
        continue;
      }
      if (op.type === 'endGroup') {
        const contents = back;
        back = outer;
        inGroup = false;
        if (!contents) continue;
        const into = other(this.accum, back);
        this.drawLayer(into, back?.texture ?? this.blank, contents.texture, {
          opacity: op.opacity,
          blend: op.blend,
          mask: null,
          clip: null,
          clipMask: null,
          strokeTarget: 0,
        });
        back = into;
        continue;
      }
      const source = this.companions.get(op.surface) ?? this.surfaces.get(op.surface);
      if (!source) continue;
      const live = withStroke && this.strokeActive;
      const strokeTarget = !live ? 0 : op.surface === this.style.target ? 1 : op.mask === this.style.target ? 2 : 0;
      const into = other(inGroup ? this.groupPair! : this.accum, back);
      this.drawLayer(into, back?.texture ?? this.blank, source.texture, {
        opacity: op.opacity,
        blend: op.blend,
        mask: op.mask ? (this.surfaces.get(op.mask)?.texture ?? null) : null,
        clip: op.clip ? ((this.companions.get(op.clip.surface) ?? this.surfaces.get(op.clip.surface))?.texture ?? null) : null,
        clipMask: op.clip?.mask ? (this.surfaces.get(op.clip.mask)?.texture ?? null) : null,
        strokeTarget,
      });
      back = into;
    }
    return back;
  }

  private copy(from: Target, to: Target): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.framebuffer);
    gl.blitFramebuffer(0, 0, this.docWidth, this.docHeight, 0, 0, this.docWidth, this.docHeight, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  flatten(ops: readonly CompositeOp[], into: string): void {
    const target = this.surfaces.get(into);
    if (!target) return;
    const result = this.runOps(ops, 0, ops.length, null, false);
    if (result) this.copy(result, target);
    else this.clearTarget(target);
    this.finalValid = false;
    this.belowKey = '';
    this.contentRevision++;
  }

  /** Index of the root-level step that contains the surface being painted, or -1. */
  private strokeStep(ops: readonly CompositeOp[]): number {
    let groupStart = -1;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]!;
      if (op.type === 'beginGroup') groupStart = i;
      else if (op.type === 'endGroup') groupStart = -1;
      else if (op.surface === this.style.target || op.mask === this.style.target) {
        return groupStart >= 0 ? groupStart : i;
      }
    }
    return -1;
  }

  /** Composites the document and returns the buffer holding the picture (null = empty). */
  private composite(ops: readonly CompositeOp[], revision: number): Target | null {
    const key = `${revision}:${this.contentRevision}`;
    if (!this.strokeActive) {
      if (this.finalValid && this.finalKey === key) return this.finalImage;
      this.finalImage = this.runOps(ops, 0, ops.length, null, false);
      this.finalKey = key;
      this.finalValid = true;
      return this.finalImage;
    }
    // While a stroke is in progress only the painted layer and those above it
    // change, so everything below is composited once and kept.
    this.finalValid = false;
    const step = this.strokeStep(ops);
    let start: Target | null = null;
    let from = 0;
    // Layers moved along with a float may lie anywhere in the stack, so nothing below is settled.
    if (step > 0 && this.companions.size === 0) {
      const belowKey = `${key}:${step}`;
      if (this.belowKey !== belowKey || !this.belowCache) {
        const below = this.runOps(ops, 0, step, null, false);
        this.belowCache ??= this.createTarget();
        if (below) this.copy(below, this.belowCache);
        else this.clearTarget(this.belowCache);
        this.belowKey = belowKey;
      }
      start = this.belowCache;
      from = step;
    }
    return this.runOps(ops, from, ops.length, start, true) ?? start;
  }

  render(view: ViewTransform, background: Rgb, ops: readonly CompositeOp[], revision: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const image = this.composite(ops, revision)?.texture ?? this.blank;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(background[0], background[1], background[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const p = this.viewProgram;
    gl.useProgram(p);
    gl.uniform2f(gl.getUniformLocation(p, 'u_docSize'), this.docWidth, this.docHeight);
    gl.uniform2f(gl.getUniformLocation(p, 'u_viewSize'), this.cssWidth, this.cssHeight);
    gl.uniform2f(gl.getUniformLocation(p, 'u_translate'), view.tx, view.ty);
    gl.uniform1f(gl.getUniformLocation(p, 'u_mirror'), view.flipped ? -1 : 1);
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_rotScale'),
      Math.cos(view.rotation) * view.scale,
      Math.sin(view.rotation) * view.scale,
    );
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, image);
    gl.uniform1i(gl.getUniformLocation(p, 'u_image'), 0);
    this.bindSelection(p, 1, this.hasSelection && !this.floatActive);
    const pixelsPerDoc = view.scale * (this.canvas.width / this.cssWidth);
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_texel'),
      1 / (this.docWidth * pixelsPerDoc),
      1 / (this.docHeight * pixelsPerDoc),
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_time'), (performance.now() / 1000) % 1000);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    const gl = this.gl;
    const targets = [this.stroke, this.preview, ...this.accum, ...(this.groupPair ?? []), ...this.surfaces.values()];
    if (this.belowCache) targets.push(this.belowCache);
    if (this.floatSource) targets.push(this.floatSource);
    gl.deleteTexture(this.selectionTexture);
    for (const t of targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }
    this.surfaces.clear();
    gl.deleteTexture(this.blank);
    gl.deleteTexture(this.shapeTexture);
    for (const t of this.grainTextures) gl.deleteTexture(t);
    for (const program of [
      this.stampProgram, this.mergeProgram, this.viewProgram, this.layerProgram, this.holeProgram, this.floatProgram,
    ]) {
      gl.deleteProgram(program);
    }
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.instanceBuffer);
    gl.deleteVertexArray(this.stampVao);
    gl.deleteVertexArray(this.quadVao);
  }
}
