// habitcolour.test.mjs — one hue per habit, the same on every phone and every screen.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, PERIOD } from "../js/schema.js";
import { habitHues, hueClass, HABIT_HUES } from "../js/habitcolour.js";
import { dayView } from "../js/dayview.js";
import { runsGoing } from "../js/me.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const at = (d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, 10); };
function group(list, extra = []) {
  let seq = 0;
  const E = (spec, ts) => ({ eventId: "e" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
  return replay([
    E(ev.member("me", "Sam"), at("2026-09-01")),
    ...list.map(([id, metric, day = "2026-09-01"]) => E(ev.habit(id, { name: id, metric, direction: AT_LEAST, target: 1, period: PERIOD.DAY, scored: true }), at(day))),
    ...extra.map((spec) => E(spec, at("2026-09-10"))),
  ]);
}
const THEIRS = [["steps", METRIC.STEPS], ["gym", METRIC.SESSIONS], ["apps", METRIC.SCREEN_MINUTES], ["vape", METRIC.PUFFS], ["sleep", METRIC.SLEEP], ["save", METRIC.AMOUNT]];
const huesOf = (state) => Object.fromEntries(habitHues(state));

test("six habits of six kinds get six different hues, each by what it measures", () => {
  assert.deepEqual(huesOf(group(THEIRS)), { steps: 1, gym: 2, apps: 3, vape: 4, sleep: 5, save: 6 });
});

test("the same group gives the same hues whatever order the habits arrive in", () => {
  assert.deepEqual(huesOf(group([...THEIRS].reverse())), huesOf(group(THEIRS)));
});

test("a second habit of a kind takes a spare hue and the older one keeps its own", () => {
  const hues = huesOf(group([...THEIRS, ["meditate", METRIC.SESSIONS, "2026-09-05"]]));
  assert.equal(hues.gym, 2);
  assert.equal(hues.meditate, 7);
  assert.equal(new Set(Object.values(hues)).size, 7, "all different");
});

test("a new habit never repaints an older one", () => {
  const all = [...THEIRS, ["meditate", METRIC.SESSIONS, "2026-09-05"], ["burn", METRIC.ACTIVE_CALORIES, "2026-09-06"], ["opens", METRIC.APP_OPENS, "2026-09-07"]];
  for (let n = 1; n < all.length; n++) {
    const before = huesOf(group(all.slice(0, n)));
    const after = huesOf(group(all.slice(0, n + 1)));
    for (const [id, hue] of Object.entries(before)) assert.equal(after[id], hue, id + " after " + all[n][0]);
  }
});

test("more habits than hues: everyone still gets one", () => {
  const many = Array.from({ length: HABIT_HUES + 3 }, (_, i) => ["s" + i, METRIC.STEPS]);
  const hues = Object.values(huesOf(group(many)));
  assert.ok(hues.every((h) => h >= 1 && h <= HABIT_HUES), hues.join(","));
  assert.equal(new Set(hues.slice(0, HABIT_HUES)).size, HABIT_HUES);
});

test("a mark wears its habit's class, and Today and Runs going agree on it", () => {
  assert.equal(hueClass(4), "hue-4");
  assert.equal(hueClass(undefined), "hue-none");
  const state = group(THEIRS, [ev.log("vape", "me", "2026-09-10", 0, SOURCE.MANUAL), ev.log("steps", "me", "2026-09-10", 5, SOURCE.MANUAL)]);
  const view = dayView(state, "me", "2026-09-10");
  const hues = habitHues(state);
  for (const r of view.rows) assert.equal(r.hue, hues.get(r.habitId), r.habitId);
  for (const s of view.segments) assert.equal(s.hue, hues.get(s.key), s.key);
  const runs = runsGoing(state, "me", "2026-09-10");
  assert.ok(runs.length >= 1, "a run to check");
  for (const r of runs) assert.equal(r.hue, hues.get(r.habitId), r.habitId);
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ habit colours: " + passed + " tests passed");
