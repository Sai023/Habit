// habitlayer.test.mjs — the v2 habit layer's words: the header line, the pills and Locked apps.

import assert from "node:assert/strict";
import { replay, MISS, HIT, NO_DATA } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, PERIOD } from "../js/schema.js";
import { habitHistory } from "../js/history.js";
import { value, updatedLabel } from "../js/ui/format.js";
import { habitSub, sourcePhrase, lastEntryAt, habitPills, lockedApps, coachLine } from "../js/habitlayer.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "e" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
const TODAY = "2026-09-16";

function world() {
  seq = 0;
  const h = (id, o) => E(ev.habit(id, { name: id, tz: TZ, scored: true, period: PERIOD.DAY, ...o }), at("2026-09-01", 6));
  return replay([
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    h("puffs", { name: "Vape puffs", metric: METRIC.PUFFS, direction: AT_MOST, target: 8 }),
    h("steps", { name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }),
    E(ev.log("puffs", "me", "2026-09-13", 3, SOURCE.MANUAL), at("2026-09-13", 21)),
    E(ev.log("puffs", "me", "2026-09-15", 2, SOURCE.MANUAL), at("2026-09-15", 21)),
    E(ev.log("steps", "me", "2026-09-15", 11000, SOURCE.HEALTH_CONNECT), at("2026-09-15", 23)),
  ]);
}

test("the header line says the goal, who records it, and a change that is coming", () => {
  assert.equal(habitSub({ direction: AT_MOST, period: PERIOD.DAY, metric: METRIC.PUFFS, target: 8, source: SOURCE.MANUAL }),
    "Stay under 8 a day · you log it");
  assert.equal(habitSub({ direction: AT_MOST, metric: METRIC.PUFFS, target: 8, source: SOURCE.MANUAL, pending: { target: 7, from: "2026-11-30" } }),
    "Stay under 8 a day · you log it · drops to 7 from Mon 30 Nov");
  assert.equal(habitSub({ direction: AT_LEAST, period: PERIOD.WEEK, metric: METRIC.SESSIONS, target: 3, source: SOURCE.HEALTH_CONNECT, pending: { target: 4, from: "2026-12-07" } }),
    "Reach 3 a week · from Health Connect · rises to 4 from Mon 7 Dec");
  assert.ok(habitSub({ direction: AT_MOST, metric: METRIC.SCREEN_MINUTES, target: 90, source: SOURCE.PAUSE }).startsWith("Stay under 1h 30m a day · Pause counts it"));
  assert.equal(habitSub({ direction: AT_MOST, metric: METRIC.PUFFS, target: 8, source: SOURCE.MANUAL, pending: { target: 8, from: "2026-11-30" } }),
    "Stay under 8 a day · you log it", "a 'change' to the same number is no change");
  assert.equal(sourcePhrase(undefined), "you log it");
});

test("the last entry is the newest write from any source, and none is null", () => {
  const s = world();
  assert.equal(lastEntryAt(s, s.habits.get("puffs"), "me"), at("2026-09-15", 21));
  assert.equal(lastEntryAt(s, s.habits.get("steps"), "me"), at("2026-09-15", 23));
  assert.equal(lastEntryAt(s, s.habits.get("steps"), "nobody"), null);
});

test("an empty hand-kept day is said to be a miss, because that is how it was scored", () => {
  const s = world();
  const entries = habitHistory(s, s.habits.get("puffs"), "me", TODAY, 4); // 13th..16th
  assert.deepEqual(entries.map((e) => !e.open && e.status === MISS && e.value == null), [false, true, false, false], "the 14th had nothing");
  assert.equal(entries[3].open, true, "today is still running, so its empty entry is not counted");
  const pills = habitPills({ entries, summary: {}, automatic: false, label: "day", lastAt: at("2026-09-15", 21), now: at(TODAY, 9) });
  assert.equal(pills[0], "1 day had no entry, counted as a miss");
  assert.equal(pills[1], "Last logged " + updatedLabel(at("2026-09-15", 21), at(TODAY, 9)));
});

