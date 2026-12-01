// awards.test.mjs — the case counts what happened, not what is happening.
//
// The board shows a rank held while a run is alive: lose the streak, lose the badge. That is right
// there, and it is exactly wrong in a trophy case. Somebody who reached twenty days, lost it to one
// bad week and clawed back to twenty has done the hard thing twice — and a case that shows a single
// Silver, or worse none because today's run is short, is quietly telling them it did not happen.
//
// So every test here is about history rather than about today.

import assert from "node:assert/strict";
import { replay, addDays } from "../js/habits.js";
import { awards, majorAwards, habitAwards } from "../js/awards.js";
import { ev, SOURCE, AT_LEAST, AGGREGATE, METRIC, PERIOD } from "../js/schema.js";
import { dayScore, bankedPaceDay, DAY_PACE_FROM } from "../js/score.js";
import { dayIsOnGoal, onGoalStreak } from "../js/summary.js";
import { recentPace } from "../js/me.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "UTC";
const MON = "2026-01-05";
const day = (n) => addDays(MON, n);
const at = (n) => Date.parse(day(n) + "T12:00:00Z");
let seq = 0;
const E = (spec, ts) => ({ eventId: "a" + ++seq, ts, seq, ...spec });

/**
 * One member, one daily habit, logged for `days` days. `misses` are day indexes logged as a zero.
 *
 * Grace is switched off. The engine hands out a token every seven clean days and spends it to
 * absorb a miss, which is correct for a streak and useless for a fixture about broken runs — with
 * it on, the miss below is quietly forgiven and there is nothing to count.
 */
function world({ days = 60, misses = [], period = PERIOD.DAY, target = 10 } = {}) {
  const events = [
    E(ev.member("me", "You"), at(0)),
    E(ev.habit("h", {
      name: "Steps", icon: "👟", metric: METRIC.STEPS, direction: AT_LEAST, target,
      period, aggregate: AGGREGATE.LAST, source: SOURCE.MANUAL, tz: TZ, dayStartHour: 0,
      grace: { earnEvery: 0, cap: 0 },
    }), at(0)),
  ];
  for (let n = 0; n <= days; n += 1) {
    events.push(E(ev.log("h", "me", day(n), misses.includes(n) ? 0 : 50, SOURCE.MANUAL), at(n)));
  }
  return replay(events);
}

// ---------------------------------------------------------------------------
// Earned more than once
// ---------------------------------------------------------------------------

test("a badge won, lost and won again is counted twice", () => {
  // Twenty clean days, one bad one, then twenty more. The fortnight badge was genuinely earned on
  // both sides of that miss.
  const s = world({ days: 45, misses: [20] });
  const steps = habitAwards(s, "me", day(45))[0];
  const fortnight = steps.levels.find((l) => l.at === 14);
  assert.equal(fortnight.times, 2, "earned on each side of the break");
});

test("an unbroken run counts each threshold once, not once per day past it", () => {
  // The count is of CROSSINGS. Counting "days at or above" would show a forty-day run as
  // twenty-seven fortnights.
  const s = world({ days: 40 });
  const steps = habitAwards(s, "me", day(40))[0];
  assert.equal(steps.levels.find((l) => l.at === 14).times, 1);
  assert.equal(steps.levels.find((l) => l.at === 30).times, 1);
  assert.equal(steps.levels.find((l) => l.at === 60).times, 0, "never reached");
});

test("a badge stays won after the streak that earned it is gone", () => {
  // The whole difference between this and the board. Today's run is four days; the fortnight
  // happened and is not up for review.
  const s = world({ days: 40, misses: [37, 38] });
  const steps = habitAwards(s, "me", day(40))[0];
  assert.ok(steps.streak < 14, "current run is short: " + steps.streak);
  assert.ok(steps.levels.find((l) => l.at === 14).times >= 1, "and the badge is still won");
});

// ---------------------------------------------------------------------------
// Everything that can be won is returned
// ---------------------------------------------------------------------------

test("all four majors come back, earned or not", () => {
  // The case draws the ceiling as well as the floor. A missing row is how somebody never finds out
  // a Diamond exists.
  const s = world({ days: 10 });
  const major = majorAwards(s, "me", day(10));
  assert.deepEqual(major.map((t) => t.name), ["Bronze", "Silver", "Gold", "Diamond"]);
  for (const t of major) assert.equal(typeof t.times, "number");
});

test("all four levels come back for every habit", () => {
  const s = world({ days: 3 });
  const steps = habitAwards(s, "me", day(3))[0];
  assert.equal(steps.levels.length, 4);
  assert.deepEqual(steps.levels.map((l) => l.at), [14, 30, 60, 120]);
  for (const l of steps.levels) assert.ok(l.span, "every level names its span");
});

test("a weekly habit is counted in weeks", () => {
  // Fifty of anything looks sensible until it is applied to a cadence longer than a day.
  const s = world({ days: 60, period: PERIOD.WEEK, target: 1 });
  const h = habitAwards(s, "me", day(60))[0];
  assert.deepEqual(h.levels.map((l) => l.at), [4, 12, 26, 52]);
});

