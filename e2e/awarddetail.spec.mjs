// awarddetail.spec.mjs — tap a medal you have won and a popup says what it was.
//
// Asked for by Sahil: on the awards screen, an earned achievement opens a popup that explains what it was,
// and it has to look professional; then the same for the ones not won yet, which say what they take. The
// words are tested in test/awarddetail.test.mjs; this is the part only a browser can show: that every medal
// can be tapped and says the right thing for where it stands, that the popup closes every way a sheet
// closes, that it fits a phone with its button uncovered, and that it is a dialog a keyboard and a screen
// reader can use.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";
const PHONES = [[320, 568], [365, 627], [411, 707]];

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.setViewportSize({ width: 365, height: 627 });
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

const tab = (page, name) => page.locator("nav.nav .nav-btn", { hasText: name });
const popup = (page) => page.getByRole("dialog");

/** The demo's own case: Me, then the Awards row. */
async function openDemoCase(page) {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await tab(page, "Me").click();
  await page.locator(".v2-me-awards").click();
  await expect(page.locator(".sheet-layer .v2-awards")).toBeVisible();
}

/**
 * A made-up person with one steps habit met every day for [days] days up to the day before 2 Dec 2026,
 * and the case opened on it. 31 days holds Silver; 61 holds Gold; 0 has won nothing.
 */
async function openWorldCase(page, days, habitName = "Steps") {
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.evaluate(async ({ n, habitName }) => {
    const { replay, addDays } = await import("/js/habits.js");
    const S = await import("/js/schema.js");
    const { openAwardsSheet } = await import("/js/ui/awardsv2sheet.js");
    const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
    const today = "2026-12-02";
    const from = addDays(today, -Math.max(n, 1));
    let seq = 0;
    const E = (spec, ts) => ({ eventId: "w" + String(++seq).padStart(5, "0"), ts, seq, author: "me", ...spec });
    const evs = [
      E(S.ev.member("me", "Sam"), at(from, 6)),
      E(S.ev.habit("steps", { name: habitName, tz: "Africa/Johannesburg", scored: true, period: S.PERIOD.DAY, metric: S.METRIC.STEPS, direction: S.AT_LEAST, target: 10000 }), at(from, 6)),
    ];
    for (let d = from; d < today && n > 0; d = addDays(d, 1)) evs.push(E(S.ev.log("steps", "me", d, 12000, S.SOURCE.MANUAL), at(d)));
    openAwardsSheet(document.body, { state: replay(evs), me: "me", today, onDone() {} });
  }, { n: days, habitName });
  await expect(page.locator(".sheet-layer .v2-awards")).toBeVisible();
}

/** Wait for a box to stop moving: a sheet rises into place and its medal settles. */
async function stable(locator) {
  let last = "";
  for (let i = 0; i < 40; i += 1) {
    const now = JSON.stringify(await locator.boundingBox());
    if (now === last) return;
    last = now;
    await locator.page().waitForTimeout(150);
  }
}

/** The colour of one pixel of the screen, [r, g, b]. */
async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, png.toString("base64"));
}
const near = (a, b, tolerance = 10) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

// ---- which medals can be tapped ----

test("every medal in the case can be tapped, won or not", async ({ page }) => {
  await openDemoCase(page);
  const notButtons = await page.evaluate(() => [...document.querySelectorAll(
    ".sheet-layer .v2-awards-hero .medal-stage, .sheet-layer .v2-ladder-cell, .sheet-layer .v2-habit-medal")]
    .filter((el) => !(el.tagName === "BUTTON" || el.closest("button"))).map((el) => el.className));
  expect(notButtons, "the big medal, every cell of the ladder and every habit medal is a button").toEqual([]);
  // The demo has locked ones and empty places too, so this is checking something.
  expect(await page.locator(".sheet-layer .v2-ladder-cell.is-locked").count()).toBeGreaterThan(0);
  expect(await page.locator(".sheet-layer .v2-habit-medal.is-locked").count()).toBeGreaterThan(0);
  expect(await page.locator(".sheet-layer .v2-awards-hero .medal.is-socket").count(), "with no medal held the big one is an empty place").toBe(1);
});

test("the header says medals can be tapped, with something won or nothing", async ({ page }) => {
  await openDemoCase(page);
  await expect(page.locator(".sheet-layer .v2-head-sub")).toHaveText(/^\d+ won · tap any medal for details$/);
  await page.keyboard.press("Escape");
  await openWorldCase(page, 0);
  await expect(page.locator(".sheet-layer .v2-head-sub").last()).toHaveText("Nothing won yet · tap a medal to see how");
});

