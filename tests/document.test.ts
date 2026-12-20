import { describe, expect, it } from 'vitest';
import { compositePlan } from '../src/core/document/composite';
import { HARD_LAYER_LIMIT, layerBudget, WORKING_BUFFERS } from '../src/core/document/limits';
import {
  activeLayer,
  addGroup,
  addLayer,
  addMask,
  allLayers,
  createDocument,
  displayRows,
  dropTarget,
  duplicateLayer,
  layerBelow,
  locate,
  maskSurface,
  moveNode,
  paintBlock,
  patchNode,
  removeMask,
  removeNode,
  setActive,
  setMaskEnabled,
  surfaceIds,
  ungroup,
  type DocState,
  type GroupNode,
} from '../src/core/document/model';

const names = (doc: DocState): string[] => displayRows(doc).map((r) => `${'  '.repeat(r.depth)}${r.node.name}`);
const idOf = (doc: DocState, name: string): string => {
  const found = [...doc.nodes, ...allLayers(doc)].find((n) => n.name === name);
  if (!found) throw new Error(`no node named ${name}`);
  return found.id;
};

/** A, B, C at the root (bottom to top), then group G holding X, Y (bottom to top). */
function sample(): DocState {
  let doc = createDocument(100, 100, 'A');
  doc = addLayer(doc, 'B');
  doc = addLayer(doc, 'C');
  doc = addGroup(doc, 'G');
  const g = doc.activeId;
  doc = addLayer(doc, 'X');
  doc = moveNode(doc, doc.activeId, g, 0);
  doc = addLayer(doc, 'Y');
  return doc;
}

