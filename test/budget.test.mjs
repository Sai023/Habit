// budget.test.mjs — Pause's one daily budget is the Locked apps goal.

import assert from "node:assert/strict";
import { replay, addDays, targetFor } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_MOST, AT_LEAST, PERIOD, VISIBILITY } from "../js/schema.js";
import { budgetHabit, pauseBudget, budgetGoal } from "../js/budget.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "b" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
const TODAY = "2026-11-27";

function world(extra = []) {
  seq = 0;
  return replay([
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.habit("locked", { name: "Locked apps", tz: TZ, dayStartHour: 4, scored: true, period: PERIOD.DAY, metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 120, source: SOURCE.PAUSE }), at("2026-11-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-11-01", 6)),
    ...extra.map(([spec, day, h]) => E(spec, at(day, h))),
  ]);
}

test("the budget is the Locked apps target in force today, with the habit's own day", () => {
  const s = world();
  assert.deepEqual(pauseBudget(s, "me", TODAY), {
    habitId: "locked", name: "Locked apps", target: 120, next: null, from: null, tz: TZ, dayStartHour: 4,
  });
});

test("a looser budget saved today is reported as next, from tomorrow", () => {
  const s = world([
    [ev.goal("me", "locked", { target: 120 }), "2026-11-10", 10],
    [ev.goal("me", "locked", { target: 150 }), TODAY, 10],
  ]);
  const b = pauseBudget(s, "me", TODAY);
  assert.equal(b.target, 120);
  assert.equal(b.next, 150);
  assert.equal(b.from, addDays(TODAY, 1));
  // Tomorrow it is simply the target.
  const t = pauseBudget(s, "me", addDays(TODAY, 1));
  assert.equal(t.target, 150);
  assert.equal(t.next, null);
});

test("your own goal is the budget, not the group's number", () => {
  const s = world([[ev.goal("me", "locked", { target: 90 }), "2026-11-10", 10]]);
  assert.equal(pauseBudget(s, "me", TODAY).target, 90);
});

test("no tracked daily screen-time habit: no budget, and the phone keeps its own", () => {
  const off = world([[ev.goal("me", "locked", { active: false }), "2026-11-10", 10]]);
  assert.equal(budgetHabit(off, "me", TODAY), null);
  assert.equal(pauseBudget(off, "me", TODAY), null);
  seq = 0;
  const none = replay([E(ev.member("me", "Sam"), at("2026-11-01", 6))]);
  assert.equal(pauseBudget(none, "me", TODAY), null);
});

test("saving a budget writes your goal and keeps your reminder and sharing choices", () => {
  const s = world([[ev.goal("me", "locked", { target: 100, remindAt: 1200, remindDays: [1, 2, 3], visibility: VISIBILITY.PROGRESS }), "2026-11-10", 10]]);
  assert.deepEqual(budgetGoal(s, "me", TODAY, 75), {
    habitId: "locked", target: 75, active: true, remindAt: 1200, remindDays: [1, 2, 3], visibility: VISIBILITY.PROGRESS,
  });
});

test("a nonsense budget is refused rather than written", () => {
  const s = world();
  assert.equal(budgetGoal(s, "me", TODAY, 0), null);
  assert.equal(budgetGoal(s, "me", TODAY, 2), null);
  assert.equal(budgetGoal(s, "me", TODAY, 2000), null);
  assert.equal(budgetGoal(s, "me", TODAY, "ninety"), null);
  assert.equal(budgetGoal(s, "me", TODAY, 89.6).target, 90);
});

test("what is saved is what is scored from tomorrow", () => {
  const first = [ev.goal("me", "locked", { target: 120 }), "2026-11-10", 10];
  const entry = budgetGoal(world([first]), "me", TODAY, 60);
  const s = world([first, [ev.goal("me", entry.habitId, entry), TODAY, 11]]);
  assert.equal(targetFor(s, s.habits.get("locked"), "me", TODAY), 120);
  assert.equal(targetFor(s, s.habits.get("locked"), "me", addDays(TODAY, 1)), 60);
  assert.equal(pauseBudget(s, "me", TODAY).next, 60);
});

test("a first-ever goal counts the same day, so the budget moves at once (the engine's rule)", () => {
  const s = world([[ev.goal("me", "locked", { target: 150 }), TODAY, 10]]);
  const b = pauseBudget(s, "me", TODAY);
  assert.equal(b.target, 150);
  assert.equal(b.next, null);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ budget (Pause's budget is the Locked apps goal): " + passed + " tests passed");