test("with nothing won every medal can still be tapped, and the big empty one opens the next", async ({ page }) => {
  await openWorldCase(page, 0);
  expect(await page.locator(".sheet-layer button.v2-ladder-cell").count()).toBe(4);
  await page.getByRole("button", { name: /^No medal held/ }).click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await stable(d.locator(".v2-award-detail"));
  await expect(d.locator(".v2-cele-title")).toHaveText("Bronze");
  await expect(d.locator(".v2-cele-head")).toHaveText("Win it with 7 days of every habit on goal.");
  await expect(d.locator(".v2-kv").nth(1)).toHaveText(/Right now\s*No run going/);
});

// ---- what the popup says ----

test("a streak medal you have won says what it was, when, and where your run stands", async ({ page }) => {
  // A made-up person with 31 days on goal, not the demo: the demo's dates follow the day it is opened,
  // and whether it holds a Silver at all swung with the date (it stopped on 8 Dec 2026 and CI went red).
  await openWorldCase(page, 31);
  await page.getByRole("button", { name: /^Silver medal, held/ }).first().click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveAccessibleName("Silver medal");
  await stable(d.locator(".v2-award-detail"));
  await expect(d.locator(".v2-cele-eyebrow")).toHaveText("Every habit on goal");
  await expect(d.locator(".v2-cele-title")).toHaveText("Silver");
  await expect(d.locator(".v2-cele-head")).toHaveText("Twenty days with every habit on goal.");
  await expect(d.locator(".v2-cele-more")).toHaveText("Three weeks where nothing slipped. That is not luck any more.");
  // Won on a day or by a count, so the shape of it is what is checked.
  await expect(d.locator(".v2-kv").nth(0).locator("span")).toHaveText("Won");
  await expect(d.locator(".v2-kv").nth(0).locator("b")).toHaveText(/^(\d{1,2} [A-Z][a-z]{2}|\d+ times)/);
  await expect(d.locator(".v2-kv").nth(1).locator("span")).toHaveText("Right now");
  await expect(d.locator(".v2-award-foot")).toHaveText("Streak medals are announced to the group.");
  // It is the medal itself, in its own metal, not a picture of one.
  await expect(d.locator(".medal.is-silver")).toHaveCount(1);
  await expect(d.locator(".v2-award-detail")).toHaveClass(/is-silver/);
});

test("a medal won before and being earned again can still be opened, and says so", async ({ page }) => {
  await openDemoCase(page);
  await page.getByRole("button", { name: /^Bronze medal/ }).click();
  const d = popup(page);
  await expect(d.locator(".v2-cele-title")).toHaveText("Bronze");
  await expect(d.locator(".v2-kv").nth(1)).toContainText(/No run going|Earning it again/);
});

test("one of a habit's own medals is called by how long it took, never by a metal", async ({ page }) => {
  await openDemoCase(page);
  await page.getByRole("button", { name: "Steps, 60 days medal" }).click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await stable(d.locator(".v2-award-detail"));
  await expect(d).toHaveAccessibleName("Steps, 60 days medal");
  await expect(d.locator(".v2-cele-eyebrow")).toHaveText("Steps · medal 3 of 4");
  await expect(d.locator(".v2-cele-title")).toHaveText("Two months");
  await expect(d.locator(".v2-cele-head")).toHaveText("60 days in a row on goal for Steps.");
  await expect(d.locator(".v2-cele-more")).toHaveText("Rest days and travel don’t break a run.");
  await expect(d.locator(".v2-kv").nth(1)).toContainText(/Current run\s*\d+ days/);
  await expect(d.locator(".v2-award-foot")).toHaveText("A habit’s own medals are never announced.");
  expect(await d.innerText()).not.toMatch(/bronze|silver|gold|diamond/i);
  // The picture is the habit's, in the metal its level earns.
  await expect(d.locator(".medal.is-gold")).toHaveCount(1);
});

test("the medal you hold now opens too, and says it is held", async ({ page }) => {
  await openWorldCase(page, 31);
  await page.getByRole("button", { name: /^Silver medal, held/ }).first().click();
  const d = popup(page);
  await expect(d.locator(".v2-cele-title")).toHaveText("Silver");
  await expect(d.locator(".v2-kv").nth(0)).toHaveText(/Won\s*20 Nov/);
  await expect(d.locator(".v2-kv").nth(1)).toHaveText(/Right now\s*Held · day 31/);
});

