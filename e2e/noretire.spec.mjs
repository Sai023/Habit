// noretire.spec.mjs — no screen retires a group's habit.
//
// What a group tracks is the group's to settle, not something each phone changes from a screen.
// Settings stopped adding and listing retired habits, and the editor, which every other route to a
// shared habit ends in ("Edit the shared habit" on a habit's page and in its goals panel, and the
// current screens' menu), was the one place left with a Retire (new screens) or Delete (current
// screens) button. The engine still understands the event, for any phone that sends it; no screen does.
//
// Drives the real modules in the page with a group made up on the spot, because the demo refuses to
// open the editor (it is example data).

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";

test.use({ viewport: { width: 390, height: 844 } });

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

/** Opens one of the group's editing screens, over the page, with a one-habit group made up for it. */
async function open(page, which, v2) {
  await page.evaluate(async ({ which, v2 }) => {
    const { replay } = await import("/js/habits.js");
    const S = await import("/js/schema.js");
    let seq = 0;
    const t0 = Date.UTC(2026, 9, 1, 4);
    const E = (spec) => ({ eventId: "n" + String(++seq).padStart(5, "0"), ts: t0, seq, author: "me", ...spec });
    const state = replay([
      E(S.ev.member("me", "Sam")),
      E(S.ev.habit("steps", {
        name: "Steps", tz: "Africa/Johannesburg", scored: true, period: S.PERIOD.DAY, target: 10000,
        direction: S.AT_LEAST, metric: S.METRIC.STEPS,
      })),
    ]);
    const base = { state, me: "me", today: "2026-12-01", onDone() {}, v2 };
    if (which === "editor") {
      const { openEditorSheet } = await import("/js/ui/editor.js");
      openEditorSheet(document.body, { ...base, habitId: "steps" });
    } else {
      const { openGoalsSheet } = await import("/js/ui/goals.js");
      openGoalsSheet(document.body, { ...base, focus: "steps", onEditHabit() {} });
    }
  }, { which, v2 });
  await expect(page.locator(".sheet-layer").last()).toBeVisible();
}

for (const v2 of [true, false]) {
  const screens = v2 ? "the new screens" : "the current screens";

  test(`the shared habit's editor has no way to retire or delete it, on ${screens}`, async ({ page }) => {
    await open(page, "editor", v2);
    const editor = page.locator(".sheet-layer").last();
    // It is the editor: its save button is there.
    await expect(editor.getByRole("button", { name: /^save/i })).toBeVisible();
    // And nothing in it retires, deletes or removes.
    await expect(editor.getByRole("button", { name: /retire|delete|remove/i })).toHaveCount(0);
    await expect(editor).not.toContainText(/retire this|delete this|bring it back|anyone can bring/i);
  });

  test(`the goals panel's link to the shared habit does not say that delete lives in there, on ${screens}`, async ({ page }) => {
    await open(page, "goals", v2);
    const panel = page.locator(".sheet-layer").last();
    await expect(panel.getByRole("button", { name: /Edit the shared habit/ })).toBeVisible();
    await expect(panel).not.toContainText(/delet|retir/i);
  });
}
