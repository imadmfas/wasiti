import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { hsbToRgb, type Hsb } from '../../core/color/convert';
import { cssColor } from '../color-css';

const SIZE = 232;
const RING = 24;
const OUTER = SIZE / 2 - 2;
const INNER = OUTER - RING;
/** Half the side of the square inscribed in the ring's inner circle. */
const HALF = Math.floor(((INNER - 8) * Math.SQRT2) / 2);

interface Props {
  hsb: Hsb;
  label: string;
  onChange: (hsb: Hsb) => void;
}

/**
 * Hue ring with a saturation/brightness square inside it. The wheel keeps
 * its orientation in every interface direction: red at the right, hue
 * increasing clockwise, saturation left to right, brightness bottom to top.
 */
export function ColorWheel({ hsb, label, onChange }: Props): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<'ring' | 'square' | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    const c = SIZE / 2;

    // Hue ring, drawn as thin wedges.
    for (let deg = 0; deg < 360; deg++) {
      const a0 = ((deg - 0.6) * Math.PI) / 180;
      const a1 = ((deg + 1.1) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(c, c, OUTER, a0, a1);
      ctx.arc(c, c, INNER, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = cssColor(hsbToRgb({ h: deg, s: 1, b: 1 }));
      ctx.fill();
    }

    // Saturation / brightness square for the current hue.
    const x0 = c - HALF;
    const y0 = c - HALF;
    const side = HALF * 2;
    ctx.fillStyle = cssColor(hsbToRgb({ h: hsb.h, s: 1, b: 1 }));
    ctx.fillRect(x0, y0, side, side);
    const white = ctx.createLinearGradient(x0, 0, x0 + side, 0);
    white.addColorStop(0, 'rgba(255,255,255,1)');
    white.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = white;
    ctx.fillRect(x0, y0, side, side);
    const black = ctx.createLinearGradient(0, y0, 0, y0 + side);
    black.addColorStop(0, 'rgba(0,0,0,0)');
    black.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = black;
    ctx.fillRect(x0, y0, side, side);

    const marker = (x: number, y: number, fill: string): void => {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.arc(x, y, 10.5, 0, Math.PI * 2);
      ctx.stroke();
    };
    const hueAngle = (hsb.h * Math.PI) / 180;
    const mid = (OUTER + INNER) / 2;
    marker(c + Math.cos(hueAngle) * mid, c + Math.sin(hueAngle) * mid, cssColor(hsbToRgb({ h: hsb.h, s: 1, b: 1 })));
    marker(x0 + hsb.s * side, y0 + (1 - hsb.b) * side, cssColor(hsbToRgb(hsb)));
  }, [hsb.h, hsb.s, hsb.b]);

  const pick = (e: PointerEvent, start: boolean): void => {
    const canvas = ref.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scale = SIZE / rect.width;
    const x = (e.clientX - rect.left) * scale - SIZE / 2;
    const y = (e.clientY - rect.top) * scale - SIZE / 2;
    if (start) {
      const distance = Math.hypot(x, y);
      dragRef.current = distance >= INNER - 4 && distance <= OUTER + 8 ? 'ring' : distance < INNER - 4 ? 'square' : null;
    }
    if (dragRef.current === 'ring') {
      const degrees = (Math.atan2(y, x) * 180) / Math.PI;
      onChange({ ...hsb, h: (degrees + 360) % 360 });
    } else if (dragRef.current === 'square') {
      const clamp = (v: number): number => Math.min(1, Math.max(0, v));
      onChange({ ...hsb, s: clamp((x + HALF) / (HALF * 2)), b: clamp(1 - (y + HALF) / (HALF * 2)) });
    }
  };

  return (
    <canvas
      ref={ref}
      class="color-wheel"
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        pick(e, true);
      }}
      onPointerMove={(e) => {
        if (dragRef.current) pick(e, false);
      }}
      onPointerUp={() => (dragRef.current = null)}
      onPointerCancel={() => (dragRef.current = null)}
    />
  );
}