describe('document model', () => {
  it('starts with one selected layer', () => {
    const doc = createDocument(10, 10, 'A');
    expect(names(doc)).toEqual(['A']);
    expect(activeLayer(doc)?.name).toBe('A');
  });

  it('adds layers above the selected one and selects them', () => {
    let doc = createDocument(10, 10, 'A');
    doc = addLayer(doc, 'B');
    doc = setActive(doc, idOf(doc, 'A'));
    doc = addLayer(doc, 'C');
    expect(names(doc)).toEqual(['B', 'C', 'A']);
    expect(activeLayer(doc)?.name).toBe('C');
  });

  it('adds a layer inside the group of the selected layer', () => {
    const doc = sample();
    expect(names(doc)).toEqual(['G', '  Y', '  X', 'C', 'B', 'A']);
  });

  it('never mutates the previous state', () => {
    const before = sample();
    const frozen = JSON.stringify(before);
    addLayer(before, 'N');
    removeNode(before, idOf(before, 'B'));
    moveNode(before, idOf(before, 'A'), idOf(before, 'G'), 1);
    patchNode(before, idOf(before, 'C'), { opacity: 0.2 });
    addMask(before, idOf(before, 'C'));
    expect(JSON.stringify(before)).toBe(frozen);
  });

  it('gives every node a unique id', () => {
    let doc = sample();
    doc = duplicateLayer(doc, idOf(doc, 'B'), 'B copy');
    const ids = [...doc.nodes, ...allLayers(doc)].map((n) => n.id);
    expect(new Set(ids).size).toBe(new Set([...doc.nodes.map((n) => n.id), ...allLayers(doc).map((n) => n.id)]).size);
    expect(new Set(allLayers(doc).map((l) => l.id)).size).toBe(allLayers(doc).length);
  });

  it('duplicates a layer with its settings directly above the original', () => {
    let doc = sample();
    const b = idOf(doc, 'B');
    doc = patchNode(doc, b, { opacity: 0.4, blend: 'multiply' });
    doc = addMask(doc, b);
    doc = duplicateLayer(doc, b, 'B2');
    expect(names(doc)).toEqual(['G', '  Y', '  X', 'C', 'B2', 'B', 'A']);
    const copy = locate(doc, idOf(doc, 'B2'))!.node;
    expect(copy).toMatchObject({ opacity: 0.4, blend: 'multiply', mask: { enabled: true } });
    expect(doc.activeId).toBe(copy.id);
  });

  it('removes nodes and selects a neighbour', () => {
    let doc = sample();
    doc = setActive(doc, idOf(doc, 'B'));
    doc = removeNode(doc, idOf(doc, 'B'));
    expect(names(doc)).toEqual(['G', '  Y', '  X', 'C', 'A']);
    expect(activeLayer(doc)?.name).toBe('A');
  });

  it('removes a group together with its layers', () => {
    let doc = sample();
    doc = removeNode(doc, idOf(doc, 'G'));
    expect(names(doc)).toEqual(['C', 'B', 'A']);
    expect(locate(doc, doc.activeId)).not.toBeNull();
  });

  it('refuses to remove the last layer', () => {
    const doc = createDocument(10, 10, 'A');
    expect(removeNode(doc, doc.activeId)).toBe(doc);
    let grouped = addGroup(doc, 'G');
    grouped = moveNode(grouped, idOf(grouped, 'A'), idOf(grouped, 'G'), 0);
    expect(removeNode(grouped, idOf(grouped, 'G'))).toBe(grouped);
  });

  it('moves layers between the root and a group', () => {
    let doc = sample();
    doc = moveNode(doc, idOf(doc, 'A'), idOf(doc, 'G'), 1);
    expect(names(doc)).toEqual(['G', '  Y', '  A', '  X', 'C', 'B']);
    doc = moveNode(doc, idOf(doc, 'Y'), null, 0);
    expect(names(doc)).toEqual(['G', '  A', '  X', 'C', 'B', 'Y']);
  });

  it('keeps groups at the root', () => {
    let doc = sample();
    doc = addGroup(doc, 'H');
    const before = doc;
    expect(moveNode(doc, idOf(doc, 'H'), idOf(doc, 'G'), 0)).toBe(before);
    doc = moveNode(doc, idOf(doc, 'H'), null, 0);
    expect(names(doc)[names(doc).length - 1]).toBe('H');
  });

  it('ungroups in place', () => {
    const doc = ungroup(sample(), idOf(sample(), 'G'));
    expect(names(doc)).toEqual(['Y', 'X', 'C', 'B', 'A']);
    expect(activeLayer(doc)?.name).toBe('Y');
  });

  it('patches properties without leaking layer flags onto groups', () => {
    let doc = sample();
    doc = patchNode(doc, idOf(doc, 'G'), { opacity: 0.5, alphaLock: true, clip: true });
    const group = locate(doc, idOf(doc, 'G'))!.node as GroupNode & { alphaLock?: boolean };
    expect(group.opacity).toBe(0.5);
    expect(group.alphaLock).toBeUndefined();
    expect(group.children.length).toBe(2);
  });

  it('adds, disables and removes masks, tracking mask editing', () => {
    let doc = sample();
    const c = idOf(doc, 'C');
    doc = addMask(doc, c);
    expect(doc.editingMask).toBe(true);
    expect(surfaceIds(doc)).toContain(maskSurface(c));
    doc = setMaskEnabled(doc, c, false);
    expect(locate(doc, c)!.node).toMatchObject({ mask: { enabled: false } });
    doc = removeMask(doc, c);
    expect(doc.editingMask).toBe(false);
    expect(surfaceIds(doc)).not.toContain(maskSurface(c));
  });

  it('only edits a mask when the selected layer has one', () => {
    const doc = sample();
    expect(setActive(doc, idOf(doc, 'B'), true).editingMask).toBe(false);
  });

  it('counts one surface per layer and per mask', () => {
    let doc = sample();
    expect(surfaceIds(doc).length).toBe(5);
    doc = addMask(doc, idOf(doc, 'X'));
    expect(surfaceIds(doc).length).toBe(6);
  });

  it('finds the layer to merge down into, within the same parent', () => {
    const doc = sample();
    expect(layerBelow(doc, idOf(doc, 'B'))?.name).toBe('A');
    expect(layerBelow(doc, idOf(doc, 'A'))).toBeNull();
    expect(layerBelow(doc, idOf(doc, 'Y'))?.name).toBe('X');
    expect(layerBelow(doc, idOf(doc, 'X'))).toBeNull();
  });

  it('blocks painting on locked or hidden layers, including through their group', () => {
    let doc = sample();
    expect(paintBlock(doc, idOf(doc, 'B'))).toBeNull();
    expect(paintBlock(doc, idOf(doc, 'G'))).toBe('group');
    doc = patchNode(doc, idOf(doc, 'B'), { locked: true });
    expect(paintBlock(doc, idOf(doc, 'B'))).toBe('locked');
    doc = patchNode(doc, idOf(doc, 'G'), { visible: false });
    expect(paintBlock(doc, idOf(doc, 'X'))).toBe('hidden');
    doc = patchNode(patchNode(doc, idOf(doc, 'G'), { visible: true }), idOf(doc, 'G'), { locked: true });
    expect(paintBlock(doc, idOf(doc, 'Y'))).toBe('locked');
  });

  it('hides the children of a collapsed group from the list', () => {
    const doc = patchNode(sample(), idOf(sample(), 'G'), { collapsed: true });
    expect(names(doc)).toEqual(['G', 'C', 'B', 'A']);
  });
});

