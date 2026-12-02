// default.spec.mjs — the new screens are what a phone gets unless it chose the current ones.
//
// The switch itself is tested in test/race.test.mjs. This is the part only a browser can show: what
// opens with nothing in the address, whether a choice survives the next visit, and what a phone
// that cannot store anything gets.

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

async function expectNewScreens(page) {
  await expect(dial(page)).toBeVisible();
  await expect(gear(page)).toHaveCount(1);
  await expect(menu(page)).toHaveCount(0);
}

async function expectCurrentScreens(page) {
  await expect(menu(page)).toBeVisible();
  await expect(dial(page)).toHaveCount(0);
}

test("a phone that has chosen nothing gets the new screens, and nothing is stored for having opened it", async ({ page }) => {
  await page.goto("/?demo=1");
  await expectNewScreens(page);
  expect(await stored(page)).toBeNull();
});

test("choosing the current screens sticks to the next visit, and so does choosing the new ones", async ({ page }) => {
  await page.goto("/?demo=1&v2=0");
  await expectCurrentScreens(page);
  expect(await stored(page)).toBe("0");

  await page.goto("/?demo=1");                       // nothing in the address: the stored choice stands
  await expectCurrentScreens(page);

  await page.goto("/?demo=1&v2=1");
  await expectNewScreens(page);
  expect(await stored(page)).toBe("1");

  await page.goto("/?demo=1");
  await expectNewScreens(page);
});

// The way forward again is the current screens' menu ("Try the new Today"), which the demo refuses to
// open (it is example data), so a browser test cannot press it; ?v2=1 above is the same choice.
test("from the default, Settings goes back to the current screens, and that choice survives a restart", async ({ page }) => {
  await page.goto("/?demo=1");
  await expectNewScreens(page);

  await gear(page).click();
  await page.locator('.sheet-layer [data-setting="screens"]').click();
  await expect(page.locator(".sheet-layer")).toHaveCount(0);
  await expectCurrentScreens(page);
  expect(await stored(page)).toBe("0");

  await page.reload();                               // the choice survives a restart of the app
  await expectCurrentScreens(page);
});

test("a phone that cannot store anything still gets the new screens, and nothing breaks", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } });
  });
  await page.goto("/?demo=1");
  await expectNewScreens(page);
});
