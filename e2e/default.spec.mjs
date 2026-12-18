// default.spec.mjs — there is one set of screens, and nothing in the address or in storage changes it.
//
// There used to be an older set that a phone could choose: `?v2=0` in the address, or Settings' "Back
// to the current screens", with the choice remembered in storage. Both are gone. What this guards is
// what the phones that made that choice now get (the screens, like everyone), and that opening the app
// no longer writes anything about screens.

import { test, expect } from "@playwright/test";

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

const dial = (page) => page.locator(".v2-dial");
const menu = (page) => page.getByRole("button", { name: "Menu" });
const gear = (page) => page.getByRole("button", { name: "Settings", exact: true });
const stored = (page) => page.evaluate(() => localStorage.getItem("gb.v2"));

async function expectTheScreens(page) {
  await expect(dial(page)).toBeVisible();
  await expect(gear(page)).toHaveCount(1);
  await expect(menu(page)).toHaveCount(0);
}

test("opening the app draws the screens, and stores nothing about them", async ({ page }) => {
  await page.goto("/?demo=1");
  await expectTheScreens(page);
  expect(await stored(page)).toBeNull();
});

test("a phone that chose the older screens, in the address or in storage, gets these ones", async ({ page }) => {
  // What such a phone holds: the stored choice, and for good measure the address that made it.
  await page.addInitScript(() => { try { localStorage.setItem("gb.v2", "0"); } catch { /* none */ } });
  await page.goto("/?demo=1&v2=0");
  await expectTheScreens(page);

  await page.goto("/?demo=1");
  await expectTheScreens(page);
});

test("Settings has no way back to older screens", async ({ page }) => {
  await page.goto("/?demo=1");
  await gear(page).click();
  await expect(page.locator(".sheet-layer .v2-settings")).toBeVisible();
  await expect(page.locator('.sheet-layer [data-setting="screens"]')).toHaveCount(0);
  await expect(page.locator(".sheet-layer")).not.toContainText(/current screens/i);
});

test("a phone that cannot store anything still gets the screens, and nothing breaks", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } });
  });
  await page.goto("/?demo=1");
  await expectTheScreens(page);
});
