// fit.spec.mjs — the new screens fit a phone: nothing on a sheet is wider than the sheet.
//
// Found by pressing every button on every new screen at the narrowest phone widths (a sweep, not a
// test): a habit's page held its grain toggle and its date range in one row that could not wrap, so
// on a phone the row ran about 430px wide. The arrow to the next page of the chart sat beyond the
// edge of the screen, and the sheet panned sideways under a thumb scrolling it up. Nothing else
// looked wrong, which is why nothing had said so. This is the part only a browser can see.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";

// The narrowest phone still in use, two common ones, and the widest a phone gets.
const PHONES = [320, 360, 390, 412];

/** How far the sheet on top is wider than the window it sits in: 0 when it fits, -1 with no sheet. */
const overflow = (page) => page.evaluate(() => {
  const sheet = [...document.querySelectorAll(".sheet-layer .sheet")].pop();
  return sheet ? Math.max(0, sheet.scrollWidth - sheet.clientWidth) : -1;
});

/** How far the chart's "next page" arrow is from being fully on screen: 0 when it is. */
const arrowOffScreen = (page) => page.evaluate(() => {
  const arrow = document.querySelector(".sheet-layer .hd-page[aria-label='Later']");
  if (!arrow) return 0;
  return Math.max(0, Math.round(arrow.getBoundingClientRect().right - window.innerWidth));
});

for (const width of PHONES) {
  test(`every habit's page fits a ${width}px phone, in every chart view`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(DEMO);
    await expect(page.locator(".v2-dial-n")).toHaveText(/^\d+$/);

    const rows = page.locator(".v2-row-main");
    const count = await rows.count();
    expect(count).toBeGreaterThan(3);

    let looked = 0;
    for (let i = 0; i < count; i += 1) {
      await rows.nth(i).click();
      await expect(page.locator(".sheet-layer .hd")).toBeVisible();
      expect(await overflow(page), `habit ${i}, first view, at ${width}px`).toBe(0);
      expect(await arrowOffScreen(page), `habit ${i}: the next-page arrow is off the screen at ${width}px`).toBe(0);
      looked += 1;

      // Each grain of the chart, by position: pressing one repaints the sheet, so a list taken
      // beforehand would be stale by the second press.
      const grains = await page.locator(".sheet-layer .hd-seg-btn").count();
      for (let g = 0; g < grains; g += 1) {
        await page.locator(".sheet-layer .hd-seg-btn").nth(g).click();
        expect(await overflow(page), `habit ${i}, grain ${g}, at ${width}px`).toBe(0);
        expect(await arrowOffScreen(page), `habit ${i}, grain ${g}: the next-page arrow is off the screen at ${width}px`).toBe(0);
        looked += 1;
      }

      await page.keyboard.press("Escape");
      await expect(page.locator(".sheet-layer")).toHaveCount(0);
    }
    // The chart's grains were visited as well as each habit's first view.
    expect(looked).toBeGreaterThan(count);
  });
}
