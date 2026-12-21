import { shiftedText, type TextSource } from './text';

/**
 * The layer tree of a document, as plain immutable data. Every function here
 * returns a new state and leaves its input untouched, which is what lets the
 * undo history keep whole-document snapshots cheaply.
 *
 * Nodes are stored bottom to top (compositing order). Groups hold layers
 * only; a group cannot contain another group.
 */

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'soft-light'
  | 'add'
  | 'darken'
  | 'lighten'
  | 'color'
  | 'luminosity';

export const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'soft-light',
  'add',
  'darken',
  'lighten',
  'color',
  'luminosity',
];

interface NodeBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1 */
  opacity: number;
  blend: BlendMode;
}

export interface LayerNode extends NodeBase {
  kind: 'layer';
  /** Painting keeps the layer's existing transparency. */
  alphaLock: boolean;
  /** Shown only where the nearest unclipped layer below it has paint. */
  clip: boolean;
  /** Layer mask, or null when the layer has none. */
  mask: { enabled: boolean } | null;
  /** Set on layers made by the text tool, for as long as the text can be typed again. */
  text?: TextSource;
}

export interface GroupNode extends NodeBase {
  kind: 'group';
  collapsed: boolean;
  children: LayerNode[];
}

export type DocNode = LayerNode | GroupNode;

export interface DocState {
  width: number;
  height: number;
  nodes: DocNode[];
  /** Selected node; painting goes to it when it is a layer. */
  activeId: string;
  /** Strokes edit the active layer's mask instead of its pixels. */
  editingMask: boolean;
  /** Source of unique ids. */
  nextId: number;
  /** Frame animation settings; absent or null for an ordinary picture. */
  animation?: AnimationSettings | null;
}

/**
 * In an animated document every top-level layer or group is one frame, from
 * the bottom of the stack (first) to the top (last).
 */
export interface AnimationSettings {
  /** Frames per second, 1..30. */
  fps: number;
  /** How many neighbouring frames show through faintly on each side, 0..2. */
  onion: number;
  /** The bottom top-level node is a fixed backdrop shown behind every frame. */
  background: boolean;
}

export const maskSurface = (layerId: string): string => `${layerId}:mask`;

export function createDocument(width: number, height: number, firstLayerName: string): DocState {
  const layer = newLayer('n1', firstLayerName);
  return { width, height, nodes: [layer], activeId: layer.id, editingMask: false, nextId: 2 };
}

function newLayer(id: string, name: string): LayerNode {
  return {
    kind: 'layer',
    id,
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blend: 'normal',
    alphaLock: false,
    clip: false,
    mask: null,
  };
}

export interface Located {
  node: DocNode;
  parent: GroupNode | null;
  /** Position within the parent's children (or the root list). */
  index: number;
}

export function locate(doc: DocState, id: string): Located | null {
  for (let i = 0; i < doc.nodes.length; i++) {
    const node = doc.nodes[i]!;
    if (node.id === id) return { node, parent: null, index: i };
    if (node.kind === 'group') {
      const j = node.children.findIndex((c) => c.id === id);
      if (j >= 0) return { node: node.children[j]!, parent: node, index: j };
    }
  }
  return null;
}

export function activeLayer(doc: DocState): LayerNode | null {
  const found = locate(doc, doc.activeId);
  return found && found.node.kind === 'layer' ? found.node : null;
}

/** All layers, bottom to top, including those inside groups. */
export function allLayers(doc: DocState): LayerNode[] {
  return doc.nodes.flatMap((n) => (n.kind === 'group' ? n.children : [n]));
}

/** Pixel surfaces the document owns: one per layer plus one per mask. */
export function surfaceIds(doc: DocState): string[] {
  return allLayers(doc).flatMap((l) => (l.mask ? [l.id, maskSurface(l.id)] : [l.id]));
}

/** Whether painting on the node is blocked by its own or its group's lock or visibility. */
export function paintBlock(doc: DocState, id: string): 'locked' | 'hidden' | 'group' | null {
  const found = locate(doc, id);
  if (!found) return 'hidden';
  if (found.node.kind === 'group') return 'group';
  if (found.node.locked || found.parent?.locked) return 'locked';
  if (!found.node.visible || found.parent?.visible === false) return 'hidden';
  return null;
}

