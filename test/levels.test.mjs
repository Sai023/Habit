// levels.test.mjs — lifetime XP and levels.
//
// The curve is arithmetic and the walk is the engine's own day score, so most of what can go wrong
// is at the edges: the day a level begins, the last level, today not counting, a later joiner not
// being credited with days before they arrived. Each is pinned.

import assert from "node:assert/strict";
import { replay, addDays, isoDayOfWeek } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AGGREGATE, PERIOD } from "../js/schema.js";
import { dayScore, DAY_PACE_FROM } from "../js/score.js";
import {
  LEVEL_MAX, FIRST_GAP, GAP_STEP, TITLES, gapTo, thresholdFor, titleFor, levelFor, lifetime, titleBand, shouldCelebrate,
} from "../js/levels.js";
import { levelNotice } from "../js/notices.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

// ---------------------------------------------------------------------------
// The curve
// ---------------------------------------------------------------------------

test("each level asks 25 more than the last, from 300", () => {
  assert.equal(gapTo(1), 0);
  assert.equal(gapTo(2), FIRST_GAP);
  assert.equal(gapTo(3), FIRST_GAP + GAP_STEP);
  assert.equal(gapTo(100), FIRST_GAP + GAP_STEP * 98);
});

test("thresholds are the running sum of the gaps", () => {
  assert.equal(thresholdFor(1), 0);
  assert.equal(thresholdFor(2), 300);
  assert.equal(thresholdFor(3), 625);
  assert.equal(thresholdFor(10), 3600);
  assert.equal(thresholdFor(100), 150975, "the top, about five years at 85 a day");
  let sum = 0;
  for (let l = 2; l <= LEVEL_MAX; l += 1) { sum += gapTo(l); assert.equal(thresholdFor(l), sum); }
});

test("a level begins ON its threshold, not one past it", () => {
  assert.equal(levelFor(299).level, 1);
  assert.equal(levelFor(300).level, 2);
  assert.equal(levelFor(624).level, 2);
  assert.equal(levelFor(625).level, 3);
});

test("the bar and the sentence agree", () => {
  const l = levelFor(400);
  assert.equal(l.level, 2);
  assert.equal(l.at, 300);
  assert.equal(l.next, 625);
  assert.equal(l.into, 100);
  assert.equal(l.span, 325);
  assert.equal(l.need, 225, "what the screen states: 225 XP to Level 3");
  assert.equal(l.pct, 30, "what the bar draws: 100 of the 325 this level spans");
});

test("the bar starts again at every level", () => {
  assert.equal(levelFor(624).pct, 99, "the day before Level 3");
  assert.equal(levelFor(625).pct, 0, "Level 3 begins with an empty bar");
  assert.equal(levelFor(150975).pct, 100, "the top is full");
});

test("level 100 is the top: full bar, nothing to need, and more XP changes nothing", () => {
  const top = levelFor(150975);
  assert.equal(top.level, 100);
  assert.equal(top.max, true);
  assert.equal(top.next, null);
  assert.equal(top.need, 0);
  assert.equal(top.pct, 100);
  assert.equal(levelFor(999999).level, 100);
});

test("titles change every ten levels and a level between keeps the lower", () => {
  assert.equal(titleFor(1), "Starter");
  assert.equal(titleFor(9), "Starter");
  assert.equal(titleFor(10), "Regular");
  assert.equal(titleFor(19), "Regular");
  assert.equal(titleFor(50), "Relentless");
  assert.equal(titleFor(100), "Legend");
  assert.equal(TITLES.length, 11);
});

test("a band runs from where its title began to where the next begins", () => {
  assert.deepEqual(titleBand(3), { from: 1, name: "Starter", nextName: "Regular", nextAt: 10 });
  assert.deepEqual(titleBand(10), { from: 10, name: "Regular", nextName: "Steady", nextAt: 20 });
  assert.deepEqual(titleBand(19), { from: 10, name: "Regular", nextName: "Steady", nextAt: 20 });
  assert.deepEqual(titleBand(100), { from: 100, name: "Legend", nextName: null, nextAt: null });
});