// ---- a medal you have not won ----

test("a medal you have not won says what it takes and how far your run has come", async ({ page }) => {
  await openWorldCase(page, 31);                      // Silver held, Gold is the next one
  await page.getByRole("button", { name: /^Gold medal, not won yet/ }).click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveAccessibleName("Gold medal, not won yet");
  await stable(d.locator(".v2-award-detail"));
  await expect(d.locator(".v2-cele-eyebrow")).toHaveText("Every habit on goal");
  await expect(d.locator(".v2-cele-title")).toHaveText("Gold");
  await expect(d.locator(".v2-cele-head")).toHaveText("Win it with 50 days of every habit on goal.");
  await expect(d.locator(".v2-cele-more")).toHaveText("Every category, every day, in a row.");
  await expect(d.locator(".v2-kv").nth(0)).toHaveText(/Won\s*Not yet/);
  await expect(d.locator(".v2-kv").nth(1)).toHaveText(/Right now\s*31 of 50 · 19 to go/);
  await expect(d.locator(".v2-award-foot")).toHaveText("Streak medals are announced to the group.");
  // It is the empty place, not the medal, and the frame is calm: there is nothing to celebrate yet.
  await expect(d.locator(".medal.is-socket")).toHaveCount(1);
  await expect(d.locator(".medal.is-gold")).toHaveCount(0);
  await expect(d.locator(".v2-award-detail")).toHaveClass(/is-unwon/);
  // The one the run is walking towards carries the ring for how far it has got.
  expect(await d.locator(".medal path[stroke-width='3.4']").count()).toBeGreaterThan(0);
});

test("one further on says the same, without a ring yet", async ({ page }) => {
  await openWorldCase(page, 31);
  await page.getByRole("button", { name: /^Diamond medal, not won yet/ }).click();
  const d = popup(page);
  await expect(d.locator(".v2-cele-title")).toHaveText("Diamond");
  await expect(d.locator(".v2-kv").nth(1)).toHaveText(/Right now\s*31 of 100 · 69 to go/);
  expect(await d.locator(".medal path[stroke-width='3.4']").count()).toBe(0);
});

test("one of a habit's medals not won yet is called by how long it will take, never by a metal", async ({ page }) => {
  await openDemoCase(page);
  await page.getByRole("button", { name: /^Steps, 120 days medal, not won yet/ }).click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await stable(d.locator(".v2-award-detail"));
  await expect(d).toHaveAccessibleName("Steps, 120 days medal, not won yet");
  await expect(d.locator(".v2-cele-eyebrow")).toHaveText("Steps · medal 4 of 4");
  await expect(d.locator(".v2-cele-title")).toHaveText("Four months");
  await expect(d.locator(".v2-cele-head")).toHaveText("Win it with 120 days in a row on goal for Steps.");
  await expect(d.locator(".v2-kv").nth(0)).toHaveText(/Won\s*Not yet/);
  await expect(d.locator(".v2-kv").nth(1)).toHaveText(/Current run\s*\d+ of 120 · \d+ to go/);
  await expect(d.locator(".v2-award-foot")).toHaveText("A habit’s own medals are never announced.");
  expect(await d.innerText()).not.toMatch(/bronze|silver|gold|diamond/i);
  await expect(d.locator(".medal.is-socket")).toHaveCount(1);
});