test("a sensor's silence is set aside, and its pill says 'reading', not 'logged'", () => {
  const entries = [{ open: false, status: NO_DATA, value: null }, { open: false, status: HIT, value: 12000 }];
  const pills = habitPills({ entries, summary: { quiet: 1, resting: 2 }, automatic: true, label: "day", lastAt: 1, now: 2 });
  assert.deepEqual(pills.slice(0, 2), ["1 sensor gap, not counted against you", "2 rest days"]);
  assert.ok(pills[2].startsWith("Last reading "));
  assert.deepEqual(habitPills({ entries: [{ open: true, status: MISS, value: null }] }), [], "an open day is not a miss yet");
});

test("the coaching line never says 'better' beside two numbers that print the same", () => {
  const move = { flat: false, better: true, periods: 14, before: 2.4, now: 1.6 };
  assert.equal(coachLine(move, { metric: METRIC.PUFFS, label: "day" }),
    "Better than the 14 days before: " + (2.4).toLocaleString() + " then, " + (1.6).toLocaleString() + " now.");
  assert.equal(coachLine({ ...move, before: 6, now: 4 }, { metric: METRIC.PUFFS }), "Better than the 14 days before: 6 then, 4 now.");
  assert.equal(coachLine({ ...move, before: 2.04, now: 2.01 }, { metric: METRIC.PUFFS }), "About the same as the 14 days before.");
  assert.equal(coachLine({ ...move, before: 44.2, now: 43.9 }, { metric: METRIC.SCREEN_MINUTES }), "About the same as the 14 days before.", "a tenth of a minute is not a change");
  assert.equal(coachLine({ ...move, flat: true, periods: 1 }, { metric: METRIC.STEPS, label: "week" }), "About the same as the 1 week before.");
  assert.equal(coachLine(null, {}), null);
});

test("Locked apps: the budget is the habit's own number, the apps carry their own total", () => {
  const phone = { source: "usage", minutes: 52, apps: [{ name: "Instagram", minutes: 43 }, { name: "TikTok", minutes: 9 }], breathingScreens: 5, opens: 4, walkedAway: 1 };
  const la = lockedApps({ value: 44, target: 90, phone, metric: METRIC.SCREEN_MINUTES });
  assert.deepEqual([la.budget.figure, la.budget.of, la.budget.left, la.budget.state], ["44m", "of 1h 30m today", "46m left", "Under so far"]);
  assert.equal(la.budget.fill, 44 / 90);
  assert.deepEqual(la.apps.map((a) => [a.name, a.text, a.fill]), [["Instagram", "43m", 1], ["TikTok", "9m", 9 / 43]]);
  assert.equal(la.appsTotal, "52m");
  assert.ok(la.appsNote.startsWith("Exact, from Android"));
  assert.deepEqual(la.walked, { figure: "1", of: "of 5 pauses today" });
});

test("Locked apps over budget says so in words; no phone data means no apps, not zero apps", () => {
  const la = lockedApps({ value: 100, target: 90, phone: null, metric: METRIC.SCREEN_MINUTES });
  assert.deepEqual([la.budget.left, la.budget.state, la.budget.fill, la.budget.over], ["10m over", "Over the budget", 1, true]);
  assert.deepEqual(la.apps, []);
  assert.equal(la.appsNote, null);
  assert.equal(la.walked, null);
  assert.equal(lockedApps({ value: null, target: 90, phone: null, metric: METRIC.SCREEN_MINUTES }).budget, null, "nothing recorded yet");
  assert.equal(lockedApps({ value: null, target: 90, phone: { source: "pause", minutes: 20, apps: [], breathingScreens: 0, walkedAway: 0 }, metric: METRIC.SCREEN_MINUTES }).budget.figure, value(METRIC.SCREEN_MINUTES, 20), "the phone stands in until the group log has a number");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ habitlayer (v2 habit layer words): " + passed + " tests passed");