function replaceNode(doc: DocState, id: string, update: (node: DocNode) => DocNode): DocState {
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (n.id === id) return update(n);
      if (n.kind === 'group' && n.children.some((c) => c.id === id)) {
        return { ...n, children: n.children.map((c) => (c.id === id ? (update(c) as LayerNode) : c)) };
      }
      return n;
    }),
  };
}

/** Inserts `node` just above the node `aboveId`, in the same parent (or on top of the root when absent). */
function insertAbove(doc: DocState, node: DocNode, aboveId: string | null): DocState {
  const at = aboveId ? locate(doc, aboveId) : null;
  if (at?.parent && node.kind === 'layer') {
    const parent = at.parent;
    const children = [...parent.children];
    children.splice(at.index + 1, 0, node);
    return replaceNode(doc, parent.id, (g) => ({ ...(g as GroupNode), children }));
  }
  const nodes = [...doc.nodes];
  const rootIndex = at ? (at.parent ? doc.nodes.indexOf(at.parent) : at.index) : nodes.length - 1;
  nodes.splice(rootIndex + 1, 0, node);
  return { ...doc, nodes };
}

/** Adds an empty layer above the active node and selects it. */
export function addLayer(doc: DocState, name: string): DocState {
  const layer = newLayer(`n${doc.nextId}`, name);
  const next = insertAbove({ ...doc, nextId: doc.nextId + 1 }, layer, doc.activeId);
  return { ...next, activeId: layer.id, editingMask: false };
}

/** Index of the top-level node that is, or contains, the node `id`; -1 when absent. */
export function rootIndexOf(doc: DocState, id: string): number {
  const found = locate(doc, id);
  if (!found) return -1;
  return found.parent ? doc.nodes.indexOf(found.parent) : found.index;
}

/** Adds an empty top-level layer just above the top-level node holding the active one, and selects it. */
export function addRootLayer(doc: DocState, name: string): DocState {
  const layer = newLayer(`n${doc.nextId}`, name);
  const nodes = [...doc.nodes];
  const at = rootIndexOf(doc, doc.activeId);
  nodes.splice((at < 0 ? nodes.length - 1 : at) + 1, 0, layer);
  return { ...doc, nodes, nextId: doc.nextId + 1, activeId: layer.id, editingMask: false };
}

/** Turns animation on with the given settings, changes them, or turns it off with null. */
export function setAnimation(doc: DocState, animation: AnimationSettings | null): DocState {
  if (!animation) return doc.animation ? { ...doc, animation: null } : doc;
  const clean: AnimationSettings = {
    fps: Math.max(1, Math.min(30, Math.round(animation.fps))),
    onion: Math.max(0, Math.min(2, Math.round(animation.onion))),
    background: animation.background,
  };
  const now = doc.animation;
  if (now && now.fps === clean.fps && now.onion === clean.onion && now.background === clean.background) return doc;
  return { ...doc, animation: clean };
}

/** Adds an empty group above the active node (always at the root) and selects it. */
export function addGroup(doc: DocState, name: string): DocState {
  const group: GroupNode = {
    kind: 'group',
    id: `n${doc.nextId}`,
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blend: 'normal',
    collapsed: false,
    children: [],
  };
  const next = insertAbove({ ...doc, nextId: doc.nextId + 1 }, group, doc.activeId);
  return { ...next, activeId: group.id, editingMask: false };
}

/** Copies a layer (and its mask flag) above the original and selects the copy. */
export function duplicateLayer(doc: DocState, id: string, name: string): DocState {
  const found = locate(doc, id);
  if (!found || found.node.kind !== 'layer') return doc;
  const copy: LayerNode = { ...found.node, id: `n${doc.nextId}`, name, mask: found.node.mask && { ...found.node.mask } };
  const next = insertAbove({ ...doc, nextId: doc.nextId + 1 }, copy, id);
  return { ...next, activeId: copy.id, editingMask: false };
}