test("every medal in the demo opens a popup with real words in it, won or not", async ({ page }) => {
  await openDemoCase(page);
  const buttons = page.locator(".sheet-layer button.v2-award-tap, .sheet-layer button.v2-ladder-cell, .sheet-layer button.v2-habit-medal");
  const n = await buttons.count();
  expect(n, "the big medal, four on the ladder, four for each of six habits").toBeGreaterThan(25);
  for (let i = 0; i < n; i += 1) {
    const button = buttons.nth(i);
    const name = await button.getAttribute("aria-label");
    await button.scrollIntoViewIfNeeded();
    await button.click();
    const d = popup(page);
    await expect(d, name).toBeVisible();
    const text = await d.innerText();
    expect(text, name).not.toMatch(/undefined|NaN|null|\[object/);
    await expect(d.locator(".v2-cele-title"), name).not.toHaveText("");
    await expect(d.locator(".v2-kv"), name).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(d, name).toHaveCount(0);
  }
});

test("a habit named with markup, and at length, is shown as text and still fits the smallest phone", async ({ page }) => {
  const name = `<b>Steps</b> & "co" <img src=x onerror=alert(1)> and a very long name that keeps going and going`;
  await page.setViewportSize({ width: 320, height: 568 });
  await openWorldCase(page, 40, name);
  await page.getByRole("button", { name: /14 days medal/ }).click();
  const d = popup(page);
  await expect(d).toBeVisible();
  await stable(d.locator(".v2-award-detail"));
  expect(await d.innerText()).toContain("<b>Steps</b> & \"co\" <img src=x onerror=alert(1)>");
  // The habit's name appears in the first line and the sentence under the title: neither may hold an element.
  expect(await d.locator("img, .v2-cele-eyebrow *, .v2-cele-head *").count(), "none of it became an element").toBe(0);
  await d.evaluate((p) => { p.scrollTop = p.scrollHeight; });
  await page.waitForTimeout(300);
  expect(await d.evaluate((p) => Math.max(0, p.scrollWidth - p.clientWidth)), "nothing sideways").toBe(0);
  const done = await d.getByRole("button", { name: "Done" }).boundingBox();
  expect(done.y + done.height, "the button is on the page").toBeLessThanOrEqual(569);
});

// ---- closing it ----

for (const [how, close] of [
  ["its Done button", (page) => popup(page).getByRole("button", { name: "Done" }).click()],
  ["its close button", (page) => popup(page).getByRole("button", { name: "Close" }).click()],
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["a tap beside it", (page) => page.mouse.click(180, 30)],
]) {
  test(`it closes with ${how}, and the case is still there under it`, async ({ page }) => {
    await openDemoCase(page);
    await page.getByRole("button", { name: /^Silver medal/ }).click();
    await expect(popup(page)).toBeVisible();
    await stable(popup(page).locator(".v2-award-detail"));
    await close(page);
    await expect(popup(page)).toHaveCount(0);
    await expect(page.locator(".sheet-layer .v2-awards")).toBeVisible();
  });
}

test("however fast it is tapped it opens once", async ({ page }) => {
  await openDemoCase(page);
  const medal = page.getByRole("button", { name: /^Silver medal/ });
  await medal.dblclick();
  await medal.click({ force: true, timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(500);
  await expect(popup(page)).toHaveCount(1);
});

test("it works from the keyboard: Enter opens it, focus goes in, Escape closes it and focus comes back", async ({ page }) => {
  await openDemoCase(page);
  const medal = page.getByRole("button", { name: /^Silver medal/ });
  await medal.focus();
  await page.keyboard.press("Enter");
  const d = popup(page);
  await expect(d).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement && !!document.activeElement.closest("[role='dialog']"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(medal).toBeFocused();
});

// ---- on a phone ----

for (const [width, height] of PHONES) {
  for (const [what, pick] of [["a medal won", /^Gold medal, held/], ["a medal not won yet", /^Diamond medal, not won yet/]]) {
    test(`on a ${width}x${height} page ${what} fits, with its button whole and nothing sideways`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openWorldCase(page, 61);
      await page.evaluate((h) => {
        window.HabitBridge.onBridgeReady(JSON.stringify({ embedded: true, meTab: true, settingsPages: true }));
        window.onShellViewport(h);
      }, height);
      await page.getByRole("button", { name: pick }).first().click();
      const d = popup(page);
      await expect(d).toBeVisible();
      const button = d.getByRole("button", { name: "Done" });
      await stable(button);
      await page.evaluate(() => { const p = document.querySelector("[role='dialog']"); p.scrollTop = p.scrollHeight; });
      await page.waitForTimeout(300);
      await stable(button);

      const over = await d.evaluate((p) => Math.max(0, p.scrollWidth - p.clientWidth));
      expect(over, "nothing runs off the side").toBe(0);

      const own = await button.evaluate((b) => getComputedStyle(b).backgroundColor.match(/\d+/g).slice(0, 3).map(Number));
      const box = await button.boundingBox();
      expect(box.y + box.height, "the button is above the foot of the page").toBeLessThanOrEqual(height + 1);
      const x = box.x + box.width * 0.18;
      const top = await pixel(page, x, box.y + box.height * 0.14);
      const bottom = await pixel(page, x, box.y + box.height * 0.86);
      expect(near(top, own), `top of the button is ${top}, its colour is ${own}`).toBe(true);
      expect(near(bottom, own), `bottom of the button is ${bottom}, its colour is ${own}`).toBe(true);
    });
  }
}