// ---------------------------------------------------------------------------
// The whole case
// ---------------------------------------------------------------------------

test("the tally is every badge won across both halves", () => {
  const s = world({ days: 45, misses: [20] });
  const all = awards(s, "me", day(45));
  const counted = all.major.reduce((n, t) => n + t.times, 0)
    + all.habits.reduce((n, h) => n + h.levels.reduce((m, l) => m + l.times, 0), 0);
  assert.equal(all.earned, counted);
});

test("a group with no history does not throw and wins nothing", () => {
  // The state a new member is in for their first fortnight, which is when they are most likely to
  // go looking for this screen.
  const s = replay([E(ev.member("me", "You"), at(0))]);
  const all = awards(s, "me", day(0));
  assert.equal(all.earned, 0);
  assert.equal(all.habits.length, 0);
  assert.equal(all.major.length, 4);
});

// ---------------------------------------------------------------------------
// A habit you are not doing
// ---------------------------------------------------------------------------

test("a habit you opted out of is not in your case, and never earns you anything", () => {
  // The bug this replaces was not cosmetic. A day somebody has opted out of is EXEMPT, and EXEMPT
  // PRESERVES a streak rather than breaking it — right when it means a rest day, badly wrong when
  // it means "not doing this one". So declining a habit quietly accrued a run on it and the case
  // handed out badges for it: the group tracks six, you signed up for three, and the screen
  // congratulated you on the other three.
  //
  // Every other screen filters before it draws, which is why it had never surfaced anywhere else.
  const events = [E(ev.member("me", "You"), at(0))];
  for (const [id, name] of [["mine", "Steps"], ["theirs", "Vape puffs"]]) {
    events.push(E(ev.habit(id, {
      name, metric: METRIC.STEPS, direction: AT_LEAST, target: 10,
      aggregate: AGGREGATE.LAST, source: SOURCE.MANUAL, tz: TZ, dayStartHour: 0,
    }), at(0)));
  }
  events.push(E(ev.goal("me", "theirs", { active: false }), at(0)));
  for (let n = 0; n < 20; n += 1) {
    events.push(E(ev.log("mine", "me", day(n), 50, SOURCE.MANUAL), at(n)));
  }

  const s = replay(events);
  const mine = habitAwards(s, "me", day(20));
  assert.deepEqual(mine.map((h) => h.name), ["Steps"], "only what this person is running");
  assert.equal(mine.length, 1);
});

// ---------------------------------------------------------------------------
// The walk's memo
// ---------------------------------------------------------------------------

test("a memoised score is the same score, asked in any order", () => {
  // A habit's score belongs to its PERIOD, not to the day you asked on, so a long walk can reuse
  // one answer for every day of a month instead of deriving it thirty times. That is only safe if
  // it is exact — and the last cache in this engine was not: it kept one running total, so asking
  // about an earlier week after a later one returned the later count and a ceiling walked UP.
  //
  // Hence both directions. A memo that is right forwards and wrong backwards is the exact shape of
  // that bug, and it would show up as a streak that depended on which screen you opened first.
  const s = world({ days: 60 });
  const today = day(60);

  const forward = new Map();
  const back = new Map();
  const plain = [];
  const memoF = [];
  for (let n = 0; n <= 60; n += 1) {
    plain.push(dayScore(s, "me", day(n), today).pct);
    memoF.push(dayScore(s, "me", day(n), today, forward).pct);
  }
  const memoB = [];
  for (let n = 60; n >= 0; n -= 1) memoB.unshift(dayScore(s, "me", day(n), today, back).pct);

  assert.deepEqual(memoF, plain, "forward");
  assert.deepEqual(memoB, plain, "reversed");
});

test("asking the same day twice through one memo gives the same answer", () => {
  const s = world({ days: 40 });
  const today = day(40);
  const memo = new Map();
  const first = dayScore(s, "me", day(12), today, memo).pct;
  const second = dayScore(s, "me", day(12), today, memo).pct;
  assert.equal(first, second);
  assert.equal(first, dayScore(s, "me", day(12), today).pct);
});

// ---------------------------------------------------------------------------
// The one answer that moves inside its period
// ---------------------------------------------------------------------------
//
// The two tests above run on a daily habit, where a period IS a day, so they could not see this. A
// week short of its target is judged against the pace of the day asked about: the same week and the
// same total, with a different answer on Monday and on Sunday. Remembered under the week alone,
// every day took whichever answer the walk met first.

/**
 * Steps met exactly every day, and Workouts at three a week with sessions[w] done in the w-th week
 * from `from`, a Monday. `created` is the day of that first week the habits were made.
 */
