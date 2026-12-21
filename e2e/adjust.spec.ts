import { expect, test } from '@playwright/test';
import { RENDERERS, line, openStudio, thickBrush, type Point } from './helpers';

for (const renderer of RENDERERS) {
  test.describe(renderer.name, () => {
    test('colour adjustment previews, cancels, applies and undoes', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      // A red stroke.
      await page.click('button[aria-label="اللون"]');
      const hex = page.locator('.hex-row input');
      await hex.fill('#C8222B');
      await hex.blur();
      await page.keyboard.press('Escape');
      const at: Point = [380, 400];
      await studio.drag(line([300, 400], [460, 400]));
      await page.waitForTimeout(900);
      const red = await studio.pixel(at);
      expect(red[0]).toBeGreaterThan(150);
      expect(red[1]).toBeLessThan(90);

      const open = async (): Promise<void> => {
        await page.click('.toolbar button[aria-label="الطبقات"]');
        await page.click('.layers-panel >> text="تعديل الألوان والتمويه"');
        await page.waitForSelector('.adjust-panel');
      };
      const set = async (label: string, value: number): Promise<void> => {
        await page.locator(`.adjust-panel input[aria-label="${label}"]`).fill(String(value));
        await page.waitForTimeout(250);
      };

      // Preview: no saturation turns the stroke grey; cancel restores it.
      await open();
      await set('التشبّع', -100);
      const grey = await studio.pixel(at);
      expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(8);
      await page.click('.adjust-panel >> text="إلغاء"');
      await page.waitForTimeout(250);
      expect(await studio.pixel(at)).toEqual(red);
      expect(await page.isDisabled('button[aria-label="إعادة"]')).toBe(true);

      // Hue half a turn + apply: red becomes cyan-ish, as one undo step.
      await open();
      await set('الصبغة', 180);
      await page.click('.adjust-panel >> text="تطبيق"');
      await page.waitForTimeout(400);
      const turned = await studio.pixel(at);
      expect(turned[0]).toBeLessThan(turned[2]);
      await page.click('button[aria-label="تراجع"]');
      await page.waitForTimeout(400);
      expect(await studio.pixel(at)).toEqual(red);
      await page.click('button[aria-label="إعادة"]');
      await page.waitForTimeout(400);
      expect(await studio.pixel(at)).toEqual(turned);

      // Blur thins the stroke out: its middle moves toward the paper colour.
      await open();
      await set('التمويه', 40);
      await page.click('.adjust-panel >> text="تطبيق"');
      await page.waitForTimeout(400);
      const soft = await studio.pixel(at);
      const lightness = (c: number[]): number => c[0]! + c[1]! + c[2]!;
      expect(lightness(soft)).toBeGreaterThan(lightness(turned) + 30);
      await page.click('button[aria-label="تراجع"]');
      await page.waitForTimeout(400);
      expect(await studio.pixel(at)).toEqual(turned);

      expect(studio.errors).toEqual([]);
    });
  });
}
