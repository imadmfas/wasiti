import type { Guide } from '../core/guides/snap';
import { symmetryTransforms, type Affine } from '../core/guides/symmetry';
import type { Point } from '../core/view/viewport';
import type { Settings } from '../storage/settings';

const point = (list: readonly number[], index: number): Point => ({ x: list[index * 2] ?? 0, y: list[index * 2 + 1] ?? 0 });

/** The drawing guide described by the settings, or null when none is on. */
export function activeGuide(s: Settings): Guide | null {
  if (s.guide === 'ruler') return { kind: 'ruler', a: point(s.rulerLine, 0), b: point(s.rulerLine, 1) };
  if (s.guide === 'grid') return { kind: 'grid', angle: (s.gridAngle * Math.PI) / 180, spacing: s.gridSpacing };
  if (s.guide === 'perspective') {
    return { kind: 'perspective', points: s.perspectivePoints >= 2 ? [point(s.vanishing, 0), point(s.vanishing, 1)] : [point(s.vanishing, 0)] };
  }
  return null;
}

export const symmetryCentre = (s: Settings): Point => point(s.symmetryCenter, 0);

/** Extra copies every dab gets under the current symmetry. */
export function activeCopies(s: Settings): Affine[] {
  return symmetryTransforms(s.symmetry, symmetryCentre(s), s.symmetrySegments, s.symmetryMirror);
}

/** True when any guide or symmetry is switched on. */
export const assistActive = (s: Settings): boolean => s.guide !== 'none' || s.symmetry !== 'none';
