// settings-edge.spec.mjs — the Settings screen under the conditions a careful tester would try.
//
// settings.spec.mjs covers the normal paths. This is the other half: groups nobody planned for
// (no habits, forty-character names, markup in a name), the screen at 320px and at a larger text
// size, a search that finds nothing, and the keyboard and screen-reader paths. The real screen is
// opened with an invented group through a small harness, so none of it depends on the demo's data.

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

const sheet = (page) => page.locator(".sheet-layer .sheet").last();
const search = (page) => page.getByRole("searchbox", { name: "Search settings" });
const setting = (page, id) => page.locator(`.sheet-layer [data-setting="${id}"]`);
const live = (page) => page.locator(".sheet-layer .v2-sr");
const back = (page) => page.evaluate(() => window.onShellBack());

/** Installs window.__h: opens the real Settings screen with a group made up on the spot. */
async function installHarness() {
  const { replay } = await import("/js/habits.js");
  const S = await import("/js/schema.js");
  const { openSettingsSheet } = await import("/js/ui/settingssheet.js");
  const { readPhoneSettings } = await import("/js/settings.js");
  const TZ = "Africa/Johannesburg";
  let seq = 0;
  const t0 = Date.UTC(2026, 9, 1, 4);
  const E = (spec, ts = t0) => ({ eventId: "h" + String(++seq).padStart(5, "0"), ts, seq, author: "me", ...spec });
  const habit = (id, name, o = {}) => E(S.ev.habit(id, {
    name, tz: TZ, scored: true, period: S.PERIOD.DAY, target: 1,
    direction: o.direction === "AT_MOST" ? S.AT_MOST : S.AT_LEAST, metric: S.METRIC[o.metric || "STEPS"],
  }));
  const dataOf = (spec) => {
    seq = 0;
    const events = [
      ...(spec.meta ? [E(S.ev.meta({ name: spec.meta }))] : []),
      ...(spec.members || [["me", "Sam"], ["jo", "Jo"]]).map(([id, n]) => E(S.ev.member(id, n))),
      ...(spec.habits || []).map(([id, n, o]) => habit(id, n, o)),
      ...(spec.retired || []).flatMap(([id, n]) => [habit(id, n), E(S.ev.deleteHabit(id), t0 + 1000)]),
    ];
    return {
      state: replay(events), me: "me", today: "2026-12-01", caps: spec.caps || { embedded: false },
      phone: spec.phone ? readPhoneSettings(spec.phone) : null, pause: spec.pause || null,
    };
  };
  const calls = [];
  const actions = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); } });
  window.__h = {
    calls,
    open(spec) {
      window.__sheet = openSettingsSheet(document.body, { data: dataOf(spec), actions, onClosed() { window.__closed = (window.__closed || 0) + 1; } });
    },
    update(spec) { window.__sheet.update(dataOf(spec)); },
  };
}

async function openWith(page, spec = {}) {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.evaluate(installHarness);
  await page.evaluate((s) => window.__h.open(s), spec);
  await expect(sheet(page)).toBeVisible();
}

const IN_APP = { embedded: true, meTab: true, settingsPages: true, focusSettings: true, focusHoursLink: true };
const PHONE = {
  budgetMinutes: 120, budgetHabit: "Locked apps", apps: 5, checkInEvery: 15,
  focusHours: { on: false, start: 1320, end: 360 }, eveningCheckIn: { on: true, at: 1200 }, groupMoments: true, name: "Sam",
  status: { ok: true, title: "Everything's working", sub: "Pause, steps, sleep and sharing", page: "health" },
};
const SIX = [
  ["steps", "Steps", { metric: "STEPS" }], ["gym", "Workouts", { metric: "SESSIONS" }], ["screen", "Locked apps", { metric: "SCREEN_MINUTES", direction: "AT_MOST" }],
  ["puffs", "Vape urges", { metric: "PUFFS", direction: "AT_MOST" }], ["sleep", "Sleep", { metric: "SLEEP" }], ["save", "Savings", { metric: "AMOUNT" }],
];

/** Nothing sideways, and no line of text cut off: what a tester looks for at a small size. */
async function expectNothingCut(page) {
  const found = await page.evaluate(() => {
    const panel = document.querySelector(".sheet-layer .sheet");
    const cut = [];
    for (const n of panel.querySelectorAll(".v2-list-text b, .v2-list-text span, .v2-list-value, .v2-set-none")) {
      if (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) cut.push((n.textContent || "").slice(0, 40));
    }
    return { sideways: panel.scrollWidth - panel.clientWidth, cut };
  });
  expect(found.sideways, "the sheet scrolls sideways").toBeLessThanOrEqual(1);
  expect(found.cut, "text that is cut off").toEqual([]);
}

