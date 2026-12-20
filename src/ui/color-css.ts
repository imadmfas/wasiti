import type { Rgb } from '../core/brush/types';

export const cssColor = (c: Rgb): string =>
  `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;
