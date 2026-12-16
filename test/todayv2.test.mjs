// todayv2.test.mjs — what the v2 Today says: the header line, each row, the one action, the score
// sheet's meters and the lines that only appear when something is wrong.
//
// The world is dayview.test's: a Wednesday with steps past goal, screen time under its cap, an
// unlogged vape, one workout of three and a month part-saved.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import { dayView } from "../js/dayview.js";
import { explainDay } from "../js/explain.js";
import { value } from "../js/ui/format.js";
import {
  dayTitle, headerSub, weekStanding, pauseAlert, syncAlert, awayLine, inviteLine, rowFace, primaryAction,
  restLine, dialLabel, scoreMeters, scoreHeadline, bonusNote,
} from "../js/todayv2.js";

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
function world({ puffs = null, friend = false } = {}) {
  seq = 0;
  const h = (id, o) => E(ev.habit(id, { name: id, tz: TZ, scored: true, period: PERIOD.DAY, ...o }), at("2026-09-01", 6));
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    ...(friend ? [E(ev.member("jo", "Jo"), at("2026-09-01", 6))] : []),
    h("steps", { name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }),
    h("screen", { name: "Locked apps", metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 60 }),
    h("puffs", { name: "Vape puffs", metric: METRIC.PUFFS, direction: AT_MOST, target: 80 }),
    h("gym", { name: "Workouts", metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3, period: PERIOD.WEEK, aggregate: AGGREGATE.SUM }),
    h("save", { name: "Savings", metric: METRIC.AMOUNT, direction: AT_LEAST, target: 15000, period: PERIOD.MONTH }),
    E(ev.log("steps", "me", TODAY, 12000, SOURCE.HEALTH_CONNECT), at(TODAY)),
    E(ev.log("screen", "me", TODAY, 40, SOURCE.PAUSE), at(TODAY)),
    E(ev.log("gym", "me", "2026-09-14", 1, SOURCE.HEALTH_CONNECT, "s1"), at("2026-09-14")),
    E(ev.log("save", "me", TODAY, 5000, SOURCE.MANUAL), at(TODAY)),
    ...(puffs == null ? [] : [E(ev.log("puffs", "me", TODAY, puffs, SOURCE.MANUAL), at(TODAY))]),
    ...(friend ? [E(ev.log("steps", "jo", TODAY, 2000, SOURCE.MANUAL), at(TODAY))] : []),
  ];
  return replay(evs);
}
const row = (v, id) => v.rows.find((r) => r.habitId === id);

test("the header names the day and date the same way on every phone", () => {
  assert.deepEqual(dayTitle("2026-11-26"), { title: "Thursday", date: "26 Nov" });
  assert.deepEqual(dayTitle("2026-09-16"), { title: "Wednesday", date: "16 Sep" });
});

test("the header line ranks only against somebody, and drops a streak of nothing", () => {
  assert.equal(headerSub("2026-11-26", { rank: null, of: 1, streak: 0 }), "26 Nov");
  assert.equal(headerSub("2026-11-26", { rank: 1, of: 1, streak: 0 }), "26 Nov", "a group of one has no rank");
  assert.equal(headerSub("2026-11-26", { rank: 2, of: 3, streak: 12 }), "26 Nov · 2nd this week · 12-day streak");
  assert.ok(headerSub("2026-11-26", { demo: true }).endsWith("demo"));
});

test("this week's standing comes off the board, and a group of one has none", () => {
  assert.equal(weekStanding(world(), "me", TODAY).rank, null);
  const duo = weekStanding(world({ friend: true }), "me", TODAY);
  assert.equal(duo.of, 2);
  assert.equal(duo.rank, 1, "12,000 steps and a clean ceiling beat 2,000 steps");
});

test("Pause off interrupts only from a shell that said so, and only for someone it measures", () => {
  assert.equal(pauseAlert(null, { tracksPause: true }), null, "an older shell sends nothing, which is not off");
  assert.equal(pauseAlert({ accessibility: true, usageAccess: false }, { tracksPause: true }), null, "no exact-time access is not broken");
  assert.equal(pauseAlert({ accessibility: false }, { tracksPause: false }), null);
  const off = pauseAlert({ accessibility: false }, { tracksPause: true });
  assert.equal(off.kind, "pause-off");
  assert.equal(off.title, "Pause isn’t watching");
});

