// settings.spec.mjs — the one Settings screen, in a real browser.
//
// What it says is tested in test/settings.test.mjs. This is the part only a browser can show: one
// gear on every tab, the search box keeping what is typed, Back stepping out one level at a time,
// and, inside the app, each phone row asking the phone for its own page.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";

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
const gear = (page) => page.getByRole("button", { name: "Settings", exact: true });
const screen = (page) => page.locator(".sheet-layer .v2-settings");
const title = (page) => page.locator(".sheet-layer .v2-head-title").last();
const search = (page) => page.getByRole("searchbox", { name: "Search settings" });
const setting = (page, id) => page.locator(`.sheet-layer [data-setting="${id}"]`);
const back = (page) => page.evaluate(() => window.onShellBack());

async function openSettings(page) {
  await gear(page).click();
  await expect(screen(page)).toBeVisible();
}

test("one gear on Today, Board and Me opens Settings, and the menu button is gone", async ({ page }) => {
  await page.goto(DEMO);
  for (const name of ["Today", "Board", "Me"]) {
    await tab(page, name).click();
    await expect(page.getByRole("button", { name: "Menu" })).toHaveCount(0);
    await expect(gear(page)).toHaveCount(1);
    await openSettings(page);
    await expect(title(page)).toHaveText("Settings");
    await page.locator(".sheet-layer .v2-close").click();
    await expect(page.locator(".sheet-layer")).toHaveCount(0);
  }
});

test("in a browser it shows the group's settings and nothing about the phone", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  for (const id of ["goals", "habit:urges", "people", "invite", "travel", "seasons", "scoring", "screens"]) {
    await expect(setting(page, id)).toBeVisible();
  }
  // A group's habits are not added or retired from here.
  for (const id of ["add-habit", "retired", "shared-habit"]) await expect(setting(page, id)).toHaveCount(0);
  await expect(setting(page, "budget")).toHaveCount(0);
  await expect(page.locator(".sheet-layer .v2-set-status")).toHaveCount(0);
  await search(page).fill("daily budget");
  await expect(screen(page)).toContainText("No settings match");
});

test("search keeps what is typed, finds by an everyday word, and Back clears it before closing", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  await search(page).click();
  await search(page).pressSequentially("holiday");
  await expect(search(page)).toHaveValue("holiday");
  await expect(search(page)).toBeFocused();
  const first = page.locator(".sheet-layer [data-setting]").first();
  await expect(first).toHaveAttribute("data-setting", "travel");
  await expect(first).toContainText("Season and travel");

  await back(page);
  await expect(search(page)).toHaveValue("");
  await expect(setting(page, "goals")).toBeVisible();
  await back(page);
  await expect(page.locator(".sheet-layer")).toHaveCount(0);
});

test("a result opens what it names, and Settings is still there afterwards", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  await search(page).fill("scoring");
  await setting(page, "scoring").click();
  await expect(page.locator(".sheet-layer")).toHaveCount(2);
  await back(page);
  await expect(page.locator(".sheet-layer")).toHaveCount(1);
  await expect(search(page)).toHaveValue("scoring");
});

test("People opens inside Settings, with a way back", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  await setting(page, "people").click();
  await expect(title(page)).toHaveText("People");
  for (const name of ["You", "Thabo", "Lerato"]) await expect(screen(page)).toContainText(name);
  await page.getByRole("button", { name: "Back to Settings" }).click();
  await expect(title(page)).toHaveText("Settings");
  await setting(page, "people").click();
  await back(page);
  await expect(title(page)).toHaveText("Settings");
});

test("in the demo a change is still refused", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  await setting(page, "habit:steps").click();
  await expect(page.locator(".problem")).toContainText("This is example data");
  await expect(page.locator(".sheet-layer")).toHaveCount(1);
});

