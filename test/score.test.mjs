// score.test.mjs — the fairness properties, as executable claims.
//
// Most of these are not examples, they are invariants. The loopholes in a weighted scoring system
// are never "this sum is wrong"; they are "there is a way to be rewarded for doing less", and you
// find those by asserting that a thing can never happen rather than by checking one case.

import assert from "node:assert/strict";
import { replay, addDays } from "../js/habits.js";
import {
  dayScore, categoryScores, habitScore, categoryFor, scoreOver, categoryOver, expectedBy,
  CATEGORY, CATEGORY_WEIGHT, BONUS_CAP, BONUS_CATEGORIES, rankCompare, tieBreak, priceHabits, splitWhole, apportion,
} from "../js/score.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "UTC";
const MONDAY = "2026-03-02";
const day = (n) => addDays(MONDAY, n);
const at = (n) => Date.parse(day(n) + "T12:00:00Z");
let seq = 0;
const E = (spec, ts) => ({ eventId: "s" + ++seq, ts, seq, ...spec });

const HABITS = {
  steps: {
    name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10000,
    aggregate: AGGREGATE.LAST, period: PERIOD.DAY, source: SOURCE.HEALTH_CONNECT, scored: true,
  },
  gym: {
    name: "Workouts", metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3,
    aggregate: AGGREGATE.SUM, period: PERIOD.WEEK, source: SOURCE.HEALTH_CONNECT, scored: true,
  },
  screen: {
    name: "Screen time", metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 120,
    aggregate: AGGREGATE.LAST, period: PERIOD.DAY, source: SOURCE.PAUSE, scored: true,
  },
  puffs: {
    name: "Vape puffs", metric: METRIC.PUFFS, direction: AT_MOST, target: 200,
    aggregate: AGGREGATE.LAST, period: PERIOD.DAY, source: SOURCE.MANUAL, scored: true,
  },
  sleep: {
    name: "Sleep", metric: METRIC.SLEEP, direction: AT_LEAST, target: 420,
    aggregate: AGGREGATE.LAST, period: PERIOD.DAY, source: SOURCE.HEALTH_CONNECT, scored: true,
  },
  reading: {
    name: "Reading", metric: null, direction: AT_LEAST, target: 1,
    aggregate: AGGREGATE.SUM, period: PERIOD.DAY, source: SOURCE.MANUAL, scored: true,
  },
  savings: {
    name: "Savings", metric: METRIC.AMOUNT, direction: AT_LEAST, target: 2000,
    aggregate: AGGREGATE.LAST, period: PERIOD.MONTH, source: SOURCE.MANUAL, scored: true,
  },
};

/** Build a world from habit ids, plus logs as [habitId, dayOffset, value]. */
function world(ids, logs = [], extra = []) {
  const events = [E(ev.member("m1", "Me"), at(0))];
  for (const id of ids) {
    events.push(E(ev.habit(id, { ...HABITS[id], tz: TZ, dayStartHour: 0 }), at(0)));
    events.push(E(ev.bind("m1", id, HABITS[id].source), at(0)));
  }
  for (const [id, n, value] of logs) {
    events.push(E(ev.log(id, "m1", day(n), value, HABITS[id].source), at(n)));
  }
  return replay([...events, ...extra]);
}

const scoreOf = (s, n) => dayScore(s, "m1", day(n));
const habitIn = (s, id, n) => habitScore(s, s.habits.get(id), "m1", day(n));

// ===========================================================================
// The invariants
// ===========================================================================

test("a perfect day is exactly 100, whichever categories a person runs", () => {
  // The claim in the brief: somebody running two categories is measured out of a hundred exactly
  // like somebody running four. Without renormalisation the two-category person tops out at 55.
  const everything = world(["steps", "screen", "sleep", "savings"],
    [["steps", 0, 10000], ["screen", 0, 100], ["sleep", 0, 420], ["savings", 0, 2000]]);
  const justTwo = world(["steps", "screen"], [["steps", 0, 10000], ["screen", 0, 100]]);
  assert.equal(scoreOf(everything, 0).pct, 100);
  assert.equal(scoreOf(justTwo, 0).pct, 100);
});