const AWKWARD = [
  ["w1", "Walk the dog around the park every single morning before work starts", { metric: "SESSIONS" }],
  ["w2", "Supercalifragilisticexpialidocious".repeat(2), { metric: "SLEEP" }],
  ["w3", "💪🏽 Gym", { metric: "PUFFS", direction: "AT_MOST" }],
  ["w4", "<img src=x onerror=window.__pwned=1>", { metric: "AMOUNT" }],
];

// ---- when nothing matches -------------------------------------------------------------------

test("a search that finds nothing stays inside the sheet, and offers a way out", async ({ page }) => {
  await openWith(page, { habits: SIX });
  await search(page).fill("x".repeat(150));
  await expect(sheet(page)).toContainText("No settings match");
  await expectNothingCut(page);
  await expect(live(page)).toHaveText("No settings match");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search(page)).toHaveValue("");
  await expect(setting(page, "goals")).toBeVisible();
  await expect(live(page)).toHaveText("");
});

test("when nothing has every word, the closest settings are shown and said to be", async ({ page }) => {
  await openWith(page, { habits: SIX, caps: IN_APP, phone: PHONE });
  await search(page).fill("budget zebra");
  await expect(sheet(page)).toContainText("Closest matches");
  await expect(setting(page, "budget")).toBeVisible();
  await expect(live(page)).toContainText("No exact match");
  await search(page).fill("zebra");
  await expect(sheet(page)).not.toContainText("Closest matches");
  await expect(sheet(page)).toContainText("No settings match");
});

test("a question and a typo both find what they mean", async ({ page }) => {
  await openWith(page, { habits: SIX, caps: IN_APP, phone: PHONE });
  await search(page).fill("how do i turn off notifications");
  await expect(page.locator(".sheet-layer [data-setting]").first()).toHaveAttribute("data-setting", "evening");
  await search(page).fill("budjet");
  await expect(page.locator(".sheet-layer [data-setting]").first()).toHaveAttribute("data-setting", "budget");
  await expect(live(page)).toContainText("found");
});

test("a habit named with only an emoji is found by it", async ({ page }) => {
  await openWith(page, { habits: [["a", "💪"], ["b", "Steps"]] });
  await search(page).fill("💪");
  await expect(setting(page, "habit:a")).toBeVisible();
  await expect(live(page)).toHaveText("1 setting found");
});

// ---- names and sizes nobody planned for ------------------------------------------------------

test("long names wrap instead of being cut off, at the smallest phone width", async ({ page }) => {
  await openWith(page, { habits: AWKWARD, meta: "The Extremely Long Named Accountability Club of Cape Town and Surrounds", members: [["me", "A".repeat(45)], ["jo", "Jo"], ["jo2", "Jo"]] });
  await page.setViewportSize({ width: 320, height: 568 });
  await expectNothingCut(page);
  for (const [id, name] of AWKWARD) await expect(setting(page, "habit:" + id)).toContainText(name);
  await setting(page, "people").click();
  await expectNothingCut(page);
});

test("a larger text size keeps every title whole and nothing sideways", async ({ page }) => {
  await openWith(page, { habits: AWKWARD, caps: IN_APP, phone: { ...PHONE, name: "Bartholomew-Alexander Montgomery", focusHours: { on: true, start: 1320, end: 1320 }, status: { ok: false, title: "Steps and sleep aren’t allowed", sub: "Tap to allow Health Connect so that steps and sleep can be counted again", page: "health" } } });
  await page.addStyleTag({ content: ":root{--fs-title:35px;--fs-body:24px;--fs-small:21px;--fs-micro:18px}" });
  await expectNothingCut(page);
  await expect(page.locator(".sheet-layer .v2-set-status")).toContainText("Steps and sleep aren’t allowed");
  await expect(setting(page, "focusHours")).toContainText("All day");
  await search(page).fill("check");
  await expectNothingCut(page);
});

test("markup in a name is shown as text and does nothing", async ({ page }) => {
  await openWith(page, { habits: AWKWARD });
  await expect(setting(page, "habit:w4")).toContainText("<img src=x onerror=window.__pwned=1>");
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await expect(page.locator(".sheet-layer img")).toHaveCount(0);
  await search(page).fill("<img src=x");
  await expect(setting(page, "habit:w4")).toBeVisible();
});