test("back to the current screens switches the screens", async ({ page }) => {
  await page.goto(DEMO);
  await openSettings(page);
  await setting(page, "screens").click();
  await expect(page.locator(".sheet-layer")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
  await expect(page.locator(".v2-dial")).toHaveCount(0);
});

// ---- inside the app ----------------------------------------------------------

/** What a 7.11 phone sends: the same sample as test/settings.test.mjs and the phone's own tests. */
const PHONE = {
  budgetMinutes: 120, budgetHabit: "Locked apps", apps: 5, checkInEvery: 15,
  focusHours: { on: false, start: 1320, end: 360 }, eveningCheckIn: { on: true, at: 1200 },
  groupMoments: true, name: "Sam",
  status: { ok: true, title: "Everything's working", sub: "Pause, steps, sleep and sharing", page: "health" },
};

async function insideTheApp(page, announcement) {
  await page.addInitScript(() => {
    window.__phone = [];
    window.PauseNative = {
      requestReady() {}, setSheetOpen() {}, setSummary() {}, setSyncConfig() {},
      openPhoneSetting(json) { window.__phone.push(["openPhoneSetting", json]); },
      openSettings() { window.__phone.push(["openSettings"]); },
      openFocus() { window.__phone.push(["openFocus"]); },
      openFocusHours() { window.__phone.push(["openFocusHours"]); },
    };
  });
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await announce(page, announcement);
}

const announce = (page, payload) => page.evaluate((p) => window.HabitBridge.onBridgeReady(JSON.stringify(p)), payload);
const phoneCalls = (page) => page.evaluate(() => window.__phone);
// A tapped phone row hands off through an import (app.js, onPhoneSetting), so the call reaches the
// phone a moment after the click returns. Waiting for it is the test; reading once raced the import
// whenever the machine was busy.
const expectPhoneCalls = (page, calls) => expect.poll(() => phoneCalls(page), { message: "the calls the phone was asked for" }).toEqual(calls);

test("in the app, phone rows show the phone's values and open the phone's pages", async ({ page }) => {
  const NEW = { version: 1, embedded: true, meTab: true, settingsPages: true, focusSettings: true, focusHoursLink: true, pause: { accessibility: true } };
  await insideTheApp(page, { ...NEW, phoneSettings: PHONE });
  await expect(gear(page)).toHaveCount(1);
  await openSettings(page);
  await expect(setting(page, "budget")).toContainText("2h");
  await expect(setting(page, "apps")).toContainText("5");
  await expect(page.locator(".sheet-layer .v2-set-status")).toContainText("Everything's working");

  await setting(page, "budget").click();
  await page.locator(".sheet-layer .v2-set-status").click();
  await setting(page, "evening").click();
  await expectPhoneCalls(page, [
    ["openPhoneSetting", '{"page":"budget"}'],
    ["openPhoneSetting", '{"page":"health"}'],
    ["openPhoneSetting", '{"page":"notifications"}'],
  ]);
  await expect(page.locator(".sheet-layer")).toHaveCount(1);

  // The phone sends its settings again when its page closes, and the open screen shows them.
  await page.evaluate((p) => window.HabitBridge.onPhoneSettings(JSON.stringify(p)), { ...PHONE, budgetMinutes: 90 });
  await expect(setting(page, "budget")).toContainText("1h 30m");
  // So does a whole announcement, which is what coming back to the app brings.
  await announce(page, { ...NEW, phoneSettings: { ...PHONE, budgetMinutes: 45 } });
  await expect(setting(page, "budget")).toContainText("45m");
});

test("the warning that Pause is off opens Android's switch, on Today and in Settings", async ({ page }) => {
  await insideTheApp(page, { version: 1, embedded: true, meTab: true, settingsPages: true, focusSettings: true, pause: { accessibility: false } });
  // The demo does not repaint on an announcement, so switch tabs the way the app's bar does.
  for (const tabName of ["board", "today"]) await page.evaluate((to) => window.HabitBridge.onNavigate(JSON.stringify({ tab: to })), tabName);
  await page.locator(".v2-alert").click();
  await openSettings(page);
  const status = page.locator(".sheet-layer .v2-set-status");
  await expect(status).toContainText("Pause isn’t watching");
  await status.click();
  await expectPhoneCalls(page, [
    ["openPhoneSetting", '{"page":"accessibility"}'],
    ["openPhoneSetting", '{"page":"accessibility"}'],
  ]);
});

test("an older app opens the closest page it can", async ({ page }) => {
  await insideTheApp(page, { version: 1, embedded: true, meTab: true, focusSettings: true, focusHoursLink: true });
  await openSettings(page);
  await setting(page, "budget").click();
  await setting(page, "focusHours").click();
  await setting(page, "apps").click();
  await expectPhoneCalls(page, [["openFocus"], ["openFocusHours"], ["openSettings"]]);
});
