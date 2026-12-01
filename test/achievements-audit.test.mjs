// achievements-audit.test.mjs — the achievements, tested the way a careful tester would: vape puffs,
// days nothing was recorded, and a streak that stands still.
//
// Found by running the engine against invented worlds and against the group's real September export,
// and by asking one question of two engines that must agree: the status of a day (which streaks and
// badges are won on) and its score (which XP and the all-habits medals are won on). They agreed for
// every habit with a limit above zero. At a limit of ZERO, where a vape taper ends, they did not.
//
// Three defects are pinned here:
//   1. A badge was counted again for every day with no data after it was reached.
//   2. At a ceiling of zero, any number of puffs, or none recorded, scored a perfect day.
//   3. A streak sitting on a milestone through days with no data (or a trip) was announced every
//      morning, not once.

import assert from "node:assert/strict";
import { replay, addDays, walk, rawDayStatus, targetFor, HIT, MISS, NO_DATA, EXEMPT } from "../js/habits.js";
import { ev, METRIC, SOURCE, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import { habitAwards, majorAwards } from "../js/awards.js";
import { onGoalStreak, buildSummary } from "../js/summary.js";
import { habitScore, dayScore, BONUS_CAP, ZERO_CEILING_FROM } from "../js/score.js";
import { habitSteps } from "../js/milestones.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, hour = 18) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, hour - 2); };

/** A made-up group from plain lists, every event a little later than the one before. */
function world({ start, habits, members = [["me", "Me"]], logs = [], exempt = [], goals = [] }) {
  let seq = 0;
  const E = (e, d = start, hour = 7) => ({ eventId: "t" + String(++seq).padStart(6, "0"), ts: at(d, hour) + seq, seq, author: "me", ...e });
  const events = members.map(([id, name]) => E(ev.member(id, name)));
  for (const h of habits) {
    events.push(E(ev.habit(h.id, { name: h.id, tz: TZ, dayStartHour: 4, scored: true, period: PERIOD.DAY, direction: AT_LEAST, target: 1, aggregate: AGGREGATE.LAST, source: SOURCE.MANUAL, ...h.def })));
    for (const [member, source] of Object.entries(h.bind || {})) events.push(E(ev.bind(member, h.id, source)));
  }
  for (const g of goals) events.push(E(ev.goal(g.member || "me", g.habit, g.goal), g.day || start, 8));
  for (const l of logs) events.push(E(ev.log(l.habit, l.member || "me", l.day, l.value, l.source || SOURCE.MANUAL, l.externalId), l.day, l.hour || 18));
  for (const x of exempt) events.push(E(ev.exempt(x.member || "me", x.from, x.to, x.reason || "travel"), start, 9));
  return replay(events);
}

const STEPS = { id: "steps", def: { metric: METRIC.STEPS, target: 1000, source: SOURCE.HEALTH_CONNECT }, bind: { me: SOURCE.HEALTH_CONNECT } };
const stepLogs = (start, from, to, member = "me") => Array.from({ length: to - from + 1 }, (_, i) => ({ habit: "steps", member, day: addDays(start, from + i), value: 2000, source: SOURCE.HEALTH_CONNECT }));
const vape = (source, target = 0, extra = {}) => ({ id: "vape", def: { metric: METRIC.PUFFS, direction: AT_MOST, aggregate: AGGREGATE.SUM, target, source, ...extra }, bind: { me: source } });
const times = (state, habitId, today, at) => habitAwards(state, "me", today).find((h) => h.habitId === habitId).levels.find((l) => l.at === at).times;

// ============================================================================
// 1. A badge is won once, however many days with no data follow it
// ============================================================================

test("a badge is not won again for each day with no data after it", () => {
  const start = "2026-09-01";
  const s = world({ start, habits: [STEPS], logs: stepLogs(start, 0, 13) });
  for (const quiet of [0, 1, 3, 10]) {
    assert.equal(times(s, "steps", addDays(start, 13 + quiet), 14), 1, "14 clean days, then " + quiet + " with nothing from the phone");
  }
});

test("the same for a vape counted by Pause, which is silent on a day with no urges", () => {
  const start = "2026-09-01";
  const logs = Array.from({ length: 14 }, (_, n) => ({ habit: "vape", day: addDays(start, n), value: 0, source: SOURCE.PAUSE, externalId: "r" + n }));
  const s = world({ start, habits: [vape(SOURCE.PAUSE, 5)], logs });
  assert.equal(times(s, "vape", addDays(start, 20), 14), 1);
});

test("a run that goes on after a quiet day wins the next badge once, and the first once", () => {
  const start = "2026-09-01";
  // 14 days, one with nothing from the phone, then 16 more: the run is 14 + 16 = 30 days long.
  const s = world({ start, habits: [STEPS], logs: [...stepLogs(start, 0, 13), ...stepLogs(start, 15, 30)] });
  const today = addDays(start, 30);
  assert.equal(times(s, "steps", today, 14), 1);
  assert.equal(times(s, "steps", today, 30), 1);
});

test("badges count the day a run reaches a number, whatever else is in the history (a counted-on-increment oracle)", () => {
  // Random worlds; for each habit the awards must equal a plain recount: a badge is won on the day
  // that makes the run EXACTLY the number, and on no other day.
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const start = "2026-09-01";
  let compared = 0;
  for (let seed = 1; seed <= 120; seed += 1) {
    const r = rng(seed);
    const source = r() < 0.5 ? SOURCE.HEALTH_CONNECT : SOURCE.MANUAL;
    const logs = [];
    for (let n = 0; n < 70; n += 1) if (r() < (r() < 0.5 ? 0.9 : 0.75)) logs.push({ habit: "steps", day: addDays(start, n), value: r() < 0.9 ? 2000 : 10, source });
    const exempt = r() < 0.3 ? [{ from: addDays(start, 20), to: addDays(start, 25) }] : [];
    const s = world({ start, habits: [{ id: "steps", def: { metric: METRIC.STEPS, target: 1000, source }, bind: { me: source } }], logs, exempt });
    const today = addDays(start, 69);
    const w = walk(s, "steps", "me", today);
    const want = new Map(habitSteps(PERIOD.DAY).map((n) => [n, 0]));
    let run = 0;
    for (const status of w.statuses.values()) {
      if (status === NO_DATA) continue;                                  // nothing happened: no step, no badge
      run = status === HIT || status === EXEMPT ? run + 1 : 0;
      if (want.has(run)) want.set(run, want.get(run) + 1);
    }
    const got = Object.fromEntries(habitAwards(s, "me", today)[0].levels.map((l) => [l.at, l.times]));
    assert.deepEqual(got, Object.fromEntries(want), "seed " + seed + " (" + source + ")");
    compared += 1;
  }
  assert.equal(compared, 120);
});

// ============================================================================
// 2. A ceiling of zero is a ceiling
// ============================================================================

// Dates on and after the day the rule applies from. The days before it keep what they showed.
const NEW = addDays(ZERO_CEILING_FROM, 7);

/** Steps every day plus a vape against a ceiling of zero, with the vape logs given by day number. */
function zeroWorld(source, vapeLogs, days = 20) {
  const logs = [...stepLogs(NEW, 0, days - 1)];
  for (const [n, value] of Object.entries(vapeLogs)) logs.push({ habit: "vape", day: addDays(NEW, Number(n)), value, source, externalId: "v" + n });
  return world({ start: NEW, habits: [STEPS, vape(source, 0)], logs });
}
const vapeScore = (s, n, today = addDays(NEW, 25)) => habitScore(s, s.habits.get("vape"), "me", addDays(NEW, n), today);

test("puffs against a ceiling of zero are over it: no points, and the day is not won", () => {
  for (const source of [SOURCE.MANUAL, SOURCE.PAUSE]) {
    const s = zeroWorld(source, { 0: 0, 1: 0, 2: 40, 3: 0 }, 4);
    assert.equal(targetFor(s, s.habits.get("vape"), "me", NEW), 0);
    assert.equal(rawDayStatus(s, s.habits.get("vape"), "me", addDays(NEW, 2)), MISS, "the status already said so (" + source + ")");
    assert.equal(vapeScore(s, 2).score, 0, "so must the score (" + source + ")");
    assert.ok(dayScore(s, "me", addDays(NEW, 2), addDays(NEW, 25)).pct < 100, "a day with 40 puffs is not a perfect day");
  }
});

test("none at all against a ceiling of zero is the full bonus, like none at all against any ceiling", () => {
  const s = zeroWorld(SOURCE.PAUSE, { 0: 0 }, 1);
  assert.equal(vapeScore(s, 0).score, BONUS_CAP);
  assert.ok(dayScore(s, "me", NEW, addDays(NEW, 25)).bonus > 0);
});

test("a hand-kept ceiling of zero with nothing recorded is a miss, as it is above zero", () => {
  const s = zeroWorld(SOURCE.MANUAL, { 0: 0, 1: 0 }, 4);                    // days 2 and 3 are not recorded
  assert.equal(rawDayStatus(s, s.habits.get("vape"), "me", addDays(NEW, 3)), MISS);
  assert.equal(vapeScore(s, 3).score, 0);
  assert.equal(vapeScore(s, 3).eligible, true);
});

test("counted by Pause with nothing recorded is still not asked, as it always was", () => {
  const s = zeroWorld(SOURCE.PAUSE, { 0: 0 }, 4);
  assert.equal(rawDayStatus(s, s.habits.get("vape"), "me", addDays(NEW, 3)), NO_DATA);
  assert.equal(vapeScore(s, 3).eligible, false);
});

test("the all-habits streak, and the medals it wins, stop at a day over a ceiling of zero", () => {
  const vapeLogs = {};
  for (let n = 0; n < 12; n += 1) vapeLogs[n] = 0;
  vapeLogs[9] = 40;
  const s = zeroWorld(SOURCE.PAUSE, vapeLogs, 12);
  const today = addDays(NEW, 11);
  assert.equal(onGoalStreak(s, "me", today), 2, "days 10 and 11 are clean, day 9 is not");
  assert.equal(majorAwards(s, "me", today)[0].times, 1, "Bronze was won once, on day 7, and the run then broke");
});

test("days before the rule applies keep exactly what they showed", () => {
  const before = addDays(ZERO_CEILING_FROM, -3);
  const s = world({ start: before, habits: [STEPS, vape(SOURCE.PAUSE, 0)], logs: [...stepLogs(before, 0, 1), { habit: "vape", day: before, value: 40, source: SOURCE.PAUSE, externalId: "old" }] });
  assert.equal(habitScore(s, s.habits.get("vape"), "me", before, addDays(before, 5)).score, 1, "the past is closed");
});

test("status and score agree on every day of a habit with a limit, zero included (the two-engines oracle)", () => {
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const start = NEW;
  const N = 24;
  const disagreements = [];
  let compared = 0;
  for (let seed = 1; seed <= 250; seed += 1) {
    const r = rng(seed);
    const pick = (l) => l[Math.floor(r() * l.length)];
    const metric = pick([METRIC.STEPS, METRIC.PUFFS, METRIC.SLEEP, METRIC.SCREEN_MINUTES]);
    const ceiling = metric === METRIC.PUFFS || metric === METRIC.SCREEN_MINUTES;
    const source = metric === METRIC.PUFFS ? pick([SOURCE.MANUAL, SOURCE.PAUSE]) : metric === METRIC.SCREEN_MINUTES ? SOURCE.PAUSE : pick([SOURCE.MANUAL, SOURCE.HEALTH_CONNECT]);
    const target = ceiling ? pick([0, 0, 3, 5, 120]) : pick([1, 5, 8000]);
    const sum = metric === METRIC.PUFFS;
    const logs = [];
    for (let n = 0; n < N; n += 1) {
      if (r() < 0.35) continue;
      const base = target || 3;
      const value = pick([0, 0, Math.max(0, base - 1), base, base + 1, base * 2]);
      logs.push({ habit: "h", day: addDays(start, n), value, source, externalId: "a" + n });
      if (sum && r() < 0.5) logs.push({ habit: "h", day: addDays(start, n), value: 0, source, externalId: "b" + n });
    }
    const exempt = r() < 0.3 ? [{ from: addDays(start, 8), to: addDays(start, 11) }] : [];
    const goals = r() < 0.25 ? [{ habit: "h", day: addDays(start, 10), goal: { target: pick([0, 2, target]), active: r() < 0.8 } }] : [];
    const s = world({ start, habits: [{ id: "h", def: { metric, direction: ceiling ? AT_MOST : AT_LEAST, target, source, aggregate: sum ? AGGREGATE.SUM : AGGREGATE.LAST }, bind: { me: source } }], logs, exempt, goals });
    const habit = s.habits.get("h");
    const today = addDays(start, N);
    for (let n = 0; n < N; n += 1) {
      const d = addDays(start, n);
      const status = rawDayStatus(s, habit, "me", d);
      const sc = habitScore(s, habit, "me", d, today);
      compared += 1;
      if (status === HIT && !(sc.eligible && sc.score >= 1 - 1e-9)) disagreements.push(["HIT, not full", seed, n, sc.target, sc.value, sc.score]);
      else if (status === MISS && !(sc.eligible && sc.score < 1)) disagreements.push(["MISS, scored full", seed, n, sc.target, sc.value, sc.score]);
      else if ((status === NO_DATA || status === EXEMPT) && sc.eligible) disagreements.push([status + ", scored", seed, n, sc.target, sc.value, sc.score]);
    }
  }
  assert.ok(compared > 5000, "compared " + compared);
  assert.deepEqual(disagreements.slice(0, 3), [], disagreements.length + " days where the status and the score disagree");
});

// ============================================================================
// 3. A milestone is announced once, on the morning after it is reached
// ============================================================================

test("a streak that stands on its number through days with nothing recorded is announced once", () => {
  const start = "2026-09-01";
  const s = world({ start, habits: [STEPS], logs: stepLogs(start, 0, 13) });
  const mornings = [];
  for (let n = 14; n <= 20; n += 1) mornings.push(...buildSummary(s, "me", addDays(start, n)).notices.filter((x) => x.id.startsWith("habit-streaks|")).map((x) => x.id));
  assert.ok(mornings.length >= 1, "it is announced");
  assert.equal(new Set(mornings).size, 1, "and the shell is handed the same notice every morning, so it is posted once: " + mornings.join(" ; "));
});

test("the same through a week away: Bronze is announced once, not every morning of the trip", () => {
  const start = "2026-09-01";
  const s = world({ start, habits: [STEPS], logs: stepLogs(start, 0, 6), exempt: [{ from: addDays(start, 7), to: addDays(start, 13) }] });
  const mornings = [];
  for (let n = 7; n <= 14; n += 1) mornings.push(...buildSummary(s, "me", addDays(start, n)).notices.filter((x) => x.id.startsWith("milestone|")).map((x) => x.id));
  assert.ok(mornings.length >= 1);
  assert.equal(new Set(mornings).size, 1, mornings.join(" ; "));
});

test("a friend's milestone is announced once as well", () => {
  const start = "2026-09-01";
  const jo = { id: "steps", def: { metric: METRIC.STEPS, target: 1000, source: SOURCE.HEALTH_CONNECT }, bind: { me: SOURCE.HEALTH_CONNECT, jo: SOURCE.HEALTH_CONNECT } };
  const s = world({ start, members: [["me", "Me"], ["jo", "Jo"]], habits: [jo], logs: stepLogs(start, 0, 6, "jo"), exempt: [{ member: "jo", from: addDays(start, 7), to: addDays(start, 13) }] });
  const mornings = [];
  for (let n = 7; n <= 14; n += 1) mornings.push(...buildSummary(s, "me", addDays(start, n)).notices.filter((x) => x.id.startsWith("milestone|jo")).map((x) => x.id));
  assert.ok(mornings.length >= 1);
  assert.equal(new Set(mornings).size, 1, mornings.join(" ; "));
});

test("a run that breaks and is built up to the same number again is announced again", () => {
  const start = "2026-09-01";
  // 14 days, a day with nothing logged by hand (a miss), then 14 more. Manual, so the gap breaks it.
  const manual = { id: "water", def: { metric: "custom", target: 1 } };
  const logs = [...Array.from({ length: 14 }, (_, n) => ({ habit: "water", day: addDays(start, n), value: 1 })), ...Array.from({ length: 14 }, (_, n) => ({ habit: "water", day: addDays(start, 15 + n), value: 1 }))];
  // Grace would quietly cover the miss, so it is switched off for the habit.
  const s = world({ start, habits: [{ ...manual, def: { ...manual.def, grace: { earnEvery: 0, cap: 0 } } }], logs });
  const first = buildSummary(s, "me", addDays(start, 14)).notices.filter((x) => x.id.startsWith("habit-streaks|")).map((x) => x.id);
  const second = buildSummary(s, "me", addDays(start, 29)).notices.filter((x) => x.id.startsWith("habit-streaks|")).map((x) => x.id);
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.notEqual(first[0], second[0], "a second run to fourteen is worth saying again");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ achievements audit: " + passed + " tests passed");