test("sync says something only once it has stopped", () => {
  assert.equal(syncAlert({ state: "SYNCED", queued: 0 }), null);
  assert.equal(syncAlert({ state: "LOCAL_ONLY", queued: 0 }), null);
  assert.equal(syncAlert({ state: "OFFLINE", queued: 2 }, { syncing: true }), null, "a sync in flight is not a stopped one");
  assert.equal(syncAlert({ state: "OFFLINE", queued: 2 }).sub, "2 waiting to send.");
  const paused = syncAlert({ state: "DEGRADED" }, { canPull: true });
  assert.equal(paused.title, "Sync paused");
  assert.ok(paused.sub.endsWith("Pull down to try again."));
});

test("a trip is booked before it starts, and says what still counts while it runs", () => {
  assert.equal(awayLine(null, TODAY), null);
  assert.equal(awayLine({ from: "2026-09-20", to: "2026-09-24" }, TODAY).title, "Travel booked");
  const away = awayLine({ from: "2026-09-15", to: "2026-09-19" }, TODAY, ["Workouts"]);
  assert.equal(away.title, "Away, workouts still counts");
  assert.equal(away.sub, "4 days left.");
  assert.equal(awayLine({ from: "2026-09-15", to: TODAY }, TODAY, []).title, "Away, nothing counts today");
  assert.equal(awayLine({ from: "2026-09-15", to: TODAY }, TODAY, []).sub, "Back tomorrow.");
});

test("each row says its state in words, never only in colour", () => {
  const v = dayView(world(), "me", TODAY);
  assert.deepEqual(pick(rowFace(row(v, "puffs"))), { value: "Not logged", target: "", quiet: true, log: true, done: false });
  assert.deepEqual(pick(rowFace(row(v, "steps"))), { value: value(METRIC.STEPS, 12000), target: "", quiet: false, log: false, done: true });
  assert.deepEqual(pick(rowFace(row(v, "screen"))), { value: "40m", target: "/ 1h 00m", quiet: false, log: false, done: false });
  assert.deepEqual(pick(rowFace(row(v, "gym"))), { value: "1 of 3", target: "this week", quiet: false, log: false, done: false });
  assert.equal(rowFace(row(v, "save")).target, "/ " + value(METRIC.AMOUNT, 15000));

  const clean = dayView(world({ puffs: 0 }), "me", TODAY);
  assert.equal(rowFace(row(clean, "puffs")).value, "None today");
  assert.equal(rowFace(row(clean, "puffs")).done, true);
  const heavy = dayView(world({ puffs: 95 }), "me", TODAY);
  assert.equal(rowFace(row(heavy, "puffs")).target, "over 80");
  assert.equal(rowFace(row(heavy, "puffs")).over, true);
});

test("Pause off turns its rows into 'Not counting', and only its rows", () => {
  const v = dayView(world(), "me", TODAY);
  assert.equal(rowFace(row(v, "screen"), { pauseOff: true }).value, "Not counting");
  assert.equal(rowFace(row(v, "screen"), { pauseOff: true }).warn, true);
  assert.equal(rowFace(row(v, "steps"), { pauseOff: true }).value, value(METRIC.STEPS, 12000));
});

test("a rest day, an over ceiling and an unlogged month read as themselves", () => {
  assert.equal(rowFace({ status: "rest", layout: "accumulation" }).value, "Rest day");
  const over = rowFace({ status: "over", layout: "ceiling", metric: METRIC.SCREEN_MINUTES, value: 95, target: 60, over: true });
  assert.deepEqual([over.value, over.target, over.over], ["1h 35m", "over 1h 00m", true]);
  assert.equal(rowFace({ status: "on-track", layout: "month", metric: METRIC.AMOUNT, logged: false }).value, "Nothing yet");
});