test("garbage in reads as level 1, not a crash", () => {
  assert.equal(levelFor(null).level, 1);
  assert.equal(levelFor(-50).level, 1);
  assert.equal(levelFor("abc").level, 1);
});

// ---------------------------------------------------------------------------
// The walk
// ---------------------------------------------------------------------------

const TZ = "UTC";
const MON = "2026-03-02";
const day = (n) => addDays(MON, n);
const at = (n, h = 12) => Date.parse(day(n) + "T" + String(h).padStart(2, "0") + ":00:00Z");
let seq = 0;
const E = (spec, ts) => ({ eventId: "l" + ++seq, ts, seq, ...spec });

/** One steps habit, automatic, so an unlogged day is NO_DATA rather than a miss. */
const world = (extra = []) => replay([
  E(ev.meta({ tz: TZ }), at(0)),
  E(ev.member("me", "Me"), at(0)),
  E(ev.habit("steps", {
    name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10000,
    period: PERIOD.DAY, aggregate: AGGREGATE.LAST, source: SOURCE.HEALTH_CONNECT, tz: TZ, dayStartHour: 0,
  }), at(0)),
  E(ev.bind("me", "steps", SOURCE.HEALTH_CONNECT), at(0)),
  ...extra,
]);
const hit = (who, n) => E(ev.log("steps", who, day(n), 10000, SOURCE.HEALTH_CONNECT), at(n, 20));
const half = (who, n) => E(ev.log("steps", who, day(n), 5000, SOURCE.HEALTH_CONNECT), at(n, 20));

test("closed days bank; today rides along separately", () => {
  const s = world([hit("me", 0), hit("me", 1), hit("me", 2), half("me", 3)]);
  const l = lifetime(s, "me", day(3));
  assert.equal(l.banked, 300, "three perfect days");
  assert.equal(l.days, 3);
  assert.equal(l.today, 50, "half a day so far, not yet counted");
  assert.equal(l.level, 2, "300 is exactly level 2 — and it happened overnight");
  assert.equal(l.levelUpToday, false);
});

test("the walk remembers the day whose banking reached the level", () => {
  // Three perfect days: 300 banks with day 2, which is Level 2 on the morning of day 3.
  const s = world([hit("me", 0), hit("me", 1), hit("me", 2), hit("me", 3), hit("me", 4)]);
  assert.equal(lifetime(s, "me", day(3)).reached, day(2));
  assert.equal(lifetime(s, "me", day(5)).reached, day(2), "and it stays that day until the next level");
  assert.equal(lifetime(s, "me", day(1)).reached, null, "Level 1 was never reached");
});

test("the level notice is for the morning after, and the two after that", () => {
  const s = world([hit("me", 0), hit("me", 1), hit("me", 2), hit("me", 3), hit("me", 4), hit("me", 5), hit("me", 6)]);
  // Reached with day 2. The morning of day 3 is the notice; a phone that was off gets two more
  // mornings; then it is old news — the celebration in the app still happens either way.
  const notice = levelNotice(lifetime(s, "me", day(3)), day(3));
  assert.equal(notice.id, "level|2", "one id per level, not per day, so it posts once");
  assert.equal(notice.kind, "level");
  assert.ok(notice.title.startsWith("Level 2 · Starter"), notice.title);
  assert.ok(notice.body.startsWith("Yesterday took you to Level 2."), notice.body);
  assert.ok(notice.body.includes("325 to Level 3"), notice.body);
  assert.ok(levelNotice(lifetime(s, "me", day(5)), day(5)), "still worth saying three mornings on");
  assert.equal(levelNotice(lifetime(s, "me", day(6)), day(6)), null, "and then not");
  assert.equal(levelNotice(lifetime(s, "me", day(2)), day(2)), null, "nothing before it banks");
  assert.equal(levelNotice(lifetime(s, "me", day(1)), day(1)), null, "and nothing for Level 1");
});

