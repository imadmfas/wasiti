import type { JSX } from 'preact';

/** Original line icons, drawn on a 24x24 grid. */
const PATHS = {
  diagnostics: 'M3 12h4l2-6 4 12 2.5-7 1.5 3h4',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5',
  fit: 'M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4M9 9h6v6H9z',
  clear: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7M10.5 10.5v5.5M13.5 10.5v5.5',
  hide: 'M3 3l18 18M10 6.3A9.6 9.6 0 0 1 12 6c5 0 8.5 4.2 9.5 6-.5.9-1.5 2.300-3 3.600M6.200 8.200C4.500 9.400 3.200 11 2.500 12c1 1.800 4.500 6 9.500 6 1.300 0 2.500-.3 3.600-.7M9.900 9.900a3 3 0 0 0 4.200 4.200',
  show: 'M2.500 12C3.500 10.200 7 6 12 6s8.500 4.200 9.500 6c-1 1.800-4.500 6-9.500 6s-8.500-4.200-9.500-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  close: 'M6 6l12 12M18 6L6 18',
  undo: 'M8 5L3 10l5 5M3 10h11a5.5 5.5 0 0 1 0 11h-3',
  redo: 'M16 5l5 5-5 5M21 10H10a5.5 5.5 0 0 0 0 11h3',
  brush: 'M14.5 4.5l5 5L10 19H5v-5zM12.5 6.5l5 5',
  eraser: 'M4.5 14.5l8-8 6.5 6.500-5.500 5.500h-5zM9 10l6 6M4 20h16',
  smudge: 'M4 16.500c3-1 4-5 7-5s3.500 3 8 2M4 11c3-1 4-5 7-5s3.500 3 8 2',
  chevron: 'M7 10l5 5 5-5',
  layers: 'M12 4l8 4.500-8 4.500-8-4.500zM4 12.500l8 4.500 8-4.500M4 16.500l8 4.500 8-4.500',
  plus: 'M12 5v14M5 12h14',
  folder: 'M3.500 7.500a1.500 1.500 0 0 1 1.500-1.500h4l2 2h8a1.500 1.500 0 0 1 1.500 1.500v8a1.500 1.500 0 0 1-1.500 1.500H5a1.500 1.500 0 0 1-1.500-1.500z',
  grip: 'M9 6.500h.010M15 6.500h.010M9 12h.010M15 12h.010M9 17.500h.010M15 17.500h.010',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  bucket: 'M5.500 11.500l6.500-6.500 7 7-6 6a2 2 0 0 1-2.800 0l-4.700-4.700a1.300 1.300 0 0 1 0-1.800zM9 4.500l3 3M20 15.500c1 1.500 1.500 2.400 1.500 3.200a1.500 1.500 0 0 1-3 0c0-.8.500-1.700 1.500-3.200z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  shape: 'M3.5 4.5h10v10h-10zM20.5 15.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  gradient: 'M4 5h16v14H4zM8 5v14M12 5v14M16 5v14M4 12h4M12 9h4M12 15h4',
  select: 'M4 7V4h3M10 4h4M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4',
  transform: 'M6 6h12v12H6zM4 4h4v4H4zM16 4h4v4h-4zM16 16h4v4h-4zM4 16h4v4H4z',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  text: 'M5 7V5h14v2M12 5v14M9 19h6',
  gallery: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  play: 'M8 5.500v13l11-6.500z',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  pause: 'M8 5v14M16 5v14',
  more: 'M5.500 12h1M11.500 12h1M17.500 12h1',
  importFile: 'M12 4v11M7.500 10.500L12 15l4.500-4.500M5 19h14',
  assist: 'M4 16L16 4l4 4L8 20zM8.500 11.500l2 2M11.500 8.500l2 2',
  back: 'M10 6l6 6-6 6',
  size: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  opacity: 'M12 3.500c3 3.700 5.500 6.700 5.500 9.800A5.500 5.500 0 0 1 12 19a5.500 5.500 0 0 1-5.500-5.700c0-3.100 2.500-6.100 5.500-9.800zM12 3.500V19',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
