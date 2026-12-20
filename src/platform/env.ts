/** Environment facts the app adapts to. Web implementation; Capacitor can replace it later. */

const nav = typeof navigator !== 'undefined' ? navigator : undefined;
const ua = nav?.userAgent ?? '';

/** iPhone, iPad (including iPadOS reporting itself as a Mac). */
export const isIOS: boolean =
  /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1);

export const isAndroid: boolean = /Android/.test(ua);

let maxSide: number | null = null;

/** Longest canvas side the graphics hardware accepts, capped at what the app offers. */
export function maxCanvasSide(cap = 4096): number {
  if (maxSide === null) {
    maxSide = 4096;
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (gl) {
        maxSide = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch {
      maxSide = 4096;
    }
  }
  return Math.min(cap, maxSide);
}

/** True when running as an installed app (home-screen PWA or native shell). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (nav as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * Whether the OS reserves multi-finger gestures for itself, which makes
 * three- and four-finger taps unreliable inside the app: iPadOS uses four
 * and five fingers for app switching, several Android skins use three
 * fingers for screenshots.
 */
export const systemReservesMultiFingerGestures: boolean = isIOS || isAndroid;
