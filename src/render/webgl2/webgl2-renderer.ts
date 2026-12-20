import type { Stamp } from '../../core/brush/types';
import type { ViewTransform } from '../../core/view/viewport';
import type { Renderer, Rgb, StrokeStyle } from '../renderer';
import { MERGE_FS, QUAD_VS, STAMP_FS, STAMP_VS, VIEW_FS, VIEW_VS } from './shaders';

const FLOATS_PER_STAMP = 6;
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
  readonly docWidth: number;
  readonly docHeight: number;
  desynchronized = false;

  private readonly gl: WebGL2RenderingContext;
  private cssWidth = 1;
  private cssHeight = 1;

  private stampProgram!: WebGLProgram;
  private mergeProgram!: WebGLProgram;
  private viewProgram!: WebGLProgram;
  private stampVao!: WebGLVertexArrayObject;
  private quadVao!: WebGLVertexArrayObject;
  private instanceBuffer!: WebGLBuffer;
  private cornerBuffer!: WebGLBuffer;
  private readonly instanceData = new Float32Array(MAX_BATCH * FLOATS_PER_STAMP);

  private layer!: Target;
  private stroke!: Target;
  private preview!: Target;

  private style: StrokeStyle = { color: [0, 0, 0], opacity: 1, hardness: 0.8 };
  private strokeActive = false;
  private previewDirty = false;
  private restoredCallback: (() => void) | null = null;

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
    docWidth: number,
    docHeight: number,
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
    if (docWidth > maxSize || docHeight > maxSize) {
      throw new Error(`Document ${docWidth}x${docHeight} exceeds MAX_TEXTURE_SIZE ${maxSize}`);
    }
    this.gl = gl;
    this.docWidth = docWidth;
    this.docHeight = docHeight;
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
      [2, 1, 8], // i_size
      [3, 1, 12], // i_angle
      [4, 1, 16], // i_aspect
      [5, 1, 20], // i_alpha
    ];
    for (const [location, size, offset] of layout) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);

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
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.docWidth, this.docHeight);
    gl.useProgram(this.stampProgram);
    gl.uniform2f(gl.getUniformLocation(this.stampProgram, 'u_docSize'), this.docWidth, this.docHeight);
    gl.uniform1f(gl.getUniformLocation(this.stampProgram, 'u_hardness'), this.style.hardness);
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
        data[o + 3] = s.angle;
        data[o + 4] = s.aspect;
        data[o + 5] = s.alpha;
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
    gl.uniform3f(gl.getUniformLocation(this.mergeProgram, 'u_color'), ...this.style.color);
    gl.uniform1f(gl.getUniformLocation(this.mergeProgram, 'u_opacity'), this.style.opacity);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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
    gl.uniform3f(gl.getUniformLocation(p, 'u_color'), ...this.style.color);
    gl.uniform1f(gl.getUniformLocation(p, 'u_opacity'), this.style.opacity);
    gl.uniform1f(gl.getUniformLocation(p, 'u_strokeActive'), this.strokeActive ? 1 : 0);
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
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    const gl = this.gl;
    for (const t of [this.layer, this.stroke, this.preview]) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }
    gl.deleteProgram(this.stampProgram);
    gl.deleteProgram(this.mergeProgram);
    gl.deleteProgram(this.viewProgram);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteBuffer(this.instanceBuffer);
    gl.deleteVertexArray(this.stampVao);
    gl.deleteVertexArray(this.quadVao);
  }
}
