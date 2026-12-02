// awarddetail.test.mjs — what the popup says when you tap a medal, won or not.
//
// Asked for by Sahil: tap an achievement that is earned and a popup explains what it was; then the same
// for the ones not earned yet. The case already drew every medal, but it only ever said "won" or "won ×2",
// and the engine kept a COUNT of crossings and nothing about when. A popup that explains an achievement
// has to say when it happened, so the engine now keeps the days (or periods) too, and the words are built
// from them here, pure. A medal not won says what it takes and how far the run has come instead.
//
// The care is in what it must not say. A habit's own medals use the streak medals' four metals but
// never their names ("Gold" means fifty days of EVERYTHING, and must not also mean sixty days of
// steps), they are never announced to the group, a streak medal that is not held now must not be
// described as if it were, and one the run already holds must never be called unwon.

import assert from "node:assert/strict";
import { replay, addDays, periodKey } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, PERIOD } from "../js/schema.js";
import { majorAwards, habitAwards } from "../js/awards.js";
import {
  whenText, periodWhen, wonText, habitWon, heldTier, streakDetail, habitDetail, STREAK_MATERIALS,
} from "../js/awardsv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "d" + String(++seq).padStart(5, "0"), ts, seq, author: "me", ...spec });

/** One daily steps habit, met every day from [from] up to (not including) [today], except the days in [miss]. */
function world(from, today, miss = []) {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at(from, 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at(from, 6)),
  ];
  for (let d = from; d < today; d = addDays(d, 1)) {
    evs.push(E(ev.log("steps", "me", d, miss.includes(d) ? 2000 : 12000, SOURCE.MANUAL), at(d)));
  }
  return replay(evs);
}

const words = (text) => String(text).split(/\s+/).filter(Boolean).length;
const strings = (d) => [d.eyebrow, d.title, d.head, d.more, d.foot, d.label, ...d.facts.flatMap((f) => [f.label, f.value])];

// ---- the engine keeps when, not only how often ----

test("every crossing of a streak medal is kept, in order, with the day it happened", () => {
  // Twenty-five days met, one missed, then twenty-three more: Bronze and Silver are each won twice.
  const s = world("2026-09-01", "2026-10-20", ["2026-09-26"]);
  const major = majorAwards(s, "me", "2026-10-20");
  const [bronze, silver, gold, diamond] = major;
  assert.deepEqual(bronze.crossings, ["2026-09-07", "2026-10-03"]);
  assert.deepEqual(silver.crossings, ["2026-09-20", "2026-10-16"]);
  assert.deepEqual(gold.crossings, []);
  assert.deepEqual(diamond.crossings, []);
});

test("the count and the last day still say what the crossings say", () => {
  const s = world("2026-09-01", "2026-10-20", ["2026-09-26"]);
  for (const t of majorAwards(s, "me", "2026-10-20")) {
    assert.equal(t.times, t.crossings.length, "times for " + t.name);
    assert.equal(t.last, t.crossings.length ? t.crossings[t.crossings.length - 1] : null, "last for " + t.name);
  }
});

test("a habit's medals keep the period its run reached each number", () => {
  const s = world("2026-10-01", "2026-11-26");
  const [steps] = habitAwards(s, "me", "2026-11-26");
  assert.deepEqual(steps.levels.map((l) => l.crossings), [["2026-10-14"], ["2026-10-30"], [], []]);
  assert.deepEqual(steps.levels.map((l) => l.times), [1, 1, 0, 0]);
});

test("whatever the history, the count of a medal is the number of crossings kept, in order, none in the future", () => {
  // Fifty invented months of misses. The two engines inside awards.js (the all-habits walk and each
  // habit's walk) are asked the same question, and the invariant must hold for both.
  let x = 12345;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  for (let round = 0; round < 30; round += 1) {
    const from = "2026-08-01";
    const today = "2026-11-20";
    const miss = [];
    for (let d = from; d < today; d = addDays(d, 1)) if (rnd() < 0.04) miss.push(d);
    const s = world(from, today, miss);
    const all = majorAwards(s, "me", today);
    const per = habitAwards(s, "me", today).flatMap((h) => h.levels);
    for (const t of [...all, ...per]) {
      assert.equal(t.times, t.crossings.length, "round " + round + ", at " + t.at);
      assert.deepEqual([...t.crossings].sort(), t.crossings, "ascending, round " + round);
      assert.ok(t.crossings.every((c) => c <= today), "none after today, round " + round);
    }
  }
});