/** Removes a node (a group goes with its layers). The last remaining layer cannot be removed. */
export function removeNode(doc: DocState, id: string): DocState {
  const found = locate(doc, id);
  if (!found) return doc;
  const removedLayers = found.node.kind === 'group' ? found.node.children.length : 1;
  if (allLayers(doc).length - removedLayers < 1) return doc;
  let next: DocState;
  if (found.parent) {
    const children = found.parent.children.filter((c) => c.id !== id);
    next = replaceNode(doc, found.parent.id, (g) => ({ ...(g as GroupNode), children }));
  } else {
    next = { ...doc, nodes: doc.nodes.filter((n) => n.id !== id) };
  }
  if (locate(next, next.activeId)) return next;
  // Select the nearest surviving neighbour: the one below, else the one above.
  const siblings = found.parent ? (locate(next, found.parent.id)!.node as GroupNode).children : next.nodes;
  const neighbour = siblings[Math.max(0, found.index - 1)] ?? found.parent ?? next.nodes[0]!;
  return { ...next, activeId: neighbour.id, editingMask: false };
}

/** Dissolves a group, leaving its layers in its place. */
export function ungroup(doc: DocState, id: string): DocState {
  const found = locate(doc, id);
  if (!found || found.node.kind !== 'group') return doc;
  const nodes = [...doc.nodes];
  nodes.splice(found.index, 1, ...found.node.children);
  const activeId = found.node.children[found.node.children.length - 1]?.id ?? nodes[Math.max(0, found.index - 1)]?.id;
  if (!activeId) return doc;
  return { ...doc, nodes, activeId, editingMask: false };
}

/**
 * Moves a node to `index` within `parentId` (null = root). `index` counts
 * positions in the destination after the node has been taken out.
 * Groups can only live at the root.
 */
export function moveNode(doc: DocState, id: string, parentId: string | null, index: number): DocState {
  const found = locate(doc, id);
  if (!found) return doc;
  if (found.node.kind === 'group' && parentId !== null) return doc;
  if (parentId === id) return doc;
  const target = parentId ? locate(doc, parentId) : null;
  if (parentId && (!target || target.node.kind !== 'group')) return doc;

  const without: DocState = found.parent
    ? replaceNode(doc, found.parent.id, (g) => ({
        ...(g as GroupNode),
        children: (g as GroupNode).children.filter((c) => c.id !== id),
      }))
    : { ...doc, nodes: doc.nodes.filter((n) => n.id !== id) };

  if (parentId) {
    const group = locate(without, parentId)!.node as GroupNode;
    const children = [...group.children];
    children.splice(Math.max(0, Math.min(children.length, index)), 0, found.node as LayerNode);
    return replaceNode(without, parentId, (g) => ({ ...(g as GroupNode), children, collapsed: false }));
  }
  const nodes = [...without.nodes];
  nodes.splice(Math.max(0, Math.min(nodes.length, index)), 0, found.node);
  return { ...without, nodes };
}

export type NodePatch = Partial<
  Pick<LayerNode, 'name' | 'visible' | 'locked' | 'opacity' | 'blend' | 'alphaLock' | 'clip'> &
    Pick<GroupNode, 'collapsed'>
>;

/** Attaches text source to a layer, or removes it with null. */
export function setLayerText(doc: DocState, id: string, text: TextSource | null): DocState {
  return replaceNode(doc, id, (node) => {
    if (node.kind !== 'layer') return node;
    const { text: _old, ...plain } = node;
    return text ? { ...plain, text } : plain;
  });
}

/** Moves every text layer's block by (dx, dy), for a canvas whose contents were shifted. */
export function shiftTexts(doc: DocState, dx: number, dy: number): DocState {
  let next = doc;
  for (const layer of allLayers(doc)) if (layer.text) next = setLayerText(next, layer.id, shiftedText(layer.text, dx, dy));
  return next;
}

export function patchNode(doc: DocState, id: string, patch: NodePatch): DocState {
  return replaceNode(doc, id, (node) => {
    const next = { ...node, ...patch } as DocNode;
    if (next.kind === 'group') {
      // Layer-only flags have no meaning on a group.
      const { alphaLock: _a, clip: _c, ...group } = next as GroupNode & { alphaLock?: boolean; clip?: boolean };
      return group as GroupNode;
    }
    const { collapsed: _collapsed, ...layer } = next as LayerNode & { collapsed?: boolean };
    return layer as LayerNode;
  });
}