test("the one action logs the biggest waiting habit and says what the day reaches", () => {
  const v = dayView(world(), "me", TODAY);
  const a = primaryAction(v);
  assert.equal(a.kind, "log");
  assert.equal(a.habitId, "puffs");
  assert.equal(a.label, "Log vape puffs  ·  reach " + v.potential, "one habit waiting: logging it reaches the potential");
  const logged = primaryAction(dayView(world({ puffs: 0 }), "me", TODAY));
  assert.equal(logged.kind, "catch-up");
  assert.ok(logged.label.startsWith("Workouts  ·  ") && logged.label.endsWith("behind pace"), logged.label);
  assert.equal(primaryAction(v, { alert: { kind: "pause-off" } }), null, "Pause off replaces the action");
  assert.equal(primaryAction(v, { alert: { kind: "offline" } }).kind, "log", "a sync line does not");
});

test("with no action the dial says a perfect day, or the hours left, or nothing", () => {
  assert.equal(restLine({ banked: 100, next: null }, 5), "A perfect day. Nothing left to do.");
  assert.equal(restLine({ banked: 80, next: null }, 5), "5h left today");
  assert.equal(restLine({ banked: 80, next: { kind: "log" } }, 5), null);
});

test("the dial is read out with its number and what logging would add", () => {
  const v = dayView(world(), "me", TODAY);
  assert.ok(dialLabel(v).startsWith(v.banked + " of 100 today, up to " + v.potential));
  assert.equal(dialLabel({ banked: 100, potential: 100 }), "100 of 100 today. Opens the score.");
});

test("the score sheet's meters follow the dial and add up to the headline", () => {
  const v = dayView(world(), "me", TODAY);
  const ex = explainDay(v);
  const meters = scoreMeters(v, ex);
  assert.deepEqual(meters.map((m) => m.habitId), v.segments.map((s) => s.key), "same order as the dial");
  assert.equal(meters.reduce((s, m) => s + m.earned + m.extra, 0), v.banked);
  assert.ok(meters.some((m) => m.width === 1) && meters.every((m) => m.width > 0 && m.width <= 1));
  const p = meters.find((m) => m.habitId === "puffs");
  assert.deepEqual([p.pending, p.fill, p.valueText, p.quiet], [true, 0, "Not logged", true]);
  const apps = meters.find((m) => m.habitId === "screen");
  assert.ok(apps.extra > 0 && apps.extraText === "+" + apps.extra + " toward Vape puffs", String(apps.extraText));
  const s = meters.find((m) => m.habitId === "steps");
  assert.equal(s.valueText, s.earned + " / " + s.worth);
  assert.ok(meters.every((m) => m.fill >= 0 && m.fill <= 1));
});

test("the score sheet's title is the dial's number, and its line says what is still on the table", () => {
  const v = dayView(world(), "me", TODAY);
  assert.deepEqual(scoreHeadline(v), { title: v.banked + " of 100", sub: "Up to " + v.potential + " tonight if you log the rest." });
  assert.equal(scoreHeadline({ banked: 100, potential: 100 }).sub, "A perfect day.");
  assert.equal(scoreHeadline({ banked: 70, potential: 70 }).sub, "Nothing is waiting on a log.");
});

test("the bonus line names who earned it, and is silent with none", () => {
  assert.equal(bonusNote({ bonus: 0, bonusFrom: [] }, { bonus: { withheld: 0 } }), null);
  const one = bonusNote({ bonus: 3, bonusFrom: ["Steps"] }, { bonus: { withheld: 0 } });
  assert.equal(one.amount, "+3");
  assert.ok(one.text.startsWith("You beat your Steps target."));
  const two = bonusNote({ bonus: 4, bonusFrom: ["Steps", "Locked apps", "Steps"] }, { bonus: { withheld: 2 } });
  assert.ok(two.text.startsWith("You beat your Steps and Locked apps targets."));
  assert.ok(two.text.includes("2 more is held back"));
});

// The invitation to sign in with Google. Whether to show it is account.js's (and tested there); this
// is what it says. It has to match the Settings row it stands for, and it must be short enough to
// share a line with a chevron and a cross on a 365px phone.
test("the sign-in line says what it is and what it does for you, in Settings' own words", () => {
  const line = inviteLine();
  assert.equal(line.title, "Sign in with Google");
  assert.equal(line.sub, "Saves your progress if you change phone.");
  assert.ok((line.title + "  " + line.sub).length <= 64, "two short lines at most, beside two buttons");
});

function pick(f) {
  return { value: f.value, target: f.target, quiet: f.quiet, log: f.log, done: f.done };
}

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ todayv2 (v2 Today words): " + passed + " tests passed");
