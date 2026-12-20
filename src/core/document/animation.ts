import { rootIndexOf, type DocState } from './model';

/** Opacity of the frames before the current one, nearest first. */
const BEFORE = [0.32, 0.16];
/** Frames after the current one show fainter, so the two directions can be told apart. */
const AFTER = [0.18, 0.09];

/** Top-level indices that are frames, in playing order. */
export function frameIndices(doc: DocState): number[] {
  const backdrop = doc.animation?.background && doc.nodes.length > 1 ? 1 : 0;
  const out: number[] = [];
  for (let i = backdrop; i < doc.nodes.length; i++) out.push(i);
  return out;
}

/** Position (0-based) of the frame being edited among the frames; the first frame when the backdrop is selected. */
export function currentFrame(doc: DocState): number {
  const frames = frameIndices(doc);
  const at = frames.indexOf(rootIndexOf(doc, doc.activeId));
  return at < 0 ? 0 : at;
}

/**
 * The document as it should be shown for one frame: the backdrop (when
 * there is one), neighbouring frames faintly when `onion` asks for them,
 * and the frame itself on top. `frame` is a position among the frames.
 */
export function frameView(doc: DocState, frame: number, onion: number): DocState {
  const frames = frameIndices(doc);
  if (frames.length === 0) return doc;
  const at = Math.max(0, Math.min(frames.length - 1, frame));
  const nodes = [];
  if (frames[0]! > 0) nodes.push(doc.nodes[0]!);
  const ghost = (position: number, strength: number | undefined): void => {
    const node = position >= 0 && position < frames.length ? doc.nodes[frames[position]!] : undefined;
    if (node && strength) nodes.push({ ...node, opacity: node.opacity * strength, blend: 'normal' as const });
  };
  for (let k = Math.min(onion, 2); k >= 1; k--) {
    ghost(at - k, BEFORE[k - 1]);
    ghost(at + k, AFTER[k - 1]);
  }
  nodes.push(doc.nodes[frames[at]!]!);
  return { ...doc, nodes };
}