// ---- dates, said once, the same way ----

test("a day is said the way Me says it, with the year only when it is not this one", () => {
  assert.equal(whenText("2026-10-14", "2026-12-02"), "14 Oct");
  assert.equal(whenText("2026-01-02", "2026-12-02"), "2 Jan");
  assert.equal(whenText("2025-12-30", "2026-12-02"), "30 Dec 2025");
});

test("a weekly or monthly habit's win is named by its week or month", () => {
  const week = periodKey("2026-10-14", PERIOD.WEEK);
  assert.equal(periodWhen(week, PERIOD.WEEK, 1, "2026-12-02"), "week of 12 Oct");
  assert.equal(periodWhen(periodKey("2025-12-30", PERIOD.WEEK), PERIOD.WEEK, 1, "2026-12-02"), "week of 29 Dec 2025");
  assert.equal(periodWhen("2026-10", PERIOD.MONTH, 1, "2026-12-02"), "October");
  assert.equal(periodWhen("2025-10", PERIOD.MONTH, 1, "2026-12-02"), "October 2025");
  assert.equal(periodWhen("2026-10-14", PERIOD.DAY, 1, "2026-12-02"), "14 Oct");
});

test("wins are listed: one, two, then a count with the latest", () => {
  assert.equal(wonText([]), null);
  assert.equal(wonText(["14 Oct"]), "14 Oct");
  assert.equal(wonText(["2 Sep", "14 Oct"]), "2 Sep and 14 Oct");
  assert.equal(wonText(["2 Sep", "3 Oct", "14 Nov"]), "3 times, latest 14 Nov");
  assert.equal(wonText(["week of 12 Oct"]), "Week of 12 Oct", "a value starts with a capital");
});

test("a habit's wins read naturally in its own cadence, however many there are", () => {
  const w1 = periodKey("2026-10-14", PERIOD.WEEK);
  const w2 = periodKey("2026-11-25", PERIOD.WEEK);
  const w3 = periodKey("2026-11-30", PERIOD.WEEK);
  assert.equal(habitWon([], PERIOD.WEEK, 1, "2026-12-02"), null);
  assert.equal(habitWon([w1], PERIOD.WEEK, 1, "2026-12-02"), "Week of 12 Oct");
  assert.equal(habitWon([w1, w2], PERIOD.WEEK, 1, "2026-12-02"), "Weeks of 12 Oct and 23 Nov", "the noun once, not twice");
  assert.equal(habitWon([w1, w2, w3], PERIOD.WEEK, 1, "2026-12-02"), "3 times, latest week of 30 Nov");
  assert.equal(habitWon(["2026-10", "2026-11"], PERIOD.MONTH, 1, "2026-12-02"), "October and November");
  assert.equal(habitWon(["2026-10-14", "2026-11-14"], PERIOD.DAY, 1, "2026-12-02"), "14 Oct and 14 Nov");
  assert.equal(habitWon(["2025-12-30"], PERIOD.DAY, 1, "2026-12-02"), "30 Dec 2025");
});

// ---- the medal you hold ----

test("the medal held is the highest one the run has reached", () => {
  const major = [{ at: 7, name: "Bronze" }, { at: 20, name: "Silver" }, { at: 50, name: "Gold" }, { at: 100, name: "Diamond" }];
  assert.equal(heldTier(major, 0), null);
  assert.equal(heldTier(major, 6), null);
  assert.equal(heldTier(major, 7).name, "Bronze");
  assert.equal(heldTier(major, 31).name, "Silver");
  assert.equal(heldTier(major, 400).name, "Diamond");
  assert.equal(heldTier([], 31), null);
});

// ---- the popup for a streak medal ----

const TIER = (at, name, crossings) => ({ at, name, times: crossings.length, last: crossings.length ? crossings[crossings.length - 1] : null, crossings });

test("a streak medal says what it was, when it was won, and that it is held", () => {
  const d = streakDetail(TIER(20, "Silver", ["2026-11-20"]), { streak: 31, today: "2026-12-02" });
  assert.deepEqual(d, {
    kind: "streak", earned: true, material: "silver", emblem: "flame", plaque: 20, frac: null,
    eyebrow: "Every habit on goal",
    title: "Silver",
    head: "Twenty days with every habit on goal.",
    more: "Three weeks where nothing slipped. That is not luck any more.",
    facts: [{ label: "Won", value: "20 Nov" }, { label: "Right now", value: "Held · day 31" }],
    foot: "Streak medals are announced to the group.",
    label: "Silver medal",
  });
});