test("many habits fit, colour and scroll", async ({ page }) => {
  const many = Array.from({ length: 14 }, (_, i) => ["h" + i, "Habit number " + i, { metric: ["STEPS", "SESSIONS", "SCREEN_MINUTES", "PUFFS", "SLEEP", "AMOUNT", "ACTIVE_CALORIES", "APP_OPENS"][i % 8] }]);
  await openWith(page, { habits: many });
  await expect(page.locator(".sheet-layer [data-setting^='habit:']")).toHaveCount(14);
  await expectNothingCut(page);
  expect(await page.evaluate(() => { const s = document.querySelector(".sheet-layer .sheet"); return s.scrollHeight > s.clientHeight; })).toBe(true);
});

// ---- groups with a different shape ------------------------------------------------------------

test("a group with no habits does not offer goals it cannot open", async ({ page }) => {
  await openWith(page, { habits: [] });
  await expect(setting(page, "goals")).toHaveCount(0);
  await expect(setting(page, "add-habit")).toBeVisible();
  await search(page).fill("reminder");
  await expect(sheet(page)).toContainText("No settings match");
  await search(page).fill("");
  await setting(page, "add-habit").click();
  expect(await page.evaluate(() => window.__h.calls)).toEqual([["editHabit", null]]);
});

test("retired habits: counted, listed, brought back with a question first, and the page leaves when none are left", async ({ page }) => {
  await openWith(page, { habits: SIX, retired: [["r1", "Water"], ["r2", "Reading"]] });
  await expect(setting(page, "retired")).toContainText("2");
  await setting(page, "retired").click();
  await expect(page.locator(".sheet-layer .v2-head-title").last()).toHaveText("Retired habits");
  await expect(sheet(page)).toContainText("Water");
  await expect(sheet(page)).toContainText("Reading");
  await page.getByRole("button", { name: "Bring back" }).first().click();
  await expect(page.getByRole("button", { name: "Leave it retired" })).toBeVisible();
  await page.getByRole("button", { name: "Leave it retired" }).click();
  expect(await page.evaluate(() => window.__h.calls)).toEqual([]);
  await page.getByRole("button", { name: "Bring back" }).first().click();
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect.poll(() => page.evaluate(() => window.__h.calls.map((c) => c[0] + ":" + c[1]))).toHaveLength(1);
  // The app answers by sending the group again, now with nothing retired.
  await page.evaluate(() => window.__h.update({ habits: [["steps", "Steps"], ["r1", "Water"], ["r2", "Reading"]] }));
  await expect(page.locator(".sheet-layer .v2-head-title").last()).toHaveText("Settings");
  await expect(setting(page, "retired")).toHaveCount(0);
});

test("the same person twice is pointed out, and merging asks first", async ({ page }) => {
  await openWith(page, { habits: SIX, members: [["me", "Sam"], ["jo", "Jo"], ["jo2", "Jo"]] });
  await expect(setting(page, "people")).toContainText("Someone looks to be here twice");
  await setting(page, "people").click();
  await expect(sheet(page)).toContainText("2 people called Jo");
  // The question opens a moment after the tap, and goes a moment after its answer. Each step waits
  // for the question to be there (or gone) before it reaches for a button: "the last Merge" taken
  // before the question exists is the page's own, which the question then covers.
  const question = page.getByRole("heading", { name: "Merge into one Jo?" });
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(question).toBeVisible();
  await page.getByRole("button", { name: "Leave separate" }).click();
  await expect(question).toHaveCount(0);
  expect(await page.evaluate(() => window.__h.calls)).toEqual([]);
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(question).toBeVisible();
  await page.getByRole("button", { name: "Merge", exact: true }).last().click();
  await expect.poll(() => page.evaluate(() => window.__h.calls.length)).toBe(1);
  const [name, from, into] = await page.evaluate(() => window.__h.calls[0]);
  expect(name).toBe("merge");
  expect(new Set([from, into])).toEqual(new Set(["jo", "jo2"]));
});

// ---- the keyboard, the screen reader, and the thumb --------------------------------------------

test("it is announced as a dialog, with its sections as headings and focus inside it", async ({ page }) => {
  await openWith(page, { habits: SIX });
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your habits" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Group" })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement.className)).toContain("v2-head-title");
  await search(page).fill("holiday");
  await expect(live(page)).toHaveText("1 setting found");
  await setting(page, "travel").waitFor();
});

test("a page inside Settings is announced and focused too", async ({ page }) => {
  await openWith(page, { habits: SIX });
  await setting(page, "people").click();
  expect(await page.evaluate(() => document.activeElement.textContent)).toBe("People");
  await page.getByRole("button", { name: "Back to Settings" }).click();
  expect(await page.evaluate(() => document.activeElement.textContent)).toBe("Settings");
});