test("tracking MORE never lowers your ceiling", () => {
  // The loophole the whole design exists to close. If adding a habit could cost you, the winning
  // move is to track one easy thing, and the leaderboard becomes a contest in scope.
  const one = world(["steps"], [["steps", 0, 10000]]);
  const four = world(["steps", "screen", "sleep", "reading"],
    [["steps", 0, 10000], ["screen", 0, 60], ["sleep", 0, 420], ["reading", 0, 1]]);
  assert.equal(scoreOf(one, 0).pct, 100);
  assert.equal(scoreOf(four, 0).pct, 100);
});

test("a rest day is neutral — it never RAISES the score", () => {
  // The naive reading of "shift the weight to their other habits" pays you for resting: the weight
  // moves onto things you are already smashing and the bonus carries you past where you were.
  const logs = [["steps", 0, 10000], ["screen", 0, 200]]; // screen blown, so the day is not full
  const normal = world(["steps", "screen"], logs);
  const resting = world(["steps", "screen"], logs,
    [E(ev.exempt("m1", day(0), day(0), "travel", "screen"), at(0))]);
  assert.ok(scoreOf(normal, 0).pct < 100);
  assert.ok(
    scoreOf(resting, 0).pct >= scoreOf(normal, 0).pct,
    "resting may excuse, which is the point",
  );
  // But it cannot beat actually doing it.
  const done = world(["steps", "screen"], [["steps", 0, 10000], ["screen", 0, 0]]);
  assert.ok(scoreOf(resting, 0).pct <= scoreOf(done, 0).pct);
});

test("a silent sensor is neutral, not a bonus and not a failure", () => {
  // A broken watch must not score zero, and must not pay either. Under redistribution-with-bonus
  // a dead pipeline is a raise, which is the worst possible incentive.
  const quiet = world(["steps", "screen"], [["screen", 0, 60]]); // steps said nothing
  const s = scoreOf(quiet, 0);
  const fitness = s.categories.find((c) => c.category === CATEGORY.FITNESS);
  assert.equal(fitness.eligible, false, "nothing to judge");
  assert.equal(s.pct, 100, "and the rest of the day is still out of a hundred");
});

test("the day is capped at 100 however much is overachieved", () => {
  const s = world(["steps", "screen", "sleep"],
    [["steps", 0, 40000], ["screen", 0, 0], ["sleep", 0, 700]]);
  assert.equal(scoreOf(s, 0).pct, 100);
});

test("the bonus buys a buffer INSIDE a category and cannot cross out of one", () => {
  // Steps rescuing a soft sleep is the point. Steps rescuing a blown screen-time day is not: the
  // categories would be decorative and one runaway metric could buy the board.
  const withinFitness = world(["steps", "gym"], [["steps", 0, 30000]]);
  const fit = categoryScores(withinFitness, "m1", day(0)).get(CATEGORY.FITNESS);
  assert.ok(fit.score > 0.5, "a huge step day lifts its own category");

  const across = world(["steps", "screen"], [["steps", 0, 40000], ["screen", 0, 400]]);
  const s = scoreOf(across, 0);
  const discipline = s.categories.find((c) => c.category === CATEGORY.DISCIPLINE);
  assert.equal(discipline.score, 0, "a blown ceiling is zero");
  assert.ok(s.pct < 100, "and no amount of walking buys it back");
});

// ===========================================================================
// Each habit type, on its own terms
// ===========================================================================

test("a daily floor scores in proportion, and over-delivery earns the cap", () => {
  const half = world(["steps"], [["steps", 0, 5000]]);
  assert.equal(habitIn(half, "steps", 0).score, 0.5);
  const over = world(["steps"], [["steps", 0, 20000]]);
  assert.equal(habitIn(over, "steps", 0).score, BONUS_CAP);
});

test("a ceiling: at the limit passes, under it pays, over it is zero at once", () => {
  const at200 = world(["puffs"], [["puffs", 0, 200]]);
  assert.equal(habitIn(at200, "puffs", 0).score, 1, "exactly at the limit is a pass");

  const at100 = world(["puffs"], [["puffs", 0, 100]]);
  assert.ok(at100 && habitIn(at100, "puffs", 0).score > 1, "cutting down pays");

  const clean = world(["puffs"], [["puffs", 0, 0]]);
  assert.equal(habitIn(clean, "puffs", 0).score, BONUS_CAP, "a zero day is the maximum");

  const over = world(["puffs"], [["puffs", 0, 201]]);
  assert.equal(habitIn(over, "puffs", 0).score, 0, "one over the limit is zero, not 99%");
});

