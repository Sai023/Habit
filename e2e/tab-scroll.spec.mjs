// tab-scroll.spec.mjs — a tab you switch to starts at its top.
//
// Today, Board and Me are one page, and the window's scroll used to carry from one to the next:
// scroll down the Board, tap Me, and Me opened at its bottom. In the app too, where the tab bar is
// the shell's and reaches the page through window.HabitBridge.onNavigate.

import { test, expect } from "@playwright/test";

// Short enough that every tab here scrolls.
test.use({ viewport: { width: 390, height: 560 } });

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
});

const scrollY = (page) => page.evaluate(() => window.scrollY);

/** Scroll as far down as the tab goes, and say how far that was: it has to be somewhere. */
async function toBottom(page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const at = await scrollY(page);
  expect(at, "this tab must be long enough to scroll, or the test proves nothing").toBeGreaterThan(0);
  return at;
}

for (const [screens, url] of [["current screens", "/?demo=1&v2=0"], ["new screens", "/?demo=1&v2=1"]]) {
  test(`${screens}: a tab you switch to starts at its top`, async ({ page }) => {
    await page.goto(url);
    const tab = (name) => page.locator("nav.nav .nav-btn", { hasText: name });

    await tab("Board").click();
    await expect(tab("Board")).toHaveAttribute("aria-current", "page");
    await toBottom(page);

    await tab("Today").click();
    await expect(tab("Today")).toHaveAttribute("aria-current", "page");
    expect(await scrollY(page)).toBe(0);
  });
}

test("in the app, a tab picked on the shell's bar starts at its top too", async ({ page }) => {
  await page.goto("/?demo=1&v2=1");
  await expect(page.locator(".v2-dial")).toBeVisible();
  // What Pause says when it hosts the page, and what its tab bar says when tapped.
  await page.evaluate(() => window.HabitBridge.onBridgeReady(JSON.stringify({ embedded: true, meTab: true })));
  const shellTab = (name) => page.evaluate((to) => window.HabitBridge.onNavigate(JSON.stringify({ tab: to })), name);

  await shellTab("board");
  await expect(page.locator("nav.nav")).toHaveCount(0);   // the shell draws the bar
  await expect(page.locator(".v2-board")).toBeVisible();
  await toBottom(page);

  await shellTab("me");
  await expect(page.locator(".v2-me")).toBeVisible();
  expect(await scrollY(page)).toBe(0);

  // Naming the tab already on screen is not a switch: you keep your place.
  const place = await toBottom(page);
  await shellTab("me");
  expect(await scrollY(page)).toBe(place);
});
