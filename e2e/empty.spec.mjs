// empty.spec.mjs — the screens that have nothing to draw a dial for.
//
// A group with no habits, a person who has picked none of the group's, and a stale ?tab=me with nobody
// to measure. These are the only screens the new design has no version of: the plain header, a
// sentence and a button. They are not reachable in the demo (its group has habits and members), so
// this draws them from a group made up on the spot, with the real frame (js/ui/dashboard.js).

import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.goto("/?demo=1");
  await expect(page.locator(".v2-dial")).toBeVisible();
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

/**
 * Draw the frame into a scratch element with a made-up group, and say which handlers were pressed.
 * [group]: "none" (nobody, nothing), "bare" (a member, no habits), "unpicked" (a habit this person has
 * opted out of), "picked" (a habit, tracked, but the person is not a member).
 */
async function draw(page, group, tab) {
  await page.evaluate(async ({ group, tab }) => {
    const { renderApp } = await import("/js/ui/dashboard.js");
    const { replay } = await import("/js/habits.js");
    const S = await import("/js/schema.js");
    let seq = 0;
    const t0 = Date.UTC(2026, 9, 1, 4);
    const E = (spec) => ({ eventId: "e" + String(++seq).padStart(5, "0"), ts: t0, seq, author: "me", ...spec });
    const habit = E(S.ev.habit("steps", {
      name: "Steps", tz: "Africa/Johannesburg", scored: true, period: S.PERIOD.DAY, target: 10000,
      direction: S.AT_LEAST, metric: S.METRIC.STEPS,
    }));
    const events = {
      none: [],
      bare: [E(S.ev.member("me", "Sam"))],
      unpicked: [E(S.ev.member("me", "Sam")), habit, E(S.ev.goal("me", "steps", { active: false }))],
      picked: [E(S.ev.member("somebody", "Jo")), habit],
    }[group];
    const pressed = [];
    window.__pressed = pressed;
    document.getElementById("scratch")?.remove();
    const root = document.createElement("div");
    root.id = "scratch";
    document.body.append(root);
    renderApp(root, {
      state: replay(events), me: "me", today: "2026-12-01", now: Date.now(), tab,
      sync: { state: "LOCAL_ONLY", queued: 0 }, embedded: false,
      onStart: () => pressed.push("start"), onEditGoals: () => pressed.push("goals"),
      onTab: () => {}, onOpenHabits: () => {}, onLevel: () => {}, onSchedule: () => {},
    });
  }, { group, tab });
  return page.locator("#scratch");
}

test("a group with nothing in it says so, and offers to start one", async ({ page }) => {
  const frame = await draw(page, "none", "today");
  await expect(frame.getByRole("heading", { name: "No habits yet" })).toBeVisible();
  await expect(frame).toContainText("Start a group and share the code");
  await frame.getByRole("button", { name: "Get started" }).click();
  expect(await page.evaluate(() => window.__pressed)).toEqual(["start"]);
  // The plain header, not the dial's own.
  await expect(frame.locator("header.hdr")).toBeVisible();
  await expect(frame.locator(".v2-dial")).toHaveCount(0);
});

test("the Board of nobody, and a stale Me, say the same", async ({ page }) => {
  for (const tab of ["board", "me"]) {
    const frame = await draw(page, "none", tab);
    await expect(frame.getByRole("heading", { name: "No habits yet" })).toBeVisible();
    await expect(frame.locator(".v2-board, .v2-me")).toHaveCount(0);
  }
});

test("a group with people and no habits asks for the first habit", async ({ page }) => {
  const frame = await draw(page, "bare", "today");
  await expect(frame.getByRole("heading", { name: "No habits yet" })).toBeVisible();
  await expect(frame).toContainText("Add the first habit");
});

test("somebody who has picked none of the group's habits is asked to pick", async ({ page }) => {
  const frame = await draw(page, "unpicked", "today");
  await expect(frame.getByRole("heading", { name: "Nothing picked yet" })).toBeVisible();
  await expect(frame).toContainText("The group is tracking 1 habit.");
  await frame.getByRole("button", { name: "Pick my habits" }).click();
  expect(await page.evaluate(() => window.__pressed)).toEqual(["goals"]);
});

test("a stale ?tab=me for somebody who is not in the group falls back to Today, not a blank page", async ({ page }) => {
  const frame = await draw(page, "picked", "me");
  await expect(frame.locator(".v2-dial")).toBeVisible();
  await expect(frame.locator(".v2-me")).toHaveCount(0);
});
