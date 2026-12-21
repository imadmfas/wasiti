import type { CDPSession, Page } from '@playwright/test';

export type Point = [number, number];

/** The two renderers; every check runs on both. */
export const RENDERERS = [
  { name: 'webgl2', query: '' },
  { name: 'canvas2d', query: '?renderer=2d' },
] as const;

export interface Studio {
  page: Page;
  cdp: CDPSession;
  errors: string[];
  /** Pointer cancellations seen since the last call. A drag that ends in one was taken away by the browser. */
  cancels(): Promise<string[]>;
  /** One finger: down at the first point, through the rest, up at the last. */
  drag(points: Point[], stepMs?: number): Promise<void>;
  /** Two fingers moving together from one pair of points to another. */
  pinch(from: [Point, Point], to: [Point, Point], steps?: number): Promise<void>;
  /** Colour of a screen pixel as seen by the user. */
  pixel(at: Point): Promise<[number, number, number]>;
}

/** Opens the app on a new canvas and returns helpers bound to it. */
export async function openStudio(page: Page, query: string): Promise<Studio> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`./${query}`);
  await page.click('.gallery-tools >> text="لوحة جديدة"');
  await page.click('.sheet >> text="إنشاء"');
  await page.waitForSelector('.toolbar');
  await page.waitForTimeout(1200);
  // Smart shapes off: they tidy a stroke whose pointer rests, and on software
  // rendering a slow event looks exactly like a resting pointer.
  await page.click('button[aria-label="مساعدات الرسم"]');
  await page.click('.sheet [role=switch][aria-label="الأشكال الذكية"]');
  await page.click('.sheet button[aria-label="إغلاق"]');
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __cancels: string[] }).__cancels = seen;
    document.addEventListener('pointercancel', (e) => seen.push(e.pointerType), true);
  });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, points: Point[]): Promise<unknown> =>
    cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  return {
    page,
    cdp,
    errors,
    cancels: () => page.evaluate(() => (window as unknown as { __cancels: string[] }).__cancels.splice(0)),
    async drag(points, stepMs = 12) {
      const [sx, sy] = points[0]!;
      const [ex, ey] = points[points.length - 1]!;
      const far = Math.hypot(ex - sx, ey - sy) || 1;
      await touch('touchStart', [points[0]!]);
      // Leave the start at once, as a moving finger does. A slow machine could
      // otherwise spend the long-press time on the first small steps and pick a colour.
      await touch('touchMove', [[sx + ((ex - sx) * 12) / far, sy + ((ey - sy) * 12) / far]]);
      for (const p of points.slice(1)) {
        await touch('touchMove', [p]);
        await page.waitForTimeout(stepMs);
      }
      await touch('touchEnd', []);
      await page.waitForTimeout(350);
    },
    async pinch(from, to, steps = 12) {
      await touch('touchStart', [from[0]]);
      await touch('touchStart', from);
      for (let i = 1; i <= steps; i++) {
        const k = i / steps;
        const at = (a: Point, b: Point): Point => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
        await touch('touchMove', [at(from[0], to[0]), at(from[1], to[1])]);
        await page.waitForTimeout(16);
      }
      await touch('touchEnd', []);
      await page.waitForTimeout(350);
    },
    async pixel([x, y]) {
      const shot = (await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })).toString('base64');
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [r!, g!, b!] as [number, number, number];
      }, shot);
    },
  };
}

export const isDark = ([r, g, b]: [number, number, number]): boolean => r + g + b < 200;
export const isPaper = ([r, g, b]: [number, number, number]): boolean => r + g + b > 740;

/**
 * A straight run of points from `a` to `b`. Steps are kept coarse on purpose:
 * software rendering makes each event slow, and a pointer creeping a few
 * pixels per half second is, rightly, taken by the app as resting.
 */
export function line(a: Point, b: Point, steps = 10): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps] as Point);
}

/** Thickens the brush so single-pixel samples land on the stroke. */
export async function thickBrush(page: Page): Promise<void> {
  for (let i = 0; i < 7; i++) await page.keyboard.press(']');
}
