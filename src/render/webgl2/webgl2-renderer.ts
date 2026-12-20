import { GRAIN_SIZE, SHAPE_SIZE, TEXTURE_GRAINS, TEXTURE_SHAPES } from '../../core/brush/shapes';
import type { Stamp } from '../../core/brush/types';
import { extractTile, TileGrid } from '../../core/tiles/tile-grid';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, RendererInit, Rgb, StrokeStyle } from '../renderer';
import { MERGE_FS, QUAD_VS, STAMP_FS, STAMP_VS, VIEW_FS, VIEW_VS } from './shaders';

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
  private stampVao!: WebGLVertexArrayObject;
  private quadVao!: WebGLVertexArrayObject;
  private instanceBuffer!: WebGLBuffer;
  private cornerBuffer!: WebGLBuffer;
  private shapeTexture!: WebGLTexture;
  private grainTextures: WebGLTexture[] = [];
  private readonly instanceData = new Float32Array(MAX_BATCH * FLOATS_PER_STAMP);
  private readonly blankTile: Uint8Array;

  private layer!: Target;
  private stroke!: Target;
  private preview!: Target;

  private style: StrokeStyle = {
    mode: 'paint',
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
    this.layer = this.createTarget();
    this.stroke = this.createTarget();
    this.preview = this.createTarget();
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

  commitStroke(): void {
    if (!this.strokeActive) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(this.mergeProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.stroke.texture);
    gl.uniform1i(gl.getUniformLocation(this.mergeProgram, 'u_stroke'), 0);
    gl.uniform1f(gl.getUniformLocation(this.mergeProgram, 'u_opacity'), this.style.opacity);
    gl.enable(gl.BLEND);
    // Erasing scales the layer by (1 - stroke alpha) and adds nothing.
    if (this.style.mode === 'erase') gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    this.strokeActive = false;
  }

  cancelStroke(): void {
    this.strokeActive = false;
  }

  clearDocument(): void {
    this.strokeActive = false;
    this.clearTarget(this.layer);
  }

  readTiles(indices: readonly number[]): Promise<Map<number, Uint8Array>> {
    const gl = this.gl;
    const block = this.grid.bounds(indices);
    if (!block || gl.isContextLost()) return Promise.resolve(new Map());
    const byteLength = block.w * block.h * 4;
    const buffer = gl.createBuffer();
    if (!buffer) return Promise.reject(new Error('Failed to allocate read buffer'));

    // The read is queued behind everything drawn so far and lands in a pixel
    // buffer; we only map it once the GPU says it is done, so drawing never waits.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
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
        const out = new Map<number, Uint8Array>();
        for (const index of indices) out.set(index, extractTile(pixels, block, this.grid.rect(index)));
        resolve(out);
      };
      setTimeout(poll, 0);
    });
  }

  writeTile(index: number, pixels: Uint8Array | null): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const r = this.grid.rect(index);
    gl.bindTexture(gl.TEXTURE_2D, this.layer.texture);
    gl.texSubImage2D(
      gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE,
      pixels ?? this.blankTile.subarray(0, r.w * r.h * 4),
    );
  }

  render(view: ViewTransform, background: Rgb): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(background[0], background[1], background[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const p = this.viewProgram;
    gl.useProgram(p);
    gl.uniform2f(gl.getUniformLocation(p, 'u_docSize'), this.docWidth, this.docHeight);
    gl.uniform2f(gl.getUniformLocation(p, 'u_viewSize'), this.cssWidth, this.cssHeight);
    gl.uniform2f(gl.getUniformLocation(p, 'u_translate'), view.tx, view.ty);
    gl.uniform2f(
      gl.getUniformLocation(p, 'u_rotScale'),
      Math.cos(view.rotation) * view.scale,
      Math.sin(view.rotation) * view.scale,
    );
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), this.style.opacity);
    const mode = !this.strokeActive ? 0 : this.style.mode === 'erase' ? 2 : 1;
    gl.uniform1i(gl.getUniformLocation(p, 'u_strokeMode'), mode);
    const bind = (unit: number, name: string, texture: WebGLTexture): void => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(p, name), unit);
    };
    bind(0, 'u_layer', this.layer.texture);
    bind(1, 'u_stroke', this.stroke.texture);
    bind(2, 'u_preview', this.preview.texture);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    const gl = this.gl;
    for (const t of [this.layer, this.stroke, this.preview]) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }
    gl.deleteTexture(this.shapeTexture);
    for (const t of this.grainTextures) gl.deleteTexture(t);
    gl.deleteProgram(this.stampProgram);
    gl.deleteProgram(this.mergeProgram);
    gl.deleteProgram(this.viewProgram);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.instanceBuffer);
    gl.deleteVertexArray(this.stampVao);
    gl.deleteVertexArray(this.quadVao);
  }
}