describe('drag and drop', () => {
  const drop = (doc: DocState, name: string, gap: number, onto: string | null = null): string[] => {
    const id = idOf(doc, name);
    const target = dropTarget(doc, id, gap, onto ? idOf(doc, onto) : null)!;
    return names(moveNode(doc, id, target.parentId, target.index));
  };

  // Displayed: G, Y, X, C, B, A.
  it('reorders at the root', () => {
    expect(drop(sample(), 'A', 3)).toEqual(['G', '  Y', '  X', 'A', 'C', 'B']);
    expect(drop(sample(), 'C', 5)).toEqual(['G', '  Y', '  X', 'B', 'A', 'C']);
    expect(drop(sample(), 'B', 0)).toEqual(['B', 'G', '  Y', '  X', 'C', 'A']);
  });

  it('drops a layer between the rows of a group', () => {
    expect(drop(sample(), 'A', 2)).toEqual(['G', '  Y', '  A', '  X', 'C', 'B']);
    expect(drop(sample(), 'A', 1)).toEqual(['G', '  A', '  Y', '  X', 'C', 'B']);
  });

  it('drops a layer onto the group itself to join it at the top', () => {
    expect(drop(sample(), 'B', 0, 'G')).toEqual(['G', '  B', '  Y', '  X', 'C', 'A']);
  });

  it('treats the slot under a group as the root for outside layers and as the group bottom for its own', () => {
    expect(drop(sample(), 'B', 3)).toEqual(['G', '  Y', '  X', 'B', 'C', 'A']);
    // Displayed without Y: G, X, C, B, A. Slot 2 is right under X.
    expect(drop(sample(), 'Y', 2)).toEqual(['G', '  X', '  Y', 'C', 'B', 'A']);
  });

  it('reorders inside a group', () => {
    expect(drop(sample(), 'X', 1)).toEqual(['G', '  X', '  Y', 'C', 'B', 'A']);
  });

  it('moves a whole group and never nests it', () => {
    let doc = sample();
    doc = addGroup(doc, 'H');
    // Displayed without H: G, Y, X, C, B, A. Dropping H among G's rows keeps it at the root.
    const id = idOf(doc, 'H');
    const target = dropTarget(doc, id, 2, null)!;
    expect(target.parentId).toBeNull();
    expect(drop(doc, 'G', 3)).toEqual(['H', 'C', 'B', 'G', '  Y', '  X', 'A']);
  });

  it('leaves the list unchanged when dropped where it already is', () => {
    expect(drop(sample(), 'C', 3)).toEqual(names(sample()));
  });
});