function weeks(sessions, { from = MON, own = null, upTo = sessions.length * 7 - 1, created = 0 } = {}) {
  const on = (n) => addDays(from, n);
  const noon = (n) => Date.parse(on(n) + "T12:00:00Z");
  const base = { aggregate: AGGREGATE.LAST, source: SOURCE.MANUAL, tz: TZ, dayStartHour: 0 };
  const events = [
    E(ev.member("me", "You"), noon(created)),
    E(ev.habit("steps", { ...base, name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10 }), noon(created)),
    E(ev.habit("gym", {
      ...base, name: "Workouts", metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3,
      period: PERIOD.WEEK, aggregate: AGGREGATE.SUM,
    }), noon(created)),
  ];
  if (own !== null) events.push(E(ev.goal("me", "gym", { target: own }), noon(created)));
  for (let n = created; n <= upTo; n += 1) {
    events.push(E(ev.log("steps", "me", on(n), 10, SOURCE.MANUAL), noon(n)));
    // A week's sessions go on consecutive days, from the weekday the habits were made on.
    const nth = (n % 7) - created;
    if (nth >= 0 && nth < sessions[Math.floor(n / 7)]) {
      events.push(E(ev.log("gym", "me", on(n), 1, SOURCE.MANUAL, "g" + n), noon(n)));
    }
  }
  return { state: replay(events), on };
}

/** A start on each side of the day the banked figures change over. */
const EITHER_SIDE = [["before", addDays(DAY_PACE_FROM, -21)], ["after", DAY_PACE_FROM]];

test("a shared memo never changes a day of a short week, walked either way", () => {
  // Weeks met, short by two, short by one, empty and short by two again, across the changeover,
  // with and without an own goal.
  const from = addDays(DAY_PACE_FROM, -14);
  const range = Array.from({ length: 35 }, (_, n) => n);
  // Asked plainly, as the Board asks, and as the two walks that bank figures ask.
  const askers = [["plainly", (d) => d], ["as banked", (d) => bankedPaceDay(d, from)]];
  for (const own of [null, 4]) {
    const { state, on } = weeks([3, 1, 2, 0, 1], { from, own });
    for (const [asking, paceDay] of askers) {
      const ask = (n, memo) => dayScore(state, "me", on(n), on(35), memo, null, paceDay(on(n)));
      for (const [direction, order] of [["forward", range], ["backward", [...range].reverse()]]) {
        const memo = new Map();
        for (const n of order) {
          assert.deepEqual(ask(n, memo), ask(n, null), [asking, direction, "own goal " + own, "day " + n].join(", "));
        }
      }
    }
  }
});

test("the current streak judges this week's earlier days at their own pace", () => {
  // Two met weeks, then one session on Monday. By Wednesday the pace is two, so Wednesday is behind.
  // Monday and Tuesday only ever asked for one, and the run through them is sixteen days.
  for (const [side, from] of EITHER_SIDE) {
    const { state, on } = weeks([3, 3, 1], { from, upTo: 16 });
    const wednesday = on(16);
    assert.deepEqual([14, 15, 16].map((n) => dayIsOnGoal(state, "me", on(n), wednesday)), [true, true, false], side);
    assert.equal(onGoalStreak(state, "me", wednesday), 16, side);
  }
});

test("the pace to the next level averages the days as the board scores them", () => {
  // Asked the Monday after a short week: walking backwards meets Sunday, the strictest day, first.
  for (const [side, from] of EITHER_SIDE) {
    const { state, on } = weeks([3, 1, 0], { from, upTo: 14 });
    const today = on(14);
    const days = Array.from({ length: 14 }, (_, i) => dayScore(state, "me", on(13 - i), today));
    const alone = days.reduce((sum, d) => sum + d.pct + d.bonus, 0) / days.length;
    assert.equal(recentPace(state, "me", today, 14), alone, side);
  }
});

// Medals are banked, like XP: the weeks before the changeover keep what the case already showed.

test("weeks before the changeover keep the medals the case showed", () => {
  // One workout of three, three weeks running. Counted at Monday's pace, which asks for one, every
  // day was on goal. The case showed Bronze and Silver, and goes on showing them.
  const { state, on } = weeks([1, 1, 1], { from: addDays(DAY_PACE_FROM, -21) });
  assert.deepEqual(majorAwards(state, "me", on(21)).map((t) => t.times), [1, 1, 0, 0]);
});

test("from the changeover, a medal counts only days on goal at their own pace", () => {
  const { state, on } = weeks([1, 1, 1], { from: DAY_PACE_FROM });
  assert.deepEqual(majorAwards(state, "me", on(21)).map((t) => t.times), [0, 0, 0, 0]);
});

test("a case that began mid-week keeps the pace of the day it began", () => {
  // Habits made on a Thursday. The walk began there, so that first week was judged at Thursday's
  // pace, two, and one session left it short: the first week of the run is the next one, ending on
  // day 13. Pinned to Monday instead, the run would start four days early and move the medal.
  const { state, on } = weeks([1, 1], { from: addDays(DAY_PACE_FROM, -21), created: 3 });
  const bronze = majorAwards(state, "me", on(14))[0];
  assert.deepEqual([bronze.times, bronze.last], [1, on(13)]);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + f.err.message);
  console.error("✗ awards: " + failures.length + " failed, " + passed + " passed");
  process.exit(1);
}
console.log("✓ awards: " + passed + " tests passed");
