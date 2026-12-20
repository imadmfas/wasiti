import { overWhite, unpremultiply } from '../core/export/pixels';
import { writePsd, type PsdGroup, type PsdLayer, type PsdMask, type PsdPixels } from '../core/export/psd';
import { maskSurface, type DocState, type LayerNode } from '../core/document/model';
import type { TileStore } from '../core/tiles/tile-store';
import { isNative, saveAndShare } from '../platform/native';
import type { Painter } from './painter';
import { canvasBlob, pixelsCanvas, scaledCanvas, toStraight } from './picture';

/** The pixels of a surface inside its content bounds, as stored. */
function surfaceRegion(painter: Painter, store: TileStore | undefined): PsdPixels | null {
  const bounds = store?.contentBounds();
  if (!store || !bounds) return null;
  const data = new Uint8Array(bounds.w * bounds.h * 4);
  for (const [index, ref] of store.entries()) {
    const raw = ref.rawNow;
    if (!raw) continue;
    const rect = painter.grid.rect(index);
    const x0 = Math.max(rect.x, bounds.x);
    const x1 = Math.min(rect.x + rect.w, bounds.x + bounds.w);
    const y0 = Math.max(rect.y, bounds.y);
    const y1 = Math.min(rect.y + rect.h, bounds.y + bounds.h);
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y++) {
      const from = ((y - rect.y) * rect.w + (x0 - rect.x)) * 4;
      data.set(raw.subarray(from, from + (x1 - x0) * 4), ((y - bounds.y) * bounds.w + (x0 - bounds.x)) * 4);
    }
  }
  return { data, ...bounds };
}

function psdLayer(painter: Painter, node: LayerNode): PsdLayer {
  return {
    kind: 'layer',
    name: node.name,
    visible: node.visible,
    opacity: node.opacity,
    blend: node.blend,
    clip: node.clip,
    alphaLock: node.alphaLock,
    read: () => {
      const region = surfaceRegion(painter, painter.store(node.id));
      if (region && painter.premultiplied) unpremultiply(region.data);
      return region;
    },
    readMask: () => {
      if (!node.mask) return null;
      // The app stores how much is hidden; Photoshop stores how much shows.
      const region = surfaceRegion(painter, painter.store(maskSurface(node.id)));
      const enabled = node.mask.enabled;
      if (!region) return { data: new Uint8Array(0), x: 0, y: 0, w: 0, h: 0, enabled } satisfies PsdMask;
      const data = new Uint8Array(region.w * region.h);
      for (let i = 0; i < data.length; i++) data[i] = 255 - region.data[i * 4 + 3]!;
      return { data, x: region.x, y: region.y, w: region.w, h: region.h, enabled };
    },
  };
}

/** The document as a layered Photoshop file. */
export async function exportPsd(painter: Painter, doc: DocState): Promise<Blob> {
  await painter.idle;
  const composite = await painter.picture();
  if (painter.premultiplied) unpremultiply(composite);
  overWhite(composite);
  const nodes = doc.nodes.map((node): PsdLayer | PsdGroup =>
    node.kind === 'layer'
      ? psdLayer(painter, node)
      : {
          kind: 'group',
          name: node.name,
          visible: node.visible,
          opacity: node.opacity,
          blend: node.blend,
          open: !node.collapsed,
          children: node.children.map((child) => psdLayer(painter, child)),
        },
  );
  return new Blob(writePsd(doc.width, doc.height, composite, nodes) as BlobPart[], { type: 'image/vnd.adobe.photoshop' });
}

/** The flattened picture as PNG (optionally with a transparent background) or JPEG (always on white). */
export async function exportImage(painter: Painter, type: 'png' | 'jpeg', transparent: boolean): Promise<Blob> {
  await painter.idle;
  const { width, height } = painter.grid;
  const full = pixelsCanvas(toStraight(await painter.picture(), painter.premultiplied), width, height);
  const paper = type === 'jpeg' || !transparent;
  const canvas = paper ? scaledCanvas(full, Math.max(width, height), true) : full;
  return canvasBlob(canvas, type === 'png' ? 'image/png' : 'image/jpeg', 0.92);
}

/** A file name safe on every system, keeping Arabic letters. */
export function fileName(name: string, extension: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Mirsam';
  return `${base}.${extension}`;
}

/**
 * Hands a finished file to the person: saved and offered through the share
 * sheet in the native app, the system share sheet on iOS (where downloads
 * from an installed web app are unreliable), a download elsewhere.
 */
export async function deliver(blob: Blob, name: string): Promise<void> {
  if (isNative) return saveAndShare(blob, name);
  const file = new File([blob], name, { type: blob.type });
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      // Closing the share sheet is not a failure.
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
