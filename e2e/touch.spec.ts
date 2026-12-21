import { expect, test } from '@playwright/test';
import { RENDERERS, isDark, isPaper, line, openStudio, thickBrush, type Point } from './helpers';

// Everything here is driven by finger events. Pen and mouse take another
// path through the browser and once hid a bug that only fingers hit.

for (const renderer of RENDERERS) {
  test.describe(renderer.name, () => {
    test('a finger draws a stroke', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      await studio.drag(line([300, 400], [460, 400]));
      expect(isDark(await studio.pixel([380, 400]))).toBe(true);
      expect(isPaper(await studio.pixel([380, 470]))).toBe(true);
      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });

    test('two fingers zoom without leaving a mark', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      const before = await page.locator('.view-status').innerText();
      await studio.pinch([[350, 450], [450, 450]], [[250, 450], [550, 450]]);
      expect(await page.locator('.view-status').innerText()).not.toBe(before);
      expect(await page.isDisabled('button[aria-label="تراجع"]')).toBe(true);
      expect(studio.errors).toEqual([]);
    });

    test('an element follows the finger, again from its frame, and turns', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      await studio.drag(line([300, 400], [460, 400]));
      await page.waitForTimeout(900);
      await page.click('.toolbar button[aria-label="تحريك العناصر"]');
      await page.waitForTimeout(400);
      const apply = page.locator('.tool-options >> text="تطبيق"');
      if (await apply.count()) await apply.click();

      // One gesture: press the element and carry it away.
      const a: Point = [380, 400];
      const b: Point = [500, 640];
      await studio.drag(line(a, b, 16));
      expect(isDark(await studio.pixel(b))).toBe(true);
      expect(isPaper(await studio.pixel(a))).toBe(true);

      // A second drag starts on the frame around the held element.
      const c: Point = [380, 460];
      await studio.drag(line(b, c, 16));
      expect(isDark(await studio.pixel(c))).toBe(true);
      expect(isPaper(await studio.pixel(b))).toBe(true);

      // Quarter turn from the rotate handle.
      // The frame is redrawn a frame after the element; wait until it has settled.
      const rotate = page.locator('.overlay g[aria-label="مقبض التدوير"]');
      let handle = (await rotate.boundingBox())!;
      for (let i = 0; i < 20; i++) {
        await page.waitForTimeout(200);
        const again = (await rotate.boundingBox())!;
        const still = again.x === handle.x && again.y === handle.y;
        handle = again;
        if (still) break;
      }
      const from: Point = [handle.x + handle.width / 2, handle.y + handle.height / 2];
      const up = c[1] - from[1];
      await studio.drag(line(from, [c[0] + up, c[1]], 12));
      expect(isPaper(await studio.pixel([c[0] - 60, c[1]]))).toBe(true);
      expect(isDark(await studio.pixel([c[0], c[1] - 60]))).toBe(true);

      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });

    test('a stroke may start at the symmetry centre; its handle sits apart and still moves it', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      await page.click('button[aria-label="مساعدات الرسم"]');
      await page.click('.sheet [aria-label="التناظر"] >> text="دائري"');
      await page.click('.sheet button[aria-label="إغلاق"]');
      const handle = page.locator('.overlay g[aria-label="مركز التناظر"] .handle');
      const before = (await handle.boundingBox())!;
      // The centre is straight above the handle.
      const centre: Point = [before.x + before.width / 2, before.y + before.height / 2 - 56];
      await studio.drag(line(centre, [centre[0] + 120, centre[1]]));
      const after = (await handle.boundingBox())!;
      expect(after.x).toBe(before.x);
      expect(after.y).toBe(before.y);
      // Drawn, and repeated round the centre: the opposite side has paint too.
      expect(isDark(await studio.pixel([centre[0] + 60, centre[1]]))).toBe(true);
      expect(isDark(await studio.pixel([centre[0] - 60, centre[1]]))).toBe(true);

      // Dragging the handle moves the centre with it.
      const from: Point = [before.x + before.width / 2, before.y + before.height / 2];
      await studio.drag(line(from, [from[0] + 80, from[1] + 40]));
      const moved = (await handle.boundingBox())!;
      expect(Math.abs(moved.x - before.x - 80)).toBeLessThan(6);
      expect(Math.abs(moved.y - before.y - 40)).toBeLessThan(6);
      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });

    test('a ruler end follows the finger', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await page.click('button[aria-label="مساعدات الرسم"]');
      await page.click('.sheet [aria-label="الدليل"] >> text="مسطرة"');
      await page.click('.sheet button[aria-label="إغلاق"]');
      const end = page.locator('.overlay g[aria-label="طرف المسطرة"]').first();
      const box = (await end.boundingBox())!;
      const from: Point = [box.x + box.width / 2, box.y + box.height / 2];
      await studio.drag(line(from, [from[0] + 90, from[1] + 120], 10));
      const moved = (await end.boundingBox())!;
      expect(Math.abs(moved.x - box.x - 90)).toBeLessThan(6);
      expect(Math.abs(moved.y - box.y - 120)).toBeLessThan(6);
      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });
  });
}
