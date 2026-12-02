// scoring.spec.mjs — "How scoring works" is short, and drawn in the colours of the dial it explains.
//
// Reviewed on a phone: 520 words in seven sections that said the same hundred five times, in a wall of
// dim grey, with a bar in four category colours while the dial on Today is drawn in a colour per habit.
// A page that explains the dial should look like the dial. This is the part only a browser can show.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";

// What a person will read in a minute and a half or less, at 200 words a minute, with room for the
// reader's own habits in the legend. The page was 520. A rule added later has to make room by being short.
const WORD_BUDGET = 270;
// A group that is not tracking everything also gets a line of its own arithmetic, which the budget leaves room for.
const WORD_BUDGET_WITH_TODAY_LINE = 285;

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.setViewportSize({ width: 365, height: 627 });
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

async function openFromSettings(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('.sheet-layer [data-setting="scoring"]').click();
  await expect(page.locator(".sheet-layer .scoring")).toBeVisible();
}

/** The page on top, as text. */
const pageText = (page) => page.evaluate(() => [...document.querySelectorAll(".sheet-layer .sheet")].pop().innerText.replace(/\s+/g, " ").trim());

test("the page can be read in about a minute and a half", async ({ page }) => {
  await openFromSettings(page);
  const words = (await pageText(page)).split(" ").filter(Boolean).length;
  expect(words, `the page is ${words} words`).toBeLessThanOrEqual(WORD_BUDGET);
});

test("the split is drawn in the dial's own colours, slice for slice", async ({ page }) => {
  // What the dial on Today is made of, in order: each slice's hue and the colour it paints.
  const dial = await page.evaluate(() => [...document.querySelectorAll(".v2-dial .v2-dial-track")].map((p) => ({
    hue: [...p.classList].find((c) => /^hue-\d+$/.test(c)),
    colour: getComputedStyle(p).fill,
  })));
  expect(dial.length, "the dial has slices").toBeGreaterThan(3);

  await openFromSettings(page);
  const bar = await page.evaluate(() => [...document.querySelectorAll(".sheet-layer .scoring .v2-scoring-seg")].map((s) => ({
    hue: [...s.classList].find((c) => /^hue-\d+$/.test(c)),
    colour: getComputedStyle(s).backgroundColor,
  })));
  expect(bar, "the bar has one segment for each slice of the dial, in its colour").toEqual(dial);
});

test("none of the old category colours is left on the page", async ({ page }) => {
  await openFromSettings(page);
  const old = await page.evaluate(() => document.querySelectorAll(".sheet-layer .scoring .seg-fitness, .sheet-layer .scoring .seg-discipline, .sheet-layer .scoring .seg-rest, .sheet-layer .scoring .seg-money").length);
  expect(old).toBe(0);
});

test("each category says what it is worth and which of your habits share it", async ({ page }) => {
  await openFromSettings(page);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".sheet-layer .scoring .v2-scoring-cat")].map((r) => r.innerText.replace(/\s+/g, " ").trim()));
  expect(rows.length).toBe(4);
  expect(rows[0]).toMatch(/Core fitness.*40/);
  expect(rows[0]).toMatch(/Steps/);
  expect(rows[0]).toMatch(/Workouts/);
  expect(rows[1]).toMatch(/Discipline.*30/);
  expect(rows[2]).toMatch(/Rest & recovery.*15/);
  expect(rows[2]).toMatch(/Sleep/);
  expect(rows[3]).toMatch(/Savings.*15/);
});

test("a group tracking one thing is told, in its own numbers, that the rest of the hundred goes to it", async ({ page }) => {
  await page.evaluate(async () => {
    const { replay } = await import("/js/habits.js");
    const S = await import("/js/schema.js");
    const { openScoringSheet } = await import("/js/ui/scoringsheet.js");
    let seq = 0;
    const t0 = Date.UTC(2026, 9, 1, 4);
    const E = (spec) => ({ eventId: "s" + String(++seq).padStart(5, "0"), ts: t0, seq, author: "me", ...spec });
    const state = replay([
      E(S.ev.member("me", "Sam")),
      E(S.ev.habit("steps", { name: "Steps", tz: "Africa/Johannesburg", scored: true, period: S.PERIOD.DAY, target: 10000, direction: S.AT_LEAST, metric: S.METRIC.STEPS })),
    ]);
    openScoringSheet(document.body, { state, me: "me", today: "2026-12-01", onDone() {}, v2: true });
  });
  await expect(page.locator(".sheet-layer .scoring").last()).toBeVisible();
  const text = await pageText(page);
  expect(text).toMatch(/Today:.*Core fitness is worth 100 instead of 40/);
  expect(text).not.toMatch(/judged|not being/i);
  const words = text.split(" ").filter(Boolean).length;
  expect(words, `the page is ${words} words`).toBeLessThanOrEqual(WORD_BUDGET_WITH_TODAY_LINE);
});

test("the answer is on the first screen: the claim, the split and every category, without scrolling", async ({ page }) => {
  await openFromSettings(page);
  const gap = await page.evaluate(() => {
    const panel = [...document.querySelectorAll(".sheet-layer .sheet")].pop();
    const edge = panel.getBoundingClientRect().bottom;
    const last = [...panel.querySelectorAll(".v2-scoring-cat")].pop().getBoundingClientRect().bottom;
    return Math.round(edge - last);
  });
  expect(gap, "the last category row ends above the bottom of the sheet").toBeGreaterThanOrEqual(0);
});

test("its sections are headings, so a screen reader can move between them", async ({ page }) => {
  await openFromSettings(page);
  const headings = await page.evaluate(() => [...document.querySelectorAll(".sheet-layer .scoring [role='heading']")].map((h) => h.textContent.trim()));
  expect(headings).toEqual([
    "Habits split their category",
    "A category with nothing to count",
    "Savings counts the whole month",
    "Beat a goal, earn a bonus",
    "Days off do not count",
    "Weeks and seasons",
  ]);
  await expect(page.getByRole("heading", { name: "Savings counts the whole month" })).toBeVisible();
});

test("a habit's earned / worth is explained, which is what the page was first written for", async ({ page }) => {
  await openFromSettings(page);
  expect(await pageText(page)).toMatch(/earned 10 of the 20 XP it is worth/);
});

for (const width of [320, 365, 411]) {
  test(`nothing runs off the side of a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await openFromSettings(page);
    const over = await page.evaluate(() => { const s = [...document.querySelectorAll(".sheet-layer .sheet")].pop(); return Math.max(0, s.scrollWidth - s.clientWidth); });
    expect(over).toBe(0);
  });
}