test("a manual ceiling with nothing logged is a miss, not a free perfect day", () => {
  // Settled earlier and it has to survive the new scoring: the vape keeps the count, so silence is
  // an unreported day rather than an unknowable one.
  const s = world(["puffs"]);
  assert.equal(habitIn(s, "puffs", 0).eligible, true);
  assert.equal(habitIn(s, "puffs", 0).score, 0);
});

test("the weekly expectation is a whole number, because nobody does 0.43 of a workout", () => {
  // Three a week reads 1, 1, 2, 2, 3, 3, 3 from Monday to Sunday. A fraction is the right maths
  // and the wrong thing to show somebody: "you are behind by 0.43" is not a sentence anyone can
  // act on, and the score is computed against exactly the figure the card displays.
  const s = world(["gym"]);
  const gym = s.habits.get("gym");
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => expectedBy(gym, day(n), 3)),
    [1, 1, 2, 2, 3, 3, 3],
  );
});

test("the pace is worked out from your own goal, not the group's number", () => {
  // The group's Workouts says three and this member set four. The pace used to be three's, so
  // Tuesday asked for one, and three of their four by Sunday scored full marks.
  const mine = () => [E(ev.goal("m1", "gym", { target: 4 }), at(0))];
  const none = world(["gym"], [], mine());
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => habitIn(none, "gym", n).expected),
    [1, 2, 2, 3, 3, 4, 4],
  );

  const three = world(["gym"], [["gym", 0, 1], ["gym", 2, 1], ["gym", 4, 1]], mine());
  assert.equal(habitIn(three, "gym", 6).score, 0.75, "three of their four by Sunday");
});

test("a goal below the group's is never asked for more than itself", () => {
  // Their goal is two against the group's three. The group's pace marked them behind from
  // Wednesday with one done, and from Friday asked for three of a goal of two.
  const mine = () => [E(ev.goal("m1", "gym", { target: 2 }), at(0))];
  const none = world(["gym"], [], mine());
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => habitIn(none, "gym", n).expected),
    [1, 1, 1, 2, 2, 2, 2],
  );

  const one = world(["gym"], [["gym", 0, 1]], mine());
  assert.equal(habitIn(one, "gym", 2).score, 1, "one by Wednesday is on a two-a-week pace");
});

test("a weekly goal that steps up on a taper takes its pace with it", () => {
  // The member's target includes the taper. One more a week makes week three ask for five, so
  // four done by that Sunday is four fifths, not more than the whole week.
  const s = world(["steps"], [], [
    E(ev.habit("gym", { ...HABITS.gym, taper: { amount: 1, everyDays: 7 }, tz: TZ, dayStartHour: 0 }), at(0)),
    ...[14, 15, 16, 17].map((n) => E(ev.log("gym", "m1", day(n), 1, SOURCE.HEALTH_CONNECT), at(n))),
  ]);
  const sunday = habitIn(s, "gym", 20);
  assert.equal(sunday.target, 5);
  assert.equal(sunday.expected, 5);
  assert.equal(sunday.score, 0.8);
});

test("weekly workouts are graded against that pace from Monday", () => {
  // Explicitly asked for: the week is a race you can fall behind in, and being told so on Monday
  // night is the point of running one.
  const none = world(["gym"]);
  assert.equal(habitIn(none, "gym", 0).score, 0, "Monday with none done is behind");
  assert.equal(habitIn(none, "gym", 0).expected, 1, "and the card says one was expected");

  // One by Monday night is exactly on pace — a pass, not a bonus.
  const one = world(["gym"], [["gym", 0, 1]]);
  assert.equal(habitIn(one, "gym", 0).score, 1);
  assert.equal(habitIn(one, "gym", 1).score, 1, "still on pace on Tuesday");
  // Two by Wednesday keeps it; one does not.
  assert.equal(habitIn(one, "gym", 2).expected, 2);
  assert.equal(habitIn(one, "gym", 2).score, 0.5);
});