export function setActive(doc: DocState, id: string, editingMask = false): DocState {
  const found = locate(doc, id);
  if (!found) return doc;
  const canEditMask = found.node.kind === 'layer' && found.node.mask !== null;
  return { ...doc, activeId: id, editingMask: editingMask && canEditMask };
}

export function addMask(doc: DocState, id: string): DocState {
  const next = replaceNode(doc, id, (n) => (n.kind === 'layer' && !n.mask ? { ...n, mask: { enabled: true } } : n));
  return { ...next, activeId: id, editingMask: true };
}

export function removeMask(doc: DocState, id: string): DocState {
  const next = replaceNode(doc, id, (n) => (n.kind === 'layer' ? { ...n, mask: null } : n));
  return { ...next, editingMask: next.activeId === id ? false : next.editingMask };
}

export function setMaskEnabled(doc: DocState, id: string, enabled: boolean): DocState {
  return replaceNode(doc, id, (n) => (n.kind === 'layer' && n.mask ? { ...n, mask: { enabled } } : n));
}

/** The layer directly beneath `id` in the same parent, which "merge down" merges into. */
export function layerBelow(doc: DocState, id: string): LayerNode | null {
  const found = locate(doc, id);
  if (!found || found.node.kind !== 'layer' || found.index === 0) return null;
  const below = (found.parent ? found.parent.children : doc.nodes)[found.index - 1]!;
  return below.kind === 'layer' ? below : null;
}

export interface Row {
  node: DocNode;
  depth: 0 | 1;
  parentId: string | null;
}

/** Rows of the layer list as displayed: top-most first, collapsed groups hiding their children. */
export function displayRows(doc: DocState): Row[] {
  const rows: Row[] = [];
  for (let i = doc.nodes.length - 1; i >= 0; i--) {
    const node = doc.nodes[i]!;
    rows.push({ node, depth: 0, parentId: null });
    if (node.kind === 'group' && !node.collapsed) {
      for (let j = node.children.length - 1; j >= 0; j--) {
        rows.push({ node: node.children[j]!, depth: 1, parentId: node.id });
      }
    }
  }
  return rows;
}

/**
 * Translates a drop in the displayed list into a `moveNode` destination.
 * `gap` is the slot between displayed rows (0 = above the first row);
 * `ontoGroupId` is set when the node was dropped onto a group's own row.
 */
export function dropTarget(
  doc: DocState,
  draggedId: string,
  gap: number,
  ontoGroupId: string | null,
): { parentId: string | null; index: number } | null {
  const dragged = locate(doc, draggedId);
  if (!dragged) return null;
  const isLayer = dragged.node.kind === 'layer';
  const rows = displayRows(doc).filter((r) => r.node.id !== draggedId && r.parentId !== draggedId);
  const clamped = Math.max(0, Math.min(rows.length, gap));

  const groupSizeWithout = (groupId: string): number =>
    (locate(doc, groupId)!.node as GroupNode).children.filter((c) => c.id !== draggedId).length;
  const indexWithin = (row: Row): number => {
    const siblings = row.parentId ? (locate(doc, row.parentId)!.node as GroupNode).children : doc.nodes;
    return siblings.filter((n) => n.id !== draggedId).findIndex((n) => n.id === row.node.id);
  };

  if (ontoGroupId && isLayer && ontoGroupId !== draggedId) {
    return { parentId: ontoGroupId, index: groupSizeWithout(ontoGroupId) };
  }
  const below = rows[clamped];
  const above = rows[clamped - 1];
  // Just above a row inside a group: join that group, directly over that row.
  if (below && below.depth === 1 && isLayer) return { parentId: below.parentId, index: indexWithin(below) + 1 };
  // Just beneath the last row of a group: a layer already in that group stays
  // in it, as its bottom layer; one coming from outside lands below the group.
  if (above && above.depth === 1 && isLayer && dragged.parent?.id === above.parentId) {
    return { parentId: above.parentId, index: 0 };
  }
  // Otherwise a root position: directly above `below`, or at the very bottom.
  if (below) return { parentId: null, index: indexWithin(below) + 1 };
  return { parentId: null, index: 0 };
}