test("each of the four says its own words, in its own metal", () => {
  const rows = [[7, "Bronze", "bronze", "Seven days"], [20, "Silver", "silver", "Twenty days"], [50, "Gold", "gold", "Fifty days"], [100, "Diamond", "diamond", "One hundred days"]];
  for (const [n, name, material, said] of rows) {
    const d = streakDetail(TIER(n, name, ["2026-10-03"]), { streak: 0, today: "2026-12-02" });
    assert.equal(d.material, material);
    assert.equal(d.plaque, n);
    assert.equal(d.title, name);
    assert.ok(d.head.startsWith(said), name + ": " + d.head);
    assert.ok(d.head.endsWith("with every habit on goal."), name);
  }
  assert.deepEqual(STREAK_MATERIALS, ["bronze", "silver", "gold", "diamond"]);
});

test("a medal won twice says both days, and one won three times says how many and the latest", () => {
  const twice = streakDetail(TIER(7, "Bronze", ["2026-09-07", "2026-10-03"]), { streak: 0, today: "2026-12-02" });
  assert.equal(twice.facts[0].value, "7 Sep and 3 Oct");
  const thrice = streakDetail(TIER(7, "Bronze", ["2026-09-07", "2026-10-03", "2026-11-10"]), { streak: 0, today: "2026-12-02" });
  assert.equal(thrice.facts[0].value, "3 times, latest 10 Nov");
});

test("a win from an earlier year says the year", () => {
  const d = streakDetail(TIER(7, "Bronze", ["2025-12-30"]), { streak: 0, today: "2026-12-02" });
  assert.equal(d.facts[0].value, "30 Dec 2025");
});

test("where the run stands now is said plainly, whichever of the three it is", () => {
  const t = TIER(20, "Silver", ["2026-10-03"]);
  const now = (streak) => streakDetail(t, { streak, today: "2026-12-02" }).facts[1].value;
  assert.equal(now(31), "Held · day 31");
  assert.equal(now(20), "Held · day 20", "reaching it is holding it");
  assert.equal(now(4), "Earning it again · 4 of 20");
  assert.equal(now(0), "No run going");
  assert.equal(now(undefined), "No run going");
});

test("a medal held but with no crossing on record is not given an invented date", () => {
  // A run older than the walk's horizon: it is held, and nothing recorded the day it was won.
  const d = streakDetail(TIER(50, "Gold", []), { streak: 61, today: "2026-12-02" });
  assert.equal(d.facts[0].value, "With your current run");
  assert.equal(d.facts[1].value, "Held · day 61");
});

test("a tier it has no words for still reads properly", () => {
  const d = streakDetail({ at: 30, name: "Platinum", earned: "A month", crossings: ["2026-10-30"], times: 1 }, { streak: 0, today: "2026-12-02" });
  assert.equal(d.head, "A month with every habit on goal.");
  assert.equal(d.more, "");
  assert.equal(d.material, "bronze", "falls back to the first metal rather than nothing");
});

// ---- the popup for a habit's own medal ----

const habit = (over = {}) => ({
  habitId: "steps", name: "Steps", period: PERIOD.DAY, streak: 56,
  levels: [
    { at: 14, level: 1, span: "a fortnight", times: 1, crossings: ["2026-10-14"] },
    { at: 30, level: 2, span: "a month", times: 1, crossings: ["2026-10-30"] },
    { at: 60, level: 3, span: "two months", times: 0, crossings: [] },
    { at: 120, level: 4, span: "four months", times: 0, crossings: [] },
  ],
  ...over,
});