test("finishing the week early locks the maximum for the rest of it", () => {
  const s = world(["gym"], [["gym", 0, 1], ["gym", 1, 1], ["gym", 2, 1]]);
  assert.equal(habitIn(s, "gym", 2).score, BONUS_CAP);
  assert.equal(habitIn(s, "gym", 5).score, BONUS_CAP, "still done on Saturday");
});

test("the week resets, so last week's three do not pay for this week", () => {
  const s = world(["gym"], [["gym", 0, 1], ["gym", 1, 1], ["gym", 2, 1]]);
  assert.equal(habitIn(s, "gym", 8).score, 0, "next Tuesday starts again at nothing");
});

test("a month is judged from its first day: nothing logged is 0 of its share, never unjudged", () => {
  // The previous rule hid an unlogged month from the day entirely — its fifteen went to the other
  // categories — so a day read as five habits worth a hundred and Savings looked like it never
  // counted. It counts, from day one, at zero until something is logged. Logging can only add.
  const nothing = world(["savings"]);
  const h = habitIn(nothing, "savings", 0);
  assert.equal(h.eligible, true);
  assert.equal(h.score, 0);
  assert.equal(scoreOf(nothing, 0).pct, 0, "the only category, at nothing");
});

test("a month is one number, judged once, and every day of the month wears it — before and after the log", () => {
  // Logged on the 21st (day 19 of the fixture's March): every day of March scores on it, the
  // ones before the log included. That is what a once-a-month input means.
  const paid = world(["savings"], [["savings", 19, 1000]]);
  assert.equal(habitIn(paid, "savings", 2).score, 0.5, "half the target, on a day BEFORE the log");
  assert.equal(habitIn(paid, "savings", 19).score, 0.5, "on the day");
  assert.equal(habitIn(paid, "savings", 25).score, 0.5, "and after");
  assert.equal(habitIn(paid, "savings", 2).eligible, true);
});

test("a month is not a pace: the same amount is worth the same on the 3rd as on the 30th", () => {
  const early = world(["savings"], [["savings", 1, 1000]]);
  const late = world(["savings"], [["savings", 28, 1000]]);
  assert.equal(habitIn(early, "savings", 1).score, habitIn(late, "savings", 28).score);
  assert.equal(habitIn(early, "savings", 1).expected, 2000, "the whole target, whatever the date");
});

test("saving the target is a pass; saving past it earns the bonus in proportion, capped", () => {
  assert.equal(habitIn(world(["savings"], [["savings", 5, 2000]]), "savings", 10).score, 1);
  assert.equal(habitIn(world(["savings"], [["savings", 5, 2200]]), "savings", 10).score, 1.1);
  assert.equal(habitIn(world(["savings"], [["savings", 5, 9000]]), "savings", 10).score, BONUS_CAP);
});

test("the month resets: last month's savings do not pay for this one", () => {
  const s = world(["savings"], [["savings", 5, 2000]]);
  assert.equal(habitIn(s, "savings", 10).score, 1, "March");
  assert.equal(habitIn(s, "savings", 35).score, 0, "April starts again at nothing");
});

// ===========================================================================
// Categories
// ===========================================================================

test("reading and meditation land in Rest & Recovery", () => {
  assert.equal(categoryFor({ metric: null, name: "Reading" }), CATEGORY.REST);
  assert.equal(categoryFor({ metric: METRIC.SLEEP }), CATEGORY.REST);
  assert.equal(categoryFor({ metric: METRIC.STEPS }), CATEGORY.FITNESS);
  assert.equal(categoryFor({ metric: METRIC.PUFFS }), CATEGORY.DISCIPLINE);
  assert.equal(categoryFor({ metric: METRIC.AMOUNT }), CATEGORY.MONEY);
  // And an explicit choice always wins over the guess.
  assert.equal(categoryFor({ metric: METRIC.STEPS, category: CATEGORY.REST }), CATEGORY.REST);
});

