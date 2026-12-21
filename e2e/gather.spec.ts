import { expect, test } from '@playwright/test';
import { RENDERERS, isDark, isPaper, line, openStudio, thickBrush, type Point } from './helpers';

for (const renderer of RENDERERS) {
  test.describe(renderer.name, () => {
    test('several elements are held, moved and undone together', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      const newLayer = async (): Promise<void> => {
        await page.waitForTimeout(700);
        await page.click('.toolbar button[aria-label="الطبقات"]');
        await page.click('button[aria-label="طبقة جديدة"]');
        await page.click('.layers-panel button[aria-label="إغلاق"]');
      };
      // Three marks on three layers.
      await studio.drag(line([300, 300], [400, 300]));
      await newLayer();
      await studio.drag(line([300, 400], [400, 400]));
      await newLayer();
      await studio.drag(line([300, 500], [400, 500]));
      await page.waitForTimeout(700);

      await page.click('.toolbar button[aria-label="تحريك العناصر"]');
      await page.waitForTimeout(400);
      // Hold the first, switch gathering on, add the second.
      await page.touchscreen.tap(350, 300);
      await page.waitForSelector('.tool-options button[aria-label="إمساك عناصر أخرى معه"]');
      await page.click('.tool-options button[aria-label="إمساك عناصر أخرى معه"]');
      await page.touchscreen.tap(350, 400);
      await page.waitForSelector('.held-count');
      expect(await page.locator('.held-count').innerText()).toContain('2');
      // One-element actions step aside while several are held.
      expect(await page.locator('.tool-options button[aria-label="نسخ"]').count()).toBe(0);

      // Drag the shared frame: both go, the third stays.
      const from: Point = [350, 350];
      await studio.drag(line(from, [from[0] + 200, from[1] + 30], 10));
      await page.click('.tool-options >> text="تطبيق"');
      await page.waitForTimeout(700);
      expect(isDark(await studio.pixel([550, 330]))).toBe(true);
      expect(isDark(await studio.pixel([550, 430]))).toBe(true);
      expect(isPaper(await studio.pixel([350, 300]))).toBe(true);
      expect(isPaper(await studio.pixel([350, 400]))).toBe(true);
      expect(isDark(await studio.pixel([350, 500]))).toBe(true);

      // One undo puts both back; still three layers.
      await page.click('.toolbar button[aria-label="الفرشاة"]');
      await page.click('button[aria-label="تراجع"]');
      await page.waitForTimeout(700);
      expect(isDark(await studio.pixel([350, 300]))).toBe(true);
      expect(isDark(await studio.pixel([350, 400]))).toBe(true);
      expect(isPaper(await studio.pixel([550, 330]))).toBe(true);
      expect(isPaper(await studio.pixel([550, 430]))).toBe(true);
      await page.click('.toolbar button[aria-label="الطبقات"]');
      expect(await page.locator('.layer-row').count()).toBe(3);
      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });
  });
}
