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
import { explainDay, rowSentence, extraText } from "../js/explain.js";
import { scoreMeters, primaryAction, rowFace } from "../js/todayv2.js";
import { dayScore } from "../js/score.js";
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
  assert.deepEqual([puffs.fraction, puffs.extra, puffs.pending], [0, 0, true], "an unlogged habit is drawn empty");
  assert.ok(v.segments.every((s) => s.fraction >= 0 && s.fraction <= 1 && Number.isInteger(s.extra) && s.extra >= 0));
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

// Everything the dial draws: each segment's own fill, and each extra under the habit that earned it.
const drawnOf = (v) => v.segments.reduce((s, x) => s + x.fraction * x.weight + x.extra, 0);
const totalOf = (lines) => lines.reduce((s, l) => s + l.earned + l.extra, 0);

test("the lines and their extras add up to the dial's number", () => {
  const v = dayView(world(), "me", TODAY);
  const ex = explainDay(v);
  assert.equal(totalOf(ex.lines), v.banked, "whole points add up to the headline exactly");
  assert.ok(ex.lines.every((l) => Number.isInteger(l.earned) && l.earned <= l.worth));
  assert.ok(ex.headline.includes("up to " + v.potential));
});

test("a sibling's extra is shown under the habit that earned it, and the short habit shows only its own", () => {
  const v = dayView(world(), "me", TODAY);
  const steps = row(v, "steps"), gym = row(v, "gym");
  assert.ok(steps.gives > 0, "steps past its goal covers part of a short workout week");
  assert.equal(extraText(steps), "+" + steps.gives + " toward gym");
  assert.equal(gym.gives, 0);
  assert.ok(!rowSentence(gym).includes("extra") && !rowSentence(gym).includes("lifted"), rowSentence(gym));
  assert.ok(Math.abs(drawnOf(v) - v.banked) < 1e-9, `the dial draws ${drawnOf(v)} for a headline of ${v.banked}`);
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

// ---- 30 November and 1 December, as reported ----
//
// Monday: steps well past 6,000, no workout yet this week, 58 minutes of the two-hour Locked apps limit
// and the vape not logged. Steps' extra covers part of the short workout week, which is the scoring
// rule, and Locked apps' extra a point of the unlogged vape. The screen said 69 and drew 68, offered
// "reach 84" when a clean log made 83, and gave Workouts a fourth point it had not earned. The next
// day, "2 / 15" on the unlogged vape read as two urges logged. So an extra now shows under the habit
// that earned it, and the habit it covers shows only its own.
const MONDAY = "2026-11-30", TUESDAY = "2026-12-01";
function monday({ day = MONDAY, steps = 6999, gym = 0, screen = 58, puffs = null, sleep = 450, save = 1000, apps = true } = {}) {
  seq = 0;
  const h = (id, name, o) => E(ev.habit(id, { name, tz: TZ, scored: true, period: PERIOD.DAY, ...o }), at("2026-10-01", 6));
  const log = (id, n, source, ref) => (n == null ? [] : [E(ev.log(id, "me", day, n, source, ref), at(day))]);
  return replay([
    E(ev.member("me", "Sam"), at("2026-10-01", 6)),
    h("steps", "Steps", { metric: METRIC.STEPS, direction: AT_LEAST, target: 6000, source: SOURCE.HEALTH_CONNECT }),
    h("gym", "Workouts", { metric: METRIC.SESSIONS, direction: AT_LEAST, target: 4, period: PERIOD.WEEK, aggregate: AGGREGATE.SUM }),
    ...(apps ? [
      h("screen", "Locked apps", { metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 120, source: SOURCE.PAUSE }),
      h("puffs", "Vape urges", { metric: METRIC.PUFFS, direction: AT_MOST, target: 80 }),
    ] : []),
    h("sleep", "Sleep", { metric: METRIC.SLEEP, direction: AT_LEAST, target: 420, source: SOURCE.HEALTH_CONNECT }),
    h("save", "Savings", { metric: METRIC.AMOUNT, direction: AT_LEAST, target: 1000, period: PERIOD.MONTH }),
    ...log("steps", steps, SOURCE.HEALTH_CONNECT),
    ...Array.from({ length: gym }, (_, i) => log("gym", 1, SOURCE.HEALTH_CONNECT, "w" + i)).flat(),
    ...(apps ? log("screen", screen, SOURCE.PAUSE) : []),
    ...(apps ? log("puffs", puffs, SOURCE.MANUAL) : []),
    ...log("sleep", sleep, SOURCE.HEALTH_CONNECT),
    ...log("save", save, SOURCE.MANUAL),
  ]);
}
const meterOf = (v, id) => scoreMeters(v, explainDay(v)).find((m) => m.habitId === id);

const shown = (v) => explainDay(v).lines.map((l) => l.habitId + " " + l.earned + "/" + l.worth + (l.extra ? " +" + l.extra : ""));
const segmentOf = (v, id) => v.segments.find((s) => s.key === id);

test("30 Nov: the dial and the score sheet add up to the 69 in the middle", () => {
  const v = dayView(monday(), "me", MONDAY);
  assert.equal(v.banked, 69, "the scoring is unchanged");
  assert.deepEqual(shown(v),
    ["steps 20/20 +3", "gym 0/20", "screen 15/15 +1", "puffs 0/15", "sleep 15/15", "save 15/15"]);
  assert.ok(Math.abs(drawnOf(v) - 69) < 1e-9, "the dial draws " + drawnOf(v));
  assert.deepEqual(["steps", "gym", "screen", "puffs"].map((id) => [segmentOf(v, id).fraction, segmentOf(v, id).extra]),
    [[1, 3], [0, 0], [1, 1], [0, 0]]);
  assert.equal(extraText(row(v, "steps")), "+3 toward Workouts");
  assert.equal(extraText(row(v, "screen")), "+1 toward Vape urges");
  assert.equal(rowSentence(row(v, "gym")), "0 of 4 this week. By today the pace is 1.");
});

test("1 Dec: the unlogged vape reads not logged, and its 2 points sit under Locked apps", () => {
  const v = dayView(monday({ day: TUESDAY, steps: 2848, screen: 15, sleep: 423 }), "me", TUESDAY);
  assert.equal(v.banked, 56, "as on the phone");
  assert.deepEqual(shown(v),
    ["steps 9/20", "gym 0/20", "screen 15/15 +2", "puffs 0/15", "sleep 15/15", "save 15/15"]);
  assert.deepEqual([segmentOf(v, "puffs").fraction, segmentOf(v, "puffs").extra, segmentOf(v, "puffs").pending], [0, 0, true]);
  const vape = meterOf(v, "puffs");
  assert.deepEqual([vape.valueText, vape.quiet, vape.fill, vape.extra], ["Not logged", true, 0, 0]);
  assert.equal(vape.sentence, "Not logged yet. If it stays empty, it counts as a miss tonight.");
  const apps = meterOf(v, "screen");
  assert.deepEqual([apps.valueText, apps.extra, apps.extraWidth, apps.extraText], ["15 / 15", 2, 2 / 15, "+2 toward Vape urges"]);
  assert.equal(rowFace(row(v, "puffs")).value, "Not logged");
  assert.equal(rowFace(row(v, "screen")).extra, "+2 toward Vape urges", "the Today row says it under Locked apps");
  assert.equal(rowFace(row(v, "puffs")).extra, null);
});

test("30 Nov: 'reach' is what a clean log really makes the day", () => {
  const v = dayView(monday(), "me", MONDAY);
  assert.equal(dayView(monday({ puffs: 0 }), "me", MONDAY).banked, 83);
  assert.equal(v.potential, 83);
  assert.equal(v.next.gain, 83 - 69);
  assert.equal(primaryAction(v).label, "Log vape urges  ·  reach 83");
});

test("'reach' counts what a clean log's own extra does for a short habit", () => {
  // Over the apps limit: a clean vape day covers part of it, so the day gains more than the vape is worth.
  const v = dayView(monday({ screen: 150 }), "me", MONDAY);
  const clean = dayView(monday({ screen: 150, puffs: 0 }), "me", MONDAY).banked;
  assert.equal(v.potential, clean);
  assert.ok(clean > v.banked + row(v, "puffs").worth, clean + " from " + v.banked);
});

test("with nothing to spare, no extra shows", () => {
  // Exactly on the limit is a pass with nothing to spare.
  const v = dayView(monday({ screen: 120 }), "me", MONDAY);
  assert.equal(row(v, "screen").gives, 0);
  assert.equal(extraText(row(v, "screen")), null);
  assert.equal(meterOf(v, "screen").extraText, null);
  const puffs = meterOf(v, "puffs");
  assert.deepEqual([puffs.valueText, puffs.fill, puffs.quiet], ["Not logged", 0, true]);
});

test("across many days: the numbers add up, and no habit gets points or credit it cannot have", () => {
  // A silent sensor or a habit nobody has takes its category out of the day, so the shares stop being
  // whole numbers. That is where "reach 102" and "lifted" with nothing to lift came from.
  const grid = {
    steps: [null, 3000, 6999], gym: [0, 1, 4], screen: [null, 58, 120, 150], puffs: [null, 0, 80, 95],
    sleep: [null, 450], save: [null, 1000], apps: [true, false],
  };
  const worlds = Object.entries(grid).reduce(
    (list, [key, options]) => list.flatMap((p) => options.map((o) => ({ ...p, [key]: o }))), [{}])
    // Without the apps habits, their readings are nothing: keep one copy of each of those days.
    .filter((p) => p.apps || (p.screen === null && p.puffs === null));
  assert.ok(worlds.length > 600, "days " + worlds.length);

  for (const p of worlds) {
    const day = JSON.stringify(p);
    const state = monday(p);
    const v = dayView(state, "me", MONDAY);
    const lines = new Map(explainDay(v).lines.map((l) => [l.habitId, l]));
    assert.equal(totalOf([...lines.values()]), v.banked, "lines " + day);
    assert.ok(Math.abs(drawnOf(v) - v.banked) < 1e-9, "dial " + day);

    const waiting = v.rows.filter((r) => r.awaiting && r.worth > 0);
    if (waiting.length) {
      const clean = dayView(monday({ ...p, puffs: 0 }), "me", MONDAY).banked;
      assert.equal(v.potential, clean, "potential " + day);
      assert.equal(v.banked + v.next.gain, clean, "reach " + day);
    } else assert.equal(v.potential, v.banked, "nothing waiting " + day);

    for (const category of dayScore(state, "me", MONDAY, MONDAY).categories) {
      const live = category.habits.filter((x) => x.eligible);
      const short = live.filter((x) => x.score < 1).map((x) => x.habit.name);
      for (const h of live) {
        const line = lines.get(h.habit.habitId);
        const each = category.share / live.length;
        const own = each * Math.min(1, h.score);
        const where = h.habit.habitId + " " + line.earned + "/" + line.worth + " +" + line.extra + " " + day;
        assert.ok(line.earned >= 0 && line.earned <= line.worth, "within its worth: " + where);
        assert.ok(line.earned >= Math.floor(own - 1e-6) && line.earned <= Math.ceil(own + 1e-6), "only its own: " + where);
        if (h.score >= 1) assert.equal(line.earned, line.worth, "full reads full: " + where);
        if (h.score === 0) assert.equal(line.earned, 0, "nothing stays nothing: " + where);
        if (line.extra > 0) {
          assert.ok(h.score > 1 && short.length && line.extra <= Math.ceil(each * (h.score - 1) + 1e-6), "a real extra: " + where);
          const to = line.extraText.replace("+" + line.extra + " toward ", "").split(/, | and /);
          assert.ok(to.length && to.every((n) => short.includes(n)), "toward a short habit: " + line.extraText + " " + where);
        } else assert.equal(line.extraText, null, "no extra, no words: " + where);
      }
    }
    for (const r of waiting) {
      if (r.points === 0) assert.equal(meterOf(v, r.habitId).valueText, "Not logged", "reads not logged " + day);
    }
  }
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
