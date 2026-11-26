// dayview.test.mjs — the v2 Today and its score sheet, as data.
//
// The rule that matters: an unlogged daily habit you log by hand is WAITING, not earned. The engine
// prices it as a clean day (right for scoring) and the old screen showed that as earned, so people
// saw 81 at night and woke up to 66. Here it is waiting until logged, the dial leaves its arc empty,
// and the sentences add up to the same banked total the dial shows.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import { todayModel } from "../js/today.js";
import { dayView, awaitingLog, rowStatus, nextAction } from "../js/dayview.js";
import { explainDay, rowSentence } from "../js/explain.js";
import { value } from "../js/ui/format.js";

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

const TODAY = "2026-09-16"; // a Wednesday
function world({ puffs = null } = {}) {
  seq = 0;
  const h = (id, o) => E(ev.habit(id, { name: id, tz: TZ, scored: true, period: PERIOD.DAY, ...o }), at("2026-09-01", 6));
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    h("steps", { metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }),
    h("screen", { metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 60 }),
    h("puffs", { metric: METRIC.PUFFS, direction: AT_MOST, target: 80 }),
    h("gym", { metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3, period: PERIOD.WEEK, aggregate: AGGREGATE.SUM }),
    h("save", { metric: METRIC.AMOUNT, direction: AT_LEAST, target: 15000, period: PERIOD.MONTH }),
    E(ev.log("steps", "me", TODAY, 12000, SOURCE.HEALTH_CONNECT), at(TODAY)),
    E(ev.log("screen", "me", TODAY, 40, SOURCE.PAUSE), at(TODAY)),
    E(ev.log("gym", "me", "2026-09-14", 1, SOURCE.HEALTH_CONNECT, "s1"), at("2026-09-14")),
    E(ev.log("save", "me", TODAY, 5000, SOURCE.MANUAL), at(TODAY)),
    ...(puffs == null ? [] : [E(ev.log("puffs", "me", TODAY, puffs, SOURCE.MANUAL), at(TODAY))]),
  ];
  return replay(evs);
}
const row = (v, id) => v.rows.find((r) => r.habitId === id);

test("an unlogged hand-kept daily habit is waiting, not earned", () => {
  const v = dayView(world(), "me", TODAY);
  const p = row(v, "puffs");
  assert.equal(p.awaiting, true);
  assert.equal(p.status, "to-log");
  assert.equal(p.earnedNow, 0);
  assert.equal(v.banked, todayModel(world(), "me", TODAY).hero.dayXp, "banked is the engine's own figure");
  assert.ok(v.banked < v.potential, "logging it would add to the day");
  assert.equal(v.potential, todayModel(world({ puffs: 0 }), "me", TODAY).hero.dayXp, "potential is exactly what a clean log makes the day");
  assert.deepEqual(v.waitingOn.map((w) => w.habitId), ["puffs"]);
});

test("logging it closes the gap: nothing waits, banked equals potential", () => {
  const v = dayView(world({ puffs: 0 }), "me", TODAY);
  assert.equal(row(v, "puffs").awaiting, false);
  assert.equal(row(v, "puffs").status, "done", "a logged zero is the clean day");
  assert.equal(v.banked, v.potential);
  assert.equal(v.waitingOn.length, 0);
});

test("a sensor-fed habit is never waiting on you, even with no reading", () => {
  assert.equal(awaitingLog({ period: PERIOD.DAY, value: null, rawStatus: "NO_DATA" }, SOURCE.HEALTH_CONNECT), false);
  assert.equal(awaitingLog({ period: PERIOD.WEEK, value: null }, SOURCE.MANUAL), false, "weekly habits are judged over the week");
  assert.equal(awaitingLog({ period: PERIOD.DAY, value: null, rawStatus: "EXEMPT" }, SOURCE.MANUAL), false, "a rest day is not waiting");
});