test("today alone can be a level-up in waiting", () => {
  const s = world([hit("me", 0), hit("me", 1), hit("me", 2)]);
  // Two closed days = 200. Today is perfect so far: 300 at midnight, which is Level 2.
  const l = lifetime(s, "me", day(2));
  assert.equal(l.banked, 200);
  assert.equal(l.level, 1);
  assert.equal(l.today, 100);
  assert.equal(l.levelUpToday, true);
});

test("an unreported day adds nothing and costs nothing", () => {
  const s = world([hit("me", 0), hit("me", 2)]);
  const l = lifetime(s, "me", day(3));
  assert.equal(l.banked, 200);
  assert.equal(l.days, 2, "the silent day is not a day played");
});

test("a bad day adds zero, never less — XP only goes up", () => {
  const s = world([hit("me", 0), E(ev.log("steps", "me", day(1), 100, SOURCE.HEALTH_CONNECT), at(1, 20))]);
  assert.equal(lifetime(s, "me", day(2)).banked, 101, "1% of a day is still 1 XP");
  assert.equal(lifetime(s, "me", day(2)).banked >= lifetime(s, "me", day(1)).banked, true);
});

test("a later joiner counts from the day they joined, not from the group's first day", () => {
  const s = world([
    hit("me", 0), hit("me", 1), hit("me", 2),
    E(ev.member("late", "Late"), at(2)),
    E(ev.bind("late", "steps", SOURCE.HEALTH_CONNECT), at(2)),
    hit("late", 2), hit("late", 3),
  ]);
  assert.equal(s.members.get("late").since, day(2), "the join day is on the member");
  const l = lifetime(s, "late", day(4));
  assert.equal(l.banked, 200);
  assert.equal(l.since, day(2));
  assert.equal(l.days, 2);
});

test("a rename does not move the join day", () => {
  const s = world([E(ev.member("me", "Renamed"), at(5))]);
  assert.equal(s.members.get("me").name, "Renamed");
  assert.equal(s.members.get("me").since, day(0));
});

test("nobody yet is level 1 with an empty bar, not an error", () => {
  const s = world();
  const l = lifetime(s, "me", day(0));
  assert.equal(l.level, 1);
  assert.equal(l.banked, 0);
  assert.equal(l.into, 0);
  assert.equal(l.need, 300);
});

test("the walk keeps the records: best day, best week, perfect days, the weekday average", () => {
  // Mon–Wed perfect, Thu half, then the next Monday perfect. Two weeks: 300 and 100.
  const s = world([hit("me", 0), hit("me", 1), hit("me", 2), half("me", 3), hit("me", 7)]);
  const l = lifetime(s, "me", day(8));
  assert.equal(l.bestDay.xp, 100);
  assert.equal(l.bestDay.day, day(0), "the first of the equal bests, which is the earliest");
  assert.equal(l.bestWeek.xp, 350);
  assert.equal(l.bestWeek.week, day(0), "keyed by its Monday, which is a day that can be printed");
  assert.equal(l.perfectDays, 4);
  assert.equal(l.weeksPlayed, 2);
  assert.equal(l.weekdays[0].days, 2, "two Mondays");
  assert.equal(l.weekdays[0].xp, 200);
  assert.equal(l.weekdays[3].xp, 50, "the half Thursday");
  assert.equal(l.weekdays[4].days, 0, "no Friday yet");
});

test("the same state answers from cache; a new event answers afresh", () => {
  const s = world([hit("me", 0)]);
  const a = lifetime(s, "me", day(1));
  const b = lifetime(s, "me", day(1));
  assert.equal(a, b, "one object, one walk");
  const s2 = world([hit("me", 0), hit("me", 1)]);
  assert.equal(lifetime(s2, "me", day(2)).banked, 200);
});

// ---------------------------------------------------------------------------
// A short week, either side of the day the banked figures change over
// ---------------------------------------------------------------------------