test("two habits in one category share it rather than doubling it", () => {
  // Adding a second fitness habit must split Core Fitness, not dilute the whole day. Otherwise
  // adding habits is a punishment and the brief's objective is lost.
  const s = world(["steps", "gym", "screen"],
    [["steps", 0, 10000], ["screen", 0, 60]]);
  const day0 = scoreOf(s, 0);
  const fitness = day0.categories.find((c) => c.category === CATEGORY.FITNESS);
  // Steps perfect, gym at nothing on a Monday: the category is the mean of the two.
  assert.ok(fitness.score > 0.4 && fitness.score < 0.6);
  assert.equal(Math.round(fitness.share), 57, "40 of 70 once Rest and Money are absent");
});

test("the weights are the group's and cannot be moved by a member", () => {
  // The old per-habit weight ran 0.5x to 10x and was set by whoever made the habit. It is ignored
  // now: putting 10x on your easiest habit is not a preference, it is a dial on your own scoreline.
  const plain = world(["steps", "screen"], [["steps", 0, 5000], ["screen", 0, 60]]);
  const rigged = replay([
    E(ev.member("m1", "Me"), at(0)),
    E(ev.habit("steps", { ...HABITS.steps, weight: 10, tz: TZ, dayStartHour: 0 }), at(0)),
    E(ev.habit("screen", { ...HABITS.screen, weight: 0.5, tz: TZ, dayStartHour: 0 }), at(0)),
    E(ev.bind("m1", "steps", SOURCE.HEALTH_CONNECT), at(0)),
    E(ev.bind("m1", "screen", SOURCE.PAUSE), at(0)),
    E(ev.log("steps", "m1", day(0), 5000, SOURCE.HEALTH_CONNECT), at(0)),
    E(ev.log("screen", "m1", day(0), 60, SOURCE.PAUSE), at(0)),
  ]);
  assert.equal(scoreOf(plain, 0).pct, scoreOf(rigged, 0).pct);
});

test("category weights are the ones the group agreed", () => {
  assert.equal(CATEGORY_WEIGHT[CATEGORY.FITNESS], 40);
  assert.equal(CATEGORY_WEIGHT[CATEGORY.DISCIPLINE], 30);
  assert.equal(CATEGORY_WEIGHT[CATEGORY.REST], 15);
  assert.equal(CATEGORY_WEIGHT[CATEGORY.MONEY], 15);
  assert.equal(Object.values(CATEGORY_WEIGHT).reduce((a, b) => a + b, 0), 100);
});

// ===========================================================================
// Over a range, and by category
// ===========================================================================

test("a range averages the days that counted, and says how many that was", () => {
  const s = world(["steps"], [["steps", 0, 10000], ["steps", 1, 5000]]);
  const over = scoreOver(s, "m1", day(0), day(1), addDays);
  assert.equal(over.days, 2);
  assert.equal(over.pct, 75);
});

test("days nobody was asked about are skipped, not counted as zero", () => {
  // A week away must not read as a week of failure.
  const s = world(["steps"], [["steps", 0, 10000]],
    [E(ev.exempt("m1", day(1), day(2), "travel"), at(0))]);
  const over = scoreOver(s, "m1", day(0), day(2), addDays);
  assert.equal(over.days, 1);
  assert.equal(over.pct, 100);
});

test("a category can be scored on its own, for the board's filter", () => {
  const s = world(["steps", "screen"],
    [["steps", 0, 10000], ["steps", 1, 5000], ["screen", 0, 60], ["screen", 1, 60]]);
  assert.equal(categoryOver(s, "m1", day(0), day(1), CATEGORY.FITNESS, addDays).pct, 75);
  assert.equal(categoryOver(s, "m1", day(0), day(1), CATEGORY.DISCIPLINE, addDays).pct, 100);
  // And the category's XP over the same days: what it paid, of what it could have. The sum of
  // the categories' offers is the days' hundreds, so a filtered row's scale adds up to the
  // overall row's.
  const fit = categoryOver(s, "m1", day(0), day(1), CATEGORY.FITNESS, addDays);
  const dis = categoryOver(s, "m1", day(0), day(1), CATEGORY.DISCIPLINE, addDays);
  assert.ok(fit.points <= fit.offered, "never more than was on offer");
  assert.ok(fit.offered > 0 && dis.offered > 0);
  assert.equal(fit.days, 2);
  // A category nobody runs has no score rather than a zero.
  assert.equal(categoryOver(s, "m1", day(0), day(1), CATEGORY.MONEY, addDays).pct, null);
});

