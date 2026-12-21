import { useEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

/**
 * Keeps finger drags that start on an overlay's handles from being claimed
 * by the browser as a scroll, which would cancel the pointer after a few
 * pixels. Shapes inside an SVG do not reliably honour `touch-action`.
 */
export function useKeepTouch(ref: RefObject<Element | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = (e: Event): void => e.preventDefault();
    el.addEventListener('touchstart', stop, { passive: false });
    el.addEventListener('touchmove', stop, { passive: false });
    return () => {
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('touchmove', stop);
    };
  }, []);
}