/** Steps met exactly every day, and one workout of three, on the Monday, in each week from `from`. */
function oneOfThree(from, count, { upTo = count * 7 - 1, joins = 0 } = {}) {
  const on = (n) => addDays(from, n);
  const noon = (n) => Date.parse(on(n) + "T12:00:00Z");
  const base = { aggregate: AGGREGATE.LAST, source: SOURCE.MANUAL, tz: TZ, dayStartHour: 0 };
  const events = [
    E(ev.member("me", "Me"), noon(joins)),
    E(ev.habit("steps", { ...base, name: "Steps", metric: METRIC.STEPS, direction: AT_LEAST, target: 10 }), noon(0)),
    E(ev.habit("gym", {
      ...base, name: "Workouts", metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3,
      period: PERIOD.WEEK, aggregate: AGGREGATE.SUM,
    }), noon(0)),
  ];
  for (let n = 0; n <= upTo; n += 1) {
    events.push(E(ev.log("steps", "me", on(n), 10, SOURCE.MANUAL), noon(n)));
    if (n % 7 === 0) events.push(E(ev.log("gym", "me", on(n), 1, SOURCE.MANUAL, "g" + n), noon(n)));
  }
  return { state: replay(events), on };
}

test("weeks before the changeover keep the XP they banked", () => {
  // One workout of three. The board, judging each day at its own pace, makes 551 of such a week.
  // Lifetime XP judged all seven days at Monday's pace and banked 700, and goes on banking it.
  const { state, on } = oneOfThree(addDays(DAY_PACE_FROM, -7), 1);
  const l = lifetime(state, "me", on(7));
  assert.equal(l.banked, 700);
  assert.equal(l.perfectDays, 7);
});

test("from the changeover, banked XP is the board's days added up", () => {
  const { state, on } = oneOfThree(DAY_PACE_FROM, 1);
  const board = Array.from({ length: 7 }, (_, n) => dayScore(state, "me", on(n), on(7)))
    .reduce((sum, d) => sum + d.pct + d.bonus, 0);
  assert.equal(board, 551);
  const l = lifetime(state, "me", on(7));
  assert.equal(l.banked, board);
  assert.equal(l.perfectDays, 2, "only Monday and Tuesday were on pace");
});

test("a week from before the changeover keeps its figure after the date has passed", () => {
  const { state, on } = oneOfThree(addDays(DAY_PACE_FROM, -7), 2);
  assert.equal(lifetime(state, "me", on(7)).banked, 700, "asked on the day");
  assert.equal(lifetime(state, "me", on(14)).banked, 700 + 551, "and asked a week later");
});

test("today's unbanked XP follows the same rule as the days it will join", () => {
  // Wednesday, one workout in. The pace is two.
  for (const [from, shown] of [[addDays(DAY_PACE_FROM, -7), 100], [DAY_PACE_FROM, 75]]) {
    const { state, on } = oneOfThree(from, 1, { upTo: 2 });
    assert.equal(lifetime(state, "me", on(2)).today, shown);
  }
});

test("somebody who joined mid-week keeps the pace of the day they joined", () => {
  // Joining on a Thursday, that first week was judged at Thursday's pace, two: four days of 75.
  // Pinned to Monday instead, the same four days would suddenly be worth 400.
  const { state, on } = oneOfThree(addDays(DAY_PACE_FROM, -7), 1, { joins: 3 });
  assert.equal(lifetime(state, "me", on(7)).banked, 300);
});

test("the changeover is a Monday, so no week is judged two ways", () => {
  assert.equal(isoDayOfWeek(DAY_PACE_FROM), 1);
});

test("shouldCelebrate: a higher level than last seen, but never the first level a device sees", () => {
  assert.equal(shouldCelebrate(null, 7), false, "a fresh install adopts its level — no seven fanfares");
  assert.equal(shouldCelebrate(6, 7), true, "climbing a level celebrates");
  assert.equal(shouldCelebrate(7, 7), false, "the same level never celebrates twice");
  assert.equal(shouldCelebrate(8, 7), false, "and it is strictly higher, so a step back is silent");
  assert.equal(shouldCelebrate(0, 1), true, "seen 0 is a real starting point, not the null first-sight");
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + f.err.message);
  console.error("✗ levels: " + failures.length + " failed, " + passed + " passed");
  process.exit(1);
}
console.log("✓ levels: " + passed + " tests passed");
