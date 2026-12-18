// v2.spec.mjs — does the real engine's output actually reach the screen.
//
// Runs against ?demo=1: a real event log through the real engine (see js/ui/demo.js), never
// IndexedDB, and every write refused with a banner rather than silently doing nothing. That refusal
// is itself a real code path (demoBlocked() in app.js) that a click has to actually reach through
// dom.js's rendering and app.js's event wiring, which is exactly the seam the engine-only tests in
// test/ cannot see. The words are tested there; whether any of it reaches the screen is tested here.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1";

// Drawn for a phone, so tested at one.
test.use({ viewport: { width: 390, height: 844 } });

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

const tab = (page, name) => page.locator("nav.nav .nav-btn", { hasText: name });
const row = (page, name) => page.locator(".v2-row-main", { hasText: name });
const sheetTitle = (page) => page.locator(".sheet-layer .v2-head-title");

test("new screens: the demo boots and Today shows real engine output", async ({ page }) => {
  await page.goto(DEMO);

  await expect(page).toHaveTitle(/Goal Buddy/);
  await expect(page.locator(".v2-dial-n")).toHaveText(/^\d+$/);
  await expect(page.locator(".v2-dial-of")).toContainText("of 100 today");
  // Names from demo.js's fixture, through replay() and the Today model.
  for (const name of ["Steps", "Vape puffs", "Locked apps"]) await expect(row(page, name)).toBeVisible();
});

test("new screens: Today, Board and Me each draw", async ({ page }) => {
  await page.goto(DEMO);

  await tab(page, "Board").click();
  await expect(tab(page, "Board")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".v2-race-title")).toBeVisible();
  await expect(page.locator(".v2-lane").first()).toBeVisible();
  await expect(page.locator(".v2-moments")).toBeVisible();

  await tab(page, "Me").click();
  await expect(tab(page, "Me")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".v2-me-level-title")).toContainText("Level");
  await expect(page.getByText("Weekly points", { exact: true })).toBeVisible();

  await tab(page, "Today").click();
  await expect(page.locator(".v2-dial")).toBeVisible();
});

test("new screens: each habit row has its own colour, and the dial and score sheet use the same ones", async ({ page }) => {
  await page.goto(DEMO);

  const dots = page.locator(".v2-row .v2-dot");
  await expect(dots.first()).toBeVisible();
  const colours = await dots.evaluateAll((list) => list.map((d) => getComputedStyle(d).backgroundColor));
  expect(new Set(colours).size, colours.join(" ")).toBe(colours.length);
  const dial = await page.locator(".v2-dial .v2-dial-fill, .v2-dial .v2-dial-extra").evaluateAll((list) => list.map((p) => getComputedStyle(p).fill));
  expect(dial.length).toBeGreaterThan(0);
  for (const c of dial) expect(colours).toContain(c);

  await page.locator(".v2-dial").click();
  await expect(page.locator(".sheet-layer .v2-meter-bar > i").first()).toBeAttached();
  const bars = await page.locator(".sheet-layer .v2-meter-bar > i").evaluateAll((list) => list.map((b) => getComputedStyle(b).backgroundColor));
  expect(bars.length).toBeGreaterThan(0);
  for (const c of bars) expect(colours).toContain(c);
});

test("new screens: the score breakdown and a habit page open and close", async ({ page }) => {
  await page.goto(DEMO);

  await page.locator(".v2-dial").click();
  await expect(sheetTitle(page)).toContainText("of 100");
  await page.locator(".sheet-layer .v2-close").click();
  await expect(page.locator(".sheet-layer")).toHaveCount(0);

  await row(page, "Locked apps").click();
  await expect(sheetTitle(page)).toHaveText("Locked apps");
  await page.locator(".sheet-layer .v2-close").click();
  await expect(page.locator(".sheet-layer")).toHaveCount(0);
});

test("new screens: a write in the demo is refused with a clear message, not silently", async ({ page }) => {
  await page.goto(DEMO);

  // The new habit pages offer no logging in the demo; the Board's nudge is a write it does offer.
  // Lerato's sleep is typed in by hand and never is, so there is always somebody to nudge.
  await tab(page, "Board").click();
  await page.locator(".v2-moments button", { hasText: "Nudge" }).first().click();

  const banner = page.getByRole("alert");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("This is example data");
});