test("a habit's medal says which habit, which of its four, and what it took", () => {
  const d = habitDetail(habit(), 1, { habitId: "steps", metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.deepEqual(d, {
    kind: "habit", earned: true, material: "silver", emblem: "steps", plaque: null, frac: null,
    eyebrow: "Steps · medal 2 of 4",
    title: "A month",
    head: "30 days in a row on goal for Steps.",
    more: "Rest days and travel don’t break a run.",
    facts: [{ label: "Won", value: "30 Oct" }, { label: "Current run", value: "56 days" }],
    foot: "A habit’s own medals are never announced.",
    label: "Steps, 30 days medal",
  });
});

/** A habit in [period] whose four medals are all won, or none, with a short run that has reached none of them. */
function habitIn(period, won) {
  const at = { day: [14, 30, 60, 120], week: [4, 12, 26, 52], month: [3, 6, 12, 24] }[period];
  const span = ["a fortnight", "a month", "two months", "four months"];
  const key = period === PERIOD.WEEK ? periodKey("2026-10-14", PERIOD.WEEK) : period === PERIOD.MONTH ? "2026-10" : "2026-10-14";
  return habit({ period, streak: 2, levels: at.map((n, i) => ({ at: n, level: i + 1, span: span[i], times: won ? 1 : 0, crossings: won ? [key] : [] })) });
}

test("a habit's medal never takes a streak medal's name, in any word on it, won or not", () => {
  for (const won of [true, false]) {
    for (const period of [PERIOD.DAY, PERIOD.WEEK, PERIOD.MONTH]) {
      const h = habitIn(period, won);
      for (let i = 0; i < 4; i += 1) {
        const d = habitDetail(h, i, { habitId: "steps", metric: METRIC.STEPS }, { today: "2026-12-02" });
        assert.equal(d.earned, won);
        for (const s of strings(d)) assert.doesNotMatch(s, /bronze|silver|gold|diamond|prism|slate/i, period + " level " + (i + 1) + ": " + s);
        assert.equal(d.material, STREAK_MATERIALS[i], "the metal is the picture, not the name");
      }
    }
  }
});

test("it is never said to have been announced, and the streak medal's words are not borrowed", () => {
  const h = habitDetail(habit(), 0, { metric: METRIC.STEPS }, { today: "2026-12-02" });
  const s = streakDetail(TIER(7, "Bronze", ["2026-10-03"]), { streak: 0, today: "2026-12-02" });
  assert.match(h.foot, /never announced/);
  assert.notEqual(h.foot, s.foot);
  assert.doesNotMatch(h.head + h.more + h.foot, /every habit on goal|the group is told|announced to the group/i);
});

test("a weekly or monthly habit counts in its own unit and names its week or month", () => {
  const week = periodKey("2026-10-14", PERIOD.WEEK);
  const weekly = habit({
    name: "Workouts", period: PERIOD.WEEK, streak: 13,
    levels: [
      { at: 4, level: 1, span: "a month", times: 1, crossings: [week] },
      { at: 12, level: 2, span: "three months", times: 1, crossings: [periodKey("2026-11-25", PERIOD.WEEK)] },
      { at: 26, level: 3, span: "half a year", times: 0, crossings: [] },
      { at: 52, level: 4, span: "a year", times: 0, crossings: [] },
    ],
  });
  const a = habitDetail(weekly, 0, { metric: METRIC.SESSIONS }, { today: "2026-12-02" });
  assert.equal(a.head, "4 weeks in a row on goal for Workouts.");
  assert.equal(a.facts[0].value, "Week of 12 Oct");
  weekly.levels[0].crossings = [week, periodKey("2026-11-25", PERIOD.WEEK)];
  assert.equal(habitDetail(weekly, 0, { metric: METRIC.SESSIONS }, { today: "2026-12-02" }).facts[0].value, "Weeks of 12 Oct and 23 Nov");
  weekly.levels[0].crossings = [week];
  assert.equal(a.facts[1].value, "13 weeks");
  assert.equal(a.emblem, "workouts");
  const b = habitDetail(weekly, 1, { metric: METRIC.SESSIONS }, { today: "2026-12-02" });
  assert.equal(b.title, "Three months");
  assert.equal(b.facts[0].value, "Week of 23 Nov");

  const monthly = habit({
    name: "Savings", period: PERIOD.MONTH, streak: 3,
    levels: [
      { at: 3, level: 1, span: "three months", times: 1, crossings: ["2026-10"] },
      { at: 6, level: 2, span: "half a year", times: 0, crossings: [] },
      { at: 12, level: 3, span: "a year", times: 0, crossings: [] },
      { at: 24, level: 4, span: "two years", times: 0, crossings: [] },
    ],
  });
  const c = habitDetail(monthly, 0, { metric: METRIC.AMOUNT }, { today: "2026-12-02" });
  assert.equal(c.head, "3 months in a row on goal for Savings.");
  assert.equal(c.facts[0].value, "October");
  assert.equal(c.facts[1].value, "3 months");
  assert.equal(habitDetail(monthly, 0, { metric: METRIC.AMOUNT }, { today: "2026-12-02" }).label, "Savings, 3 months medal");
});

test("a habit with no run going says so", () => {
  const d = habitDetail(habit({ streak: 0 }), 0, { metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.equal(d.facts[1].value, "None going");
});

test("a habit won more than once says so the same way a streak medal does", () => {
  const h = habit();
  h.levels[0].crossings = ["2026-09-14", "2026-10-14"];
  h.levels[0].times = 2;
  assert.equal(habitDetail(h, 0, { metric: METRIC.STEPS }, { today: "2026-12-02" }).facts[0].value, "14 Sep and 14 Oct");
  h.levels[0].crossings.push("2026-11-14");
  assert.equal(habitDetail(h, 0, { metric: METRIC.STEPS }, { today: "2026-12-02" }).facts[0].value, "3 times, latest 14 Nov");
});

test("a habit named at length does not break the popup's first line", () => {
  const long = "Something I do before breakfast and again before bed, every single day";
  const d = habitDetail(habit({ name: long }), 0, { metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.ok(d.eyebrow.startsWith(long), "the name is whole; the screen wraps it");
  assert.equal(d.head, "14 days in a row on goal for " + long + ".");
});

// ---- a medal not won yet: what it takes, and how far you are ----

test("a streak medal not won yet says what it takes and how far the run has come", () => {
  const d = streakDetail(TIER(50, "Gold", []), { streak: 31, today: "2026-12-02" });
  assert.deepEqual(d, {
    kind: "streak", earned: false, material: "gold", emblem: "flame", plaque: 50, frac: 31 / 50,
    eyebrow: "Every habit on goal",
    title: "Gold",
    head: "Win it with 50 days of every habit on goal.",
    more: "Every category, every day, in a row.",
    facts: [{ label: "Won", value: "Not yet" }, { label: "Right now", value: "31 of 50 · 19 to go" }],
    foot: "Streak medals are announced to the group.",
    label: "Gold medal, not won yet",
  });
});

test("each of the four says its own number, and the distance to it", () => {
  for (const [n, name, material] of [[7, "Bronze", "bronze"], [20, "Silver", "silver"], [50, "Gold", "gold"], [100, "Diamond", "diamond"]]) {
    const d = streakDetail(TIER(n, name, []), { streak: 3, today: "2026-12-02" });
    assert.equal(d.earned, false, name);
    assert.equal(d.material, material);
    assert.equal(d.plaque, n);
    assert.equal(d.head, "Win it with " + n + " days of every habit on goal.");
    assert.equal(d.facts[0].value, "Not yet");
    assert.equal(d.facts[1].value, "3 of " + n + " · " + (n - 3) + " to go");
    assert.equal(d.label, name + " medal, not won yet");
  }
});

test("only the medal the run is walking towards wears the ring", () => {
  const frac = (n, name, streak) => streakDetail(TIER(n, name, []), { streak, today: "2026-12-02" }).frac;
  assert.equal(frac(50, "Gold", 31), 31 / 50, "the next one");
  assert.equal(frac(100, "Diamond", 31), null, "one further on has none");
  assert.equal(frac(7, "Bronze", 4), 4 / 7);
  assert.equal(frac(7, "Bronze", 0), 0, "with no run the next still has its empty ring");
  assert.equal(frac(20, "Silver", 0), null);
});

test("with no run going it says so, rather than 0 of something", () => {
  for (const streak of [0, undefined, null]) {
    const d = streakDetail(TIER(7, "Bronze", []), { streak, today: "2026-12-02" });
    assert.equal(d.facts[1].value, "No run going");
  }
});

test("a medal that was won, or that the run already holds, is never described as unwon", () => {
  assert.equal(streakDetail(TIER(7, "Bronze", ["2026-10-03"]), { streak: 0, today: "2026-12-02" }).earned, true, "won before");
  assert.equal(streakDetail(TIER(50, "Gold", []), { streak: 61, today: "2026-12-02" }).earned, true, "held, with no crossing on record");
  assert.equal(streakDetail(TIER(50, "Gold", []), { streak: 49, today: "2026-12-02" }).earned, false, "a day short");
});

test("a habit's medal not won yet says what it takes, in its own unit, and how far the run is", () => {
  const d = habitDetail(habit(), 2, { habitId: "steps", metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.deepEqual(d, {
    kind: "habit", earned: false, material: "gold", emblem: "steps", plaque: null, frac: 56 / 60,
    eyebrow: "Steps · medal 3 of 4",
    title: "Two months",
    head: "Win it with 60 days in a row on goal for Steps.",
    more: "Rest days and travel don’t break a run.",
    facts: [{ label: "Won", value: "Not yet" }, { label: "Current run", value: "56 of 60 · 4 to go" }],
    foot: "A habit’s own medals are never announced.",
    label: "Steps, 60 days medal, not won yet",
  });
});

test("only a habit's next medal wears the ring, and a habit with no run says so", () => {
  const h = habit();
  assert.equal(habitDetail(h, 2, { metric: METRIC.STEPS }, { today: "2026-12-02" }).frac, 56 / 60);
  assert.equal(habitDetail(h, 3, { metric: METRIC.STEPS }, { today: "2026-12-02" }).frac, null);
  const none = habitIn(PERIOD.DAY, false);
  none.streak = 0;
  const d = habitDetail(none, 0, { metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.equal(d.facts[1].value, "None going");
  assert.equal(d.frac, 0, "the next one still has its empty ring");
  assert.equal(habitDetail(none, 1, { metric: METRIC.STEPS }, { today: "2026-12-02" }).frac, null);
});

test("an unwon weekly or monthly medal counts in that unit", () => {
  const weekly = habitIn(PERIOD.WEEK, false);
  weekly.name = "Workouts";
  weekly.streak = 3;
  const a = habitDetail(weekly, 0, { metric: METRIC.SESSIONS }, { today: "2026-12-02" });
  assert.equal(a.head, "Win it with 4 weeks in a row on goal for Workouts.");
  assert.equal(a.facts[1].value, "3 of 4 · 1 to go");
  assert.equal(a.label, "Workouts, 4 weeks medal, not won yet");
  const monthly = habitIn(PERIOD.MONTH, false);
  monthly.name = "Savings";
  monthly.streak = 1;
  const b = habitDetail(monthly, 0, { metric: METRIC.AMOUNT }, { today: "2026-12-02" });
  assert.equal(b.head, "Win it with 3 months in a row on goal for Savings.");
  assert.equal(b.facts[1].value, "1 of 3 · 2 to go");
});

test("a habit's medal already reached, with no crossing on record, is not called unwon or given a date", () => {
  const h = habit({ streak: 70 });
  h.levels[2].crossings = [];
  h.levels[2].times = 0;
  const d = habitDetail(h, 2, { metric: METRIC.STEPS }, { today: "2026-12-02" });
  assert.equal(d.earned, true);
  assert.equal(d.facts[0].value, "With your current run");
});

// ---- how much it says ----

test("every popup says little: a short title, one sentence each, short facts", () => {
  const all = [];
  for (const crossings of [["2026-09-07", "2026-10-03"], []]) {
    for (const [n, name] of [[7, "Bronze"], [20, "Silver"], [50, "Gold"], [100, "Diamond"]]) {
      all.push(streakDetail(TIER(n, name, crossings), { streak: 4, today: "2026-12-02" }));
    }
  }
  for (const won of [true, false]) {
    for (const period of [PERIOD.DAY, PERIOD.WEEK, PERIOD.MONTH]) {
      const h = habitIn(period, won);
      for (let i = 0; i < 4; i += 1) all.push(habitDetail(h, i, { metric: METRIC.STEPS }, { today: "2026-12-02" }));
    }
  }
  for (const d of all) {
    assert.ok(words(d.title) <= 3, "title: " + d.title);
    assert.ok(words(d.head) <= 14, "head: " + d.head);
    assert.ok(words(d.more) <= 12, "more: " + d.more);
    assert.ok(words(d.foot) <= 8, "foot: " + d.foot);
    assert.equal(d.facts.length, 2);
    for (const f of d.facts) {
      assert.ok(f.value.length <= 34, "fact: " + f.value);
      assert.ok(f.label.length <= 12, "label: " + f.label);
    }
    for (const s of strings(d)) assert.doesNotMatch(s, /undefined|NaN|null|\[object/, "a hole in the words: " + s);
  }
});

test("building the words leaves the engine's answer alone", () => {
  const tier = Object.freeze({ ...TIER(20, "Silver", ["2026-10-03"]), crossings: Object.freeze(["2026-10-03"]) });
  streakDetail(tier, { streak: 4, today: "2026-12-02" });
  const h = habit();
  h.levels.forEach(Object.freeze);
  Object.freeze(h.levels);
  Object.freeze(h);
  habitDetail(h, 1, { metric: METRIC.STEPS }, { today: "2026-12-02" });
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ award popup (what a medal says: when it was won, or what it takes): " + passed + " tests passed");