test("somebody tracking nothing has no score, which is not the same as zero", () => {
  const s = world([]);
  assert.equal(scoreOf(s, 0).pct, null);
  assert.equal(scoreOf(s, 0).scored, false);
});

// ---------------------------------------------------------------------------
// One ranking, shared by every view — the comparator (rankCompare / tieBreak)
//
// The overall board, the category filter and the "what if" preview each ranked people, and each
// broke ties its own way, so the same standings could read differently depending where you looked.
// These pin the single rule they now all use.
// ---------------------------------------------------------------------------

const rrow = (name, points, pct, streak = 0) => ({ name, points, pct, streak });

test("the board ranks on points, then average, then streak, then name", () => {
  const rows = [
    rrow("Ana", 400, 90, 3),
    rrow("Bo", 500, 70, 0),
    rrow("Cy", 400, 90, 9), // ties Ana on points and average, but a longer streak
    rrow("Di", 400, 95, 1),
  ];
  assert.deepEqual(
    rows.slice().sort(rankCompare).map((r) => r.name),
    ["Bo", "Di", "Cy", "Ana"],
    "most points, then higher average, then longer streak, then name",
  );
});

test("a points-and-average tie is broken by streak — the case the filtered board used to drop", () => {
  // The category filter sorted on points-then-average alone, so two people level there landed in
  // whatever order the array held. rankCompare settles it by streak, then name — the same as the
  // overall board, which is the entire reason there is now one comparator.
  const shorter = rrow("Sam", 300, 80, 2);
  const longer = rrow("Sam", 300, 80, 5);
  assert.ok(rankCompare(shorter, longer) > 0, "the longer streak ranks ahead");
  const zoe = rrow("Zoe", 300, 80, 2);
  const ada = rrow("Ada", 300, 80, 2);
  assert.ok(rankCompare(zoe, ada) > 0 && rankCompare(ada, zoe) < 0, "a total tie is settled by name, the same everywhere");
});

test("a member with no measurable period ranks last, and two of them by name", () => {
  const has = rrow("Has", 0, 0, 0);
  const none = { name: "None", points: 0, pct: null, streak: 0 };
  assert.ok(rankCompare(none, has) > 0 && rankCompare(has, none) < 0, "a null average sorts last");
  const abe = { name: "Abe", points: 0, pct: null, streak: 9 };
  assert.ok(rankCompare(none, abe) > 0, "two null rows fall back to name, not streak");
});

test("tieBreak on its own is streak then name", () => {
  assert.ok(tieBreak({ streak: 5, name: "Z" }, { streak: 1, name: "A" }) < 0, "longer streak first");
  assert.ok(tieBreak({ streak: 1, name: "Ada" }, { streak: 1, name: "Bo" }) < 0, "then name ascending");
});

// ---------------------------------------------------------------------------
// Pricing the Today cards — the invariant that the cards sum to the hero (priceHabits / splitWhole)
//
// The whole screen exists so the numbers add up: three cards under a heading of 47 must total 47,
// not 48. This was computed inline in the card, untested.
// ---------------------------------------------------------------------------

test("apportion rounds parts so they still sum to the whole, by largest remainder", () => {
  // The hero that started this: 47.06 + 19.6 + 16.6 = 83.3 → headline 83, and the parts must too.
  assert.deepEqual(apportion([47.06, 19.6, 16.6], 83), [47, 20, 16], "the .6 and .6 tie, the earlier one wins the last point");
  assert.deepEqual(apportion([47.06, 35.29, 17.65], 100), [47, 35, 18], "shares to the hundred");
  assert.deepEqual(apportion([33.33, 33.33, 33.34], 100), [33, 33, 34]);
  assert.deepEqual(apportion([1.5, 1.5, 1.5], 5), [2, 2, 1], "ties go by position, so every phone agrees");
  assert.deepEqual(apportion([], 10), []);
  assert.deepEqual(apportion([0, 0], 0), [0, 0]);
  for (const [vals, total] of [[[47.06, 19.6, 16.6], 83], [[12.2, 0.4, 87.4], 100], [[0.9, 0.9, 0.9, 0.3], 3]]) {
    assert.equal(apportion(vals, total).reduce((a, b) => a + b, 0), total, "always sums to the total");
  }
});

