import type { Rgb } from '../core/brush/types';
import type { MessageKey } from '../i18n';

/** Fixed starter swatches; the full colour tools replace this list later. */
export const PALETTE: ReadonlyArray<{ name: MessageKey; rgb: Rgb }> = [
  { name: 'color.black', rgb: [0.09, 0.09, 0.11] },
  { name: 'color.red', rgb: [0.78, 0.13, 0.17] },
  { name: 'color.orange', rgb: [0.93, 0.47, 0.12] },
  { name: 'color.yellow', rgb: [0.97, 0.8, 0.18] },
  { name: 'color.green', rgb: [0.18, 0.56, 0.32] },
  { name: 'color.blue', rgb: [0.14, 0.36, 0.76] },
  { name: 'color.purple', rgb: [0.46, 0.24, 0.64] },
  { name: 'color.brown', rgb: [0.44, 0.27, 0.16] },
  { name: 'color.white', rgb: [1, 1, 1] },
];

export const cssColor = (c: Rgb): string =>
  `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;

export function paletteColor(index: number): Rgb {
  return (PALETTE[index] ?? PALETTE[0]!).rgb;
}
