import { expect, test } from '@playwright/test';
import { RENDERERS, openStudio, type Point } from './helpers';

/** Number of dark pixels along a horizontal run, as a rough measure of how much text is there. */
async function ink(studio: Awaited<ReturnType<typeof openStudio>>, y: number, from: number, to: number): Promise<number> {
  let n = 0;
  for (let x = from; x <= to; x += 3) {
    const [r, g, b] = await studio.pixel([x, y]);
    if (r + g + b < 380) n++;
  }
  return n;
}

for (const renderer of RENDERERS) {
  test.describe(renderer.name, () => {
    test('text can be retyped in place, keeps its scaling, and survives a reload', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      const at: Point = [400, 400];
      await page.click('.toolbar button[aria-label="النص"]');
      await page.touchscreen.tap(at[0], at[1]);
      await page.waitForSelector('.text-dialog');
      await page.locator('.text-dialog textarea').fill('IIII');
      await page.click('.text-dialog >> text="وضع النص"');
      await page.waitForSelector('.tool-options >> text="تطبيق"');

      // Enlarge it from a corner, then settle it.
      const corner = (await page.locator('.overlay g[aria-label="زاوية التحويل"]').nth(2).boundingBox())!;
      const from: Point = [corner.x + corner.width / 2, corner.y + corner.height / 2];
      await studio.drag([from, [from[0] + 30, from[1] + 20], [from[0] + 60, from[1] + 40]]);
      await page.click('.tool-options >> text="تطبيق"');
      await page.waitForTimeout(600);
      const before = await ink(studio, at[1], 250, 550);
      expect(before).toBeGreaterThan(3);

      // Touch the text with the text tool: the dialog opens with its words.
      await page.click('.toolbar button[aria-label="النص"]');
      await page.touchscreen.tap(at[0], at[1]);
      await page.waitForSelector('.text-dialog');
      expect(await page.locator('.text-dialog h2').innerText()).toBe('تحرير النص');
      expect(await page.locator('.text-dialog textarea').inputValue()).toBe('IIII');
      await page.locator('.text-dialog textarea').fill('IIIIIIII');
      await page.click('.text-dialog >> text="تحديث النص"');
      await page.waitForTimeout(900);

      await page.screenshot({ path: `test-results/text-after-${renderer.name}.png` });
      // Twice the letters at the same scale: about twice the ink, still centred on the same spot.
      const after = await ink(studio, at[1], 150, 650);
      expect(after).toBeGreaterThan(before * 1.5);
      expect(await page.locator('.layer-row').count()).toBe(0);

      // One undo brings the old words back; redo the new ones.
      await page.click('button[aria-label="تراجع"]');
      await page.waitForTimeout(600);
      expect(Math.abs((await ink(studio, at[1], 150, 650)) - before)).toBeLessThanOrEqual(2);
      await page.click('button[aria-label="إعادة"]');
      await page.waitForTimeout(600);
      expect(Math.abs((await ink(studio, at[1], 150, 650)) - after)).toBeLessThanOrEqual(2);

      // No second layer was made.
      await page.click('.toolbar button[aria-label="الطبقات"]');
      expect(await page.locator('.layer-row').count()).toBe(2);
      expect(await page.locator('.layers-panel >> text="تحرير النص"').count()).toBe(1);
      await page.click('.layers-panel button[aria-label="إغلاق"]');

      // Saved and reopened, the text is still editable.
      await page.waitForTimeout(2500);
      await page.reload();
      await page.waitForSelector('.toolbar');
      await page.waitForTimeout(1500);
      await page.click('.toolbar button[aria-label="النص"]');
      await page.touchscreen.tap(at[0], at[1]);
      await page.waitForSelector('.text-dialog');
      expect(await page.locator('.text-dialog textarea').inputValue()).toBe('IIIIIIII');
      await page.click('.text-dialog >> text="إلغاء"');

      // Empty paper still starts new text.
      await page.touchscreen.tap(200, 200);
      await page.waitForSelector('.text-dialog');
      expect(await page.locator('.text-dialog h2').innerText()).toBe('نص جديد');
      expect(studio.errors).toEqual([]);
    });
  });
}