test("the search stays at the top while the list scrolls, and a new search starts from the top", async ({ page }) => {
  const many = Array.from({ length: 14 }, (_, i) => ["h" + i, "Habit number " + i]);
  await openWith(page, { habits: many });
  await page.evaluate(() => { document.querySelector(".sheet-layer .sheet").scrollTop = 600; });
  const gap = await page.evaluate(() => {
    const bar = document.querySelector(".sheet-layer .v2-set-searchbar").getBoundingClientRect();
    return bar.top - document.querySelector(".sheet-layer .sheet").getBoundingClientRect().top;
  });
  // Flush with the top of the sheet: nothing scrolled shows through above it.
  expect(gap).toBeGreaterThanOrEqual(-1);
  expect(gap).toBeLessThan(3);
  await search(page).fill("h");
  expect(await page.evaluate(() => document.querySelector(".sheet-layer .sheet").scrollTop)).toBe(0);
});

test("Enter puts the keyboard away and keeps the results", async ({ page }) => {
  await openWith(page, { habits: SIX });
  await search(page).click();
  await page.keyboard.type("travel");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => document.activeElement.className)).not.toContain("v2-set-search");
  await expect(search(page)).toHaveValue("travel");
  await expect(setting(page, "travel")).toBeVisible();
});

test("a fresh announcement from the phone does not take the search or the place away", async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(search(page)).toBeVisible();
  await search(page).click();
  await page.keyboard.type("hol");
  const same = await page.evaluate(() => { window.__input = document.querySelector(".v2-set-search"); return true; });
  expect(same).toBe(true);
  await page.evaluate(() => window.HabitBridge.onPhoneSettings(JSON.stringify({ budgetMinutes: 60 })));
  await page.evaluate(() => window.HabitBridge.onBridgeReady(JSON.stringify({ version: 1 })));
  expect(await page.evaluate(() => document.querySelector(".v2-set-search") === window.__input && document.activeElement === window.__input)).toBe(true);
  await expect(search(page)).toHaveValue("hol");
});

test("Escape steps back one thing at a time, over stacked sheets too", async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await setting(page, "scoring").click();
  await expect(page.locator(".sheet-layer")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sheet-layer")).toHaveCount(1);
  await search(page).fill("travel");
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveValue("");
  await expect(page.locator(".sheet-layer")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sheet-layer")).toHaveCount(0);
});

test("tapping the gear again and again opens Settings once", async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.evaluate(() => { const gear = document.querySelector("button.v2-top-menu[aria-label='Settings']"); gear.click(); gear.click(); gear.click(); });
  await expect(search(page)).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator(".sheet-layer")).toHaveCount(1);
});

test("the place in the list survives a page and back", async ({ page }) => {
  const many = Array.from({ length: 14 }, (_, i) => ["h" + i, "Habit number " + i]);
  await openWith(page, { habits: many });
  // Scrolled, then tapped from the page itself: a test's own click would scroll the row into view first.
  const mark = await page.evaluate(() => {
    const panel = document.querySelector(".sheet-layer .sheet");
    panel.scrollTop = 480;
    const at = panel.scrollTop;
    document.querySelector(".sheet-layer [data-setting='people']").click();
    return at;
  });
  expect(mark).toBe(480);
  expect(await page.evaluate(() => document.querySelector(".sheet-layer .sheet").scrollTop)).toBe(0);
  await back(page);
  expect(await page.evaluate(() => document.querySelector(".sheet-layer .sheet").scrollTop)).toBe(mark);
});

// ---- what the phone says ----------------------------------------------------------------------

test("a name, a window and a warning that are all too long still fit at 320px", async ({ page }) => {
  await openWith(page, {
    habits: SIX, caps: IN_APP,
    phone: { ...PHONE, name: "Bartholomew-Alexander-Montgomery-the-Third", apps: 123, budgetMinutes: 1440, focusHours: { on: true, start: 0, end: 0 }, eveningCheckIn: { on: true, at: 0 }, status: { ok: false, title: "Steps and sleep aren’t allowed", sub: "Tap to allow Health Connect so that steps and sleep can be counted again", page: "health" } },
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await expectNothingCut(page);
  await expect(setting(page, "focusHours")).toContainText("All day");
  await expect(setting(page, "budget")).toContainText("24h");
  await expect(setting(page, "evening")).toContainText("00:00");
});

test("with nothing from the phone, its rows show no values and the screen says nothing is wrong", async ({ page }) => {
  await openWith(page, { habits: SIX, caps: IN_APP, phone: null });
  await expect(setting(page, "budget")).toBeVisible();
  await expect(setting(page, "budget").locator(".v2-list-value")).toHaveCount(0);
  await expect(page.locator(".sheet-layer .v2-set-status")).toHaveCount(0);
});
