import { expect, test } from '@playwright/test';
import { RENDERERS, isDark, isPaper, line, openStudio, thickBrush, type Point } from './helpers';

for (const renderer of RENDERERS) {
  test.describe(renderer.name, () => {
    test('the shape tool draws outlines with the brush and filled shapes', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      await page.click('.toolbar button[aria-label="الأشكال"]');
      const option = (text: string): Promise<void> => page.click(`.tool-options >> text="${text}"`);
      const drag = (a: Point, b: Point): Promise<void> => studio.drag(line(a, b, 8));
      const undo = async (): Promise<void> => {
        await page.click('button[aria-label="تراجع"]');
        await page.waitForTimeout(400);
      };

      // Rectangle outline: edges painted, middle left empty.
      await drag([300, 250], [460, 370]);
      expect(isDark(await studio.pixel([380, 250]))).toBe(true);
      expect(isDark(await studio.pixel([460, 310]))).toBe(true);
      expect(isPaper(await studio.pixel([380, 310]))).toBe(true);
      await undo();
      expect(isPaper(await studio.pixel([380, 250]))).toBe(true);

      // Filled rectangle: one step, solid inside, nothing outside.
      await option('ممتلئ');
      await drag([300, 250], [460, 370]);
      expect(isDark(await studio.pixel([380, 310]))).toBe(true);
      expect(isPaper(await studio.pixel([480, 310]))).toBe(true);
      await undo();
      expect(isPaper(await studio.pixel([380, 310]))).toBe(true);

      // Filled ellipse: solid at the centre, empty in the box corners.
      await option('بيضاوي');
      await drag([300, 250], [460, 370]);
      expect(isDark(await studio.pixel([380, 310]))).toBe(true);
      expect(isPaper(await studio.pixel([305, 255]))).toBe(true);
      await undo();

      // Ellipse outline.
      await option('حدّ بالفرشاة');
      await drag([300, 250], [460, 370]);
      expect(isDark(await studio.pixel([380, 250]))).toBe(true);
      expect(isPaper(await studio.pixel([380, 310]))).toBe(true);
      await undo();

      // Straight line between the two ends.
      await option('خط');
      await drag([300, 250], [460, 370]);
      expect(isDark(await studio.pixel([380, 310]))).toBe(true);
      expect(isPaper(await studio.pixel([380, 260]))).toBe(true);

      expect(await studio.cancels()).toEqual([]);
      expect(studio.errors).toEqual([]);
    });

    test('the mirrored view shows the picture reversed and drawing lands under the finger', async ({ page }) => {
      const studio = await openStudio(page, renderer.query);
      await thickBrush(page);
      const flip = async (): Promise<void> => {
        await page.click('button[aria-label="مساعدات الرسم"]');
        await page.click('.sheet [role=switch][aria-label="قلب العرض كالمرآة"]');
        await page.click('.sheet button[aria-label="إغلاق"]');
        await page.waitForTimeout(400);
      };
      await studio.drag(line([300, 400], [360, 400]));
      expect(isDark(await studio.pixel([330, 400]))).toBe(true);

      await flip();
      expect(isDark(await studio.pixel([800 - 330, 400]))).toBe(true);
      expect(isPaper(await studio.pixel([330, 400]))).toBe(true);

      // Drawn while mirrored: appears under the finger now, and on the other side once the view is put back.
      await studio.drag(line([250, 520], [310, 520]));
      expect(isDark(await studio.pixel([280, 520]))).toBe(true);
      await flip();
      expect(isDark(await studio.pixel([800 - 280, 520]))).toBe(true);
      expect(isPaper(await studio.pixel([280, 520]))).toBe(true);
      expect(isDark(await studio.pixel([330, 400]))).toBe(true);

      // Two fingers still zoom about their midpoint when mirrored.
      await flip();
      await studio.pinch([[430, 400], [510, 400]], [[390, 400], [550, 400]]);
      expect(isDark(await studio.pixel([800 - 330, 400]))).toBe(true);
      expect(studio.errors).toEqual([]);
    });
  });
}
