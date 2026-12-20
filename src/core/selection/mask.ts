/** Selection masks: one byte per pixel, 0 = not selected, 255 = fully selected. */

export type CombineMode = 'replace' | 'add' | 'subtract';

/** Combines a new shape with the current selection; returns null when nothing is selected. */
export function combine(current: Uint8Array | null, shape: Uint8Array, mode: CombineMode): Uint8Array | null {
  const out = new Uint8Array(shape.length);
  let any = false;
  for (let i = 0; i < out.length; i++) {
    const a = current ? current[i]! : 0;
    const b = shape[i]!;
    const v = mode === 'replace' ? b : mode === 'add' ? Math.max(a, b) : Math.round((a * (255 - b)) / 255);
    out[i] = v;
    if (v) any = true;
  }
  return any ? out : null;
}

/** Selects everything that was not selected. A missing selection inverts to "everything". */
export function invert(current: Uint8Array | null, length: number): Uint8Array | null {
  const out = new Uint8Array(length);
  if (!current) return out.fill(255);
  let any = false;
  for (let i = 0; i < length; i++) {
    out[i] = 255 - current[i]!;
    if (out[i]) any = true;
  }
  return any ? out : null;
}

/** One box-blur pass along rows or columns with a running sum. */
function boxPass(src: Uint8Array, dst: Uint8Array, width: number, height: number, radius: number, horizontal: boolean): void {
  const lines = horizontal ? height : width;
  const length = horizontal ? width : height;
  const stride = horizontal ? 1 : width;
  const window = radius * 2 + 1;
  for (let line = 0; line < lines; line++) {
    const start = horizontal ? line * width : line;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += src[start + Math.min(length - 1, Math.max(0, k)) * stride]!;
    for (let k = 0; k < length; k++) {
      dst[start + k * stride] = Math.round(sum / window);
      const leave = Math.max(0, k - radius);
      const enter = Math.min(length - 1, k + radius + 1);
      sum += src[start + enter * stride]! - src[start + leave * stride]!;
    }
  }
}

/** Softens the selection edge over roughly `radius` pixels (three box blurs approximate a Gaussian). */
export function feather(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.round(radius / 2));
  if (r === 0) return mask.slice();
  const out = mask.slice();
  const temp = new Uint8Array(mask.length);
  for (let pass = 0; pass < 3; pass++) {
    boxPass(out, temp, width, height, r, true);
    boxPass(temp, out, width, height, r, false);
  }
  return out;
}

export function rectMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const left = Math.max(0, Math.round(Math.min(x0, x1)));
  const right = Math.min(width, Math.round(Math.max(x0, x1)));
  const top = Math.max(0, Math.round(Math.min(y0, y1)));
  const bottom = Math.min(height, Math.round(Math.max(y0, y1)));
  for (let y = top; y < bottom; y++) mask.fill(255, y * width + left, y * width + Math.max(left, right));
  return mask;
}

/** Ellipse inscribed in the box, with an antialiased edge. */
export function ellipseMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(y1 - y0) / 2;
  if (rx < 0.5 || ry < 0.5) return mask;
  const top = Math.max(0, Math.floor(cy - ry));
  const bottom = Math.min(height - 1, Math.ceil(cy + ry));
  const left = Math.max(0, Math.floor(cx - rx));
  const right = Math.min(width - 1, Math.ceil(cx + rx));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      // Distance to the edge in pixels, approximated along the gradient.
      const d = Math.hypot(dx, dy);
      const edge = (1 - d) * Math.min(rx, ry);
      mask[y * width + x] = Math.round(Math.min(1, Math.max(0, edge + 0.5)) * 255);
    }
  }
  return mask;
}

/** Fills a closed polygon (even-odd rule); used for the freehand lasso. */
export function polygonMask(width: number, height: number, points: ReadonlyArray<{ x: number; y: number }>): Uint8Array {
  const mask = new Uint8Array(width * height);
  const n = points.length;
  if (n < 3) return mask;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const top = Math.max(0, Math.floor(minY));
  const bottom = Math.min(height - 1, Math.ceil(maxY));
  const crossings: number[] = [];
  for (let y = top; y <= bottom; y++) {
    const sy = y + 0.5;
    crossings.length = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % n]!;
      if (a.y <= sy === b.y <= sy) continue;
      crossings.push(a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    crossings.sort((p, q) => p - q);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.round(crossings[k]!));
      const to = Math.min(width, Math.round(crossings[k + 1]!));
      if (to > from) mask.fill(255, y * width + from, y * width + to);
    }
  }
  return mask;
}