test("row states follow the active-day guard", () => {
  assert.equal(rowStatus({ layout: "accumulation", state: "in-progress" }, false), "on-track", "climbing is never a miss");
  assert.equal(rowStatus({ layout: "accumulation", state: "met" }, false), "done");
  assert.equal(rowStatus({ layout: "ceiling", state: "over" }, false), "over");
  assert.equal(rowStatus({ layout: "event", state: "logged", tone: "warn" }, false), "on-track");
  assert.equal(rowStatus({ layout: "event", state: "logged", tone: "bad" }, false), "over");
  assert.equal(rowStatus({ layout: "week", weekMet: false, done: 1, paceBy: 2 }, false), "behind");
  assert.equal(rowStatus({ layout: "week", weekMet: true }, false), "done");
  assert.equal(rowStatus({ state: "exempt" }, false), "rest");
});

test("the dial has one segment per habit that counts, grouped by category, summing to the day", () => {
  const v = dayView(world(), "me", TODAY);
  assert.ok(v.segments.length >= 4);
  const cats = v.segments.map((s) => s.category);
  const firstOf = (c) => cats.indexOf(c);
  const lastOf = (c) => cats.lastIndexOf(c);
  for (const c of new Set(cats)) {
    assert.ok(cats.slice(firstOf(c), lastOf(c) + 1).every((x) => x === c), "category " + c + " sits together");
  }
  const puffs = v.segments.find((s) => s.key === "puffs");
  assert.equal(puffs.fraction, 0);
  assert.equal(puffs.pending, true);
  assert.ok(v.segments.every((s) => s.fraction >= 0 && s.fraction <= 1));
});

test("the next action is the biggest habit waiting on a log, then a week behind pace", () => {
  const v = dayView(world(), "me", TODAY);
  assert.equal(v.next.kind, "log");
  assert.equal(v.next.habitId, "puffs");
  const logged = dayView(world({ puffs: 0 }), "me", TODAY);
  assert.equal(logged.next.kind, "catch-up", "one workout by Wednesday is behind a three-a-week pace");
  assert.equal(logged.next.habitId, "gym");
  assert.equal(nextAction([{ status: "done", worth: 10 }]), null, "a finished day has nothing to do");
});

test("the sentences add up to the dial: earned is banked, earned plus waiting is potential", () => {
  const v = dayView(world(), "me", TODAY);
  const ex = explainDay(v);
  const earned = ex.lines.reduce((s, l) => s + l.earned, 0);
  assert.equal(earned, v.banked, "whole points per line add up to the headline exactly");
  assert.ok(ex.lines.every((l) => Number.isInteger(l.earned) && l.earned <= l.worth));
  const waiting = v.rows.filter((r) => r.awaiting).reduce((s, r) => s + r.worth, 0);
  assert.equal(earned + Math.round(waiting), v.potential);
  assert.ok(ex.headline.includes("up to " + v.potential));
});

test("points lifted by a sibling's extra are handed to the habit they lifted, so the dial fills to the number", () => {
  const v = dayView(world(), "me", TODAY);
  const gym = row(v, "gym");
  assert.ok(gym.lift > 0, "steps past its goal lifts a short workout week");
  assert.ok(rowSentence(gym).includes("lifted it by"), rowSentence(gym));
  const filled = v.segments.reduce((s, x) => s + x.fraction * x.weight, 0);
  assert.ok(Math.abs(filled - v.banked) <= 1, `the dial fills ${filled} for a headline of ${v.banked}`);
});

test("each sentence says what the row shows", () => {
  const v = dayView(world(), "me", TODAY);
  assert.equal(rowSentence(row(v, "puffs")), "Not logged yet. If it stays empty, it counts as a miss tonight.");
  // Numbers are written the way the device writes them, so compare against the same formatter.
  assert.ok(rowSentence(row(v, "steps")).startsWith(`${value(METRIC.STEPS, 12000)}, past your ${value(METRIC.STEPS, 10000)}`), rowSentence(row(v, "steps")));
  assert.ok(rowSentence(row(v, "screen")).endsWith("Stay under to keep it."), "a ceiling under its cap");
  assert.ok(rowSentence(row(v, "gym")).includes("By today the pace is"), "a week behind says its pace");
  assert.ok(rowSentence(row(v, "save")).includes("Final when the month closes"));
  const clean = dayView(world({ puffs: 0 }), "me", TODAY);
  assert.equal(rowSentence(row(clean, "puffs")), "None today.");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ dayview + explain (v2 Today): " + passed + " tests passed");