describe('compositing plan', () => {
  const layers = (doc: DocState): string[] =>
    compositePlan(doc).map((op) => (op.type === 'layer' ? locate(doc, op.surface)!.node.name : op.type));

  it('draws bottom to top with groups isolated', () => {
    expect(layers(sample())).toEqual(['A', 'B', 'C', 'beginGroup', 'X', 'Y', 'endGroup']);
  });

  it('carries opacity and blend mode', () => {
    let doc = sample();
    doc = patchNode(doc, idOf(doc, 'B'), { opacity: 0.3, blend: 'screen' });
    doc = patchNode(doc, idOf(doc, 'G'), { opacity: 0.6, blend: 'multiply' });
    const plan = compositePlan(doc);
    expect(plan[1]).toMatchObject({ opacity: 0.3, blend: 'screen' });
    expect(plan[plan.length - 1]).toEqual({ type: 'endGroup', opacity: 0.6, blend: 'multiply' });
  });

  it('skips hidden layers, hidden groups and empty groups', () => {
    let doc = sample();
    doc = patchNode(doc, idOf(doc, 'B'), { visible: false });
    expect(layers(doc)).toEqual(['A', 'C', 'beginGroup', 'X', 'Y', 'endGroup']);
    doc = patchNode(doc, idOf(doc, 'G'), { visible: false });
    expect(layers(doc)).toEqual(['A', 'C']);
    expect(layers(addGroup(createDocument(5, 5, 'A'), 'G'))).toEqual(['A']);
  });

  it('includes a mask only while it is enabled', () => {
    let doc = sample();
    const b = idOf(doc, 'B');
    doc = addMask(doc, b);
    expect(compositePlan(doc)[1]).toMatchObject({ mask: maskSurface(b) });
    expect(compositePlan(setMaskEnabled(doc, b, false))[1]).toMatchObject({ mask: null });
  });

  it('clips layers to the nearest unclipped layer below', () => {
    let doc = sample();
    const a = idOf(doc, 'A');
    doc = patchNode(doc, idOf(doc, 'B'), { clip: true });
    doc = patchNode(doc, idOf(doc, 'C'), { clip: true });
    const plan = compositePlan(doc);
    expect(plan[0]).toMatchObject({ clip: null });
    expect(plan[1]).toMatchObject({ clip: { surface: a, mask: null } });
    expect(plan[2]).toMatchObject({ clip: { surface: a, mask: null } });
  });

  it('passes the base layer mask along with the clip', () => {
    let doc = sample();
    const a = idOf(doc, 'A');
    doc = addMask(doc, a);
    doc = patchNode(doc, idOf(doc, 'B'), { clip: true });
    expect(compositePlan(doc)[1]).toMatchObject({ clip: { surface: a, mask: maskSurface(a) } });
  });

  it('hides clipped layers when their base is hidden', () => {
    let doc = sample();
    doc = patchNode(doc, idOf(doc, 'B'), { clip: true });
    doc = patchNode(doc, idOf(doc, 'A'), { visible: false });
    expect(layers(doc)).toEqual(['C', 'beginGroup', 'X', 'Y', 'endGroup']);
  });

  it('draws a clipped bottom layer normally and does not clip across a group', () => {
    let doc = sample();
    doc = patchNode(doc, idOf(doc, 'A'), { clip: true });
    expect(compositePlan(doc)[0]).toMatchObject({ clip: null });
    doc = patchNode(sample(), idOf(sample(), 'X'), { clip: true });
    const x = compositePlan(doc).find((op) => op.type === 'layer' && op.surface === idOf(doc, 'X'));
    expect(x).toMatchObject({ clip: null });
  });
});

describe('layer budget', () => {
  const MB = 1024 * 1024;

  it('counts a GPU copy and a CPU copy for each surface', () => {
    expect(layerBudget(2048, 2048, 8).surfaceBytes).toBe(32 * MB);
  });

  it('allows fewer layers on a larger canvas and on a smaller device', () => {
    const small = layerBudget(2048, 2048, 4).maxSurfaces;
    expect(layerBudget(4096, 4096, 4).maxSurfaces).toBeLessThan(small);
    expect(layerBudget(2048, 2048, 2).maxSurfaces).toBeLessThan(small);
  });

  it('matches the stated formula', () => {
    const budget = layerBudget(2048, 2048, 4);
    const expected = Math.floor((4 * 1024 * MB * 0.25 - 16 * MB * WORKING_BUFFERS) / (32 * MB));
    expect(budget.maxSurfaces).toBe(expected);
    expect(budget.memoryKnown).toBe(true);
  });

  it('assumes 4 GB when the device memory is unknown, and says so', () => {
    const unknown = layerBudget(2048, 2048, undefined);
    expect(unknown.maxSurfaces).toBe(layerBudget(2048, 2048, 4).maxSurfaces);
    expect(unknown.memoryKnown).toBe(false);
  });

  it('always allows one layer and never exceeds the hard limit', () => {
    expect(layerBudget(8192, 8192, 0.5).maxSurfaces).toBe(1);
    expect(layerBudget(256, 256, 64).maxSurfaces).toBe(HARD_LAYER_LIMIT);
  });
});
