import { maskSurface, type BlendMode, type DocState, type LayerNode } from './model';

/** Another surface whose coverage limits where a layer shows. */
export interface ClipSource {
  surface: string;
  /** The clipping layer's own mask, when it has an enabled one. */
  mask: string | null;
}

export type CompositeOp =
  | {
      type: 'layer';
      surface: string;
      /** Enabled layer mask surface, or null. */
      mask: string | null;
      clip: ClipSource | null;
      opacity: number;
      blend: BlendMode;
    }
  /** Following ops are drawn into an isolated buffer until the matching `endGroup`. */
  | { type: 'beginGroup' }
  | { type: 'endGroup'; opacity: number; blend: BlendMode };

function layerOps(layers: readonly LayerNode[]): CompositeOp[] {
  const ops: CompositeOp[] = [];
  /** The nearest unclipped layer below, which clipped layers above it follow. */
  let base: LayerNode | null = null;
  for (const layer of layers) {
    if (!layer.clip) base = layer;
    if (!layer.visible) continue;
    let clip: ClipSource | null = null;
    if (layer.clip && base) {
      // A hidden base hides everything clipped to it.
      if (!base.visible) continue;
      clip = { surface: base.id, mask: base.mask?.enabled ? maskSurface(base.id) : null };
    }
    ops.push({
      type: 'layer',
      surface: layer.id,
      mask: layer.mask?.enabled ? maskSurface(layer.id) : null,
      clip,
      opacity: layer.opacity,
      blend: layer.blend,
    });
  }
  return ops;
}

/**
 * Flattens the layer tree into the ordered list of drawing steps that
 * produces the picture, bottom to top. Hidden nodes are left out; a clipped
 * layer with nothing beneath it to clip to is drawn as an ordinary layer.
 */
export function compositePlan(doc: DocState): CompositeOp[] {
  const ops: CompositeOp[] = [];
  let run: LayerNode[] = [];
  const flush = (): void => {
    ops.push(...layerOps(run));
    run = [];
  };
  for (const node of doc.nodes) {
    if (node.kind === 'layer') {
      run.push(node);
      continue;
    }
    // A group interrupts clipping chains at the root.
    flush();
    if (!node.visible) continue;
    const inner = layerOps(node.children);
    if (inner.length === 0) continue;
    ops.push({ type: 'beginGroup' }, ...inner, { type: 'endGroup', opacity: node.opacity, blend: node.blend });
  }
  flush();
  return ops;
}