test("apportion never rounds a part past its cap, and hands the point to one with room", () => {
  // Fitness is full at 46.6 of a 46.6 share; its share rounded DOWN to 46 (Discipline's .7 won the
  // hundredth point), so its points must not round UP to 47 — "47 of 46" is the bug being pinned.
  const shares = [46.6, 35.7, 17.7];
  const offered = apportion(shares, 100);
  assert.deepEqual(offered, [46, 36, 18]);
  const points = apportion([46.6, 20.0, 17.7], 84, offered);
  assert.deepEqual(points, [46, 20, 18], "fitness capped at its 46; the spare point went to rest, which had room");
  assert.ok(points.every((p, i) => p <= offered[i]));
  assert.equal(points.reduce((a, b) => a + b, 0), 84);
  // Every category full: parts equal the caps exactly, whatever the fractions.
  assert.deepEqual(apportion(shares, 100, offered), offered);
});

test("apportion trims from the smallest claims when the floors already exceed the total", () => {
  assert.deepEqual(apportion([2.9, 2.1, 2.0], 5), [2, 2, 1], "7 of floor against a total of 5: the two smallest fractions give one back... in order");
  assert.equal(apportion([2.9, 2.1, 2.0], 5).reduce((a, b) => a + b, 0), 5);
});

test("splitWhole is as even as whole numbers allow, larger first, and always sums to the total", () => {
  assert.deepEqual(splitWhole(48, 2), [24, 24]);
  assert.deepEqual(splitWhole(47, 2), [24, 23], "the leftover point goes to the first, not to rounding");
  assert.deepEqual(splitWhole(10, 3), [4, 3, 3]);
  assert.deepEqual(splitWhole(5, 0), [], "no habits, no split");
  for (const [t, n] of [[47, 2], [100, 3], [7, 4], [0, 3], [5, 5], [1, 4], [83, 6]]) {
    const parts = splitWhole(t, n);
    assert.equal(parts.length, n, `${t}/${n} has n parts`);
    assert.equal(parts.reduce((a, b) => a + b, 0), t, `${t}/${n} sums to the total`);
    for (let i = 1; i < parts.length; i += 1) assert.ok(parts[i - 1] >= parts[i], `${t}/${n} non-increasing`);
  }
});

test("priceHabits: a category's card worths sum to its rounded share, and skip ineligible habits", () => {
  const scored = { categories: [
    { category: CATEGORY.FITNESS, share: 47, habits: [
      { habit: { habitId: "a" }, eligible: true, score: 1 },
      { habit: { habitId: "b" }, eligible: true, score: 0.5 },
      { habit: { habitId: "z" }, eligible: false, score: 1 }, // sat out today — no card
    ] },
  ] };
  const p = priceHabits(scored);
  assert.equal(p.get("a").worth + p.get("b").worth, 47, "the eligible cards sum to the rounded share");
  assert.equal(p.get("z"), undefined, "an ineligible habit is not priced");
  assert.equal(p.get("b").earned, p.get("b").worth * 0.5, "earned is worth × min(1, score)");
});

test("priceHabits pays bonus only in a bonus category, and never for it elsewhere", () => {
  const bonusCat = [...BONUS_CATEGORIES][0];
  const plainCat = Object.values(CATEGORY).find((c) => !BONUS_CATEGORIES.has(c));
  const scored = { categories: [
    { category: bonusCat, share: 40, habits: [{ habit: { habitId: "x" }, eligible: true, score: 1.5 }] },
    { category: plainCat, share: 30, habits: [{ habit: { habitId: "y" }, eligible: true, score: 1.5 }] },
  ] };
  const p = priceHabits(scored);
  assert.equal(p.get("x").worth, 40, "the lone eligible habit takes the whole share");
  assert.equal(p.get("x").earned, 40, "earned caps at the worth (min(1, score))");
  assert.ok(p.get("x").bonus > 0, "over-target in a bonus category earns bonus");
  assert.equal(p.get("y").bonus, 0, "the same over-target earns no bonus outside a bonus category");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ category scoring: " + passed + " tests passed");
