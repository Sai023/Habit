// me.test.mjs — Me (v2): the level line, the three numbers, the weekly line and the runs.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, PERIOD } from "../js/schema.js";
import { lifetime, levelFor } from "../js/levels.js";
import { scoreOver } from "../js/score.js";
import { boardStart } from "../js/season.js";
import { addDays } from "../js/habits.js";
import {
  spell, sinceLine, sinceMonth, shortDate, levelHead, weekTile, streakTile, phoneTile, perfectTile,
  weeklyPoints, weekChart, runsGoing, runText, noticeLine, recentPace,
} from "../js/me.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "m" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });

/**
 * Sam walks from 1 Sep; steps hit every day except Wednesdays. Screen time from 1 Oct: 90 min a
 * day in October, 60 in November. Sleep is opted out by Sam halfway, so it must not show as a run.
 */
function world(today, { screen = true } = {}) {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    E(ev.member("jo", "Jo"), at("2026-09-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-09-01", 6)),
    E(ev.habit("read", { name: "Reading", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.SESSIONS, direction: AT_LEAST, target: 1 }), at("2026-09-01", 6)),
  ];
  if (screen) {
    evs.push(E(ev.habit("screen", { name: "Locked apps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 120 }), at("2026-10-01", 6)));
  }
  for (let d = "2026-09-01"; d < today; d = addDays(d, 1)) {
    const wed = new Date(d + "T12:00:00Z").getUTCDay() === 3;
    evs.push(E(ev.log("steps", "me", d, wed ? 3000 : 12000, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("read", "me", d, 1, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("steps", "jo", d, 8000, SOURCE.MANUAL), at(d)));
    if (screen && d >= "2026-10-01") evs.push(E(ev.log("screen", "me", d, d < "2026-11-01" ? 90 : 60, SOURCE.MANUAL), at(d)));
  }
  return replay(evs);
}
const TODAY = "2026-11-26"; // a Thursday

test("small counts are words, larger ones digits", () => {
  assert.equal(spell(3), "three");
  assert.equal(spell(10), "ten");
  assert.equal(spell(11), "11");
});

test("the header says when you started, with the year only when it is not this one", () => {
  assert.equal(sinceLine("Sam", "2026-09-01", TODAY), "Sam · playing since September");
  assert.equal(sinceLine("Sam", "2025-09-01", TODAY), "Sam · playing since September 2025");
  assert.equal(sinceLine("Sam", "2026-11-24", TODAY), "Sam · joined this week");
  assert.equal(sinceLine("Sam", null, TODAY), "Sam");
  assert.equal(sinceMonth("2025-03-02", TODAY), "March 2025");
  assert.equal(shortDate("2026-09-20"), "20 Sep");
});

test("the level line puts the distance in days at your own pace", () => {
  const life = { ...levelFor(5000), today: 30 };
  const head = levelHead(life, 80);
  assert.equal(head.title, "Level " + life.level + " · " + life.title);
  const days = Math.ceil(life.need / 80);
  assert.ok(head.sub.startsWith(life.need.toLocaleString() + " points to Level " + (life.level + 1)), head.sub);
  assert.ok(head.sub.endsWith(days === 1 ? "about a day at your pace" : "about " + spell(days) + " days at your pace"), head.sub);
  // Today is a faint tip, never more than what is left of the level.
  assert.ok(head.tip > 0 && head.tip <= 100 - head.pct);
});

test("no pace yet: just the distance; at the top, no distance at all", () => {
  const life = { ...levelFor(1000), today: 0 };
  assert.equal(levelHead(life, null).sub, life.need.toLocaleString() + " points to Level " + (life.level + 1));
  const top = levelHead({ ...levelFor(1e9), today: 0 }, 80);
  assert.equal(top.sub, "Legend. The top of the ladder.");
  assert.equal(top.pct, 100);
});

test("this week is the Board's number, compared with last week by the same day", () => {
  const s = world(TODAY);
  const tile = weekTile(s, "me", TODAY);
  const from = boardStart(s, TODAY);
  const mine = Math.round(scoreOver(s, "me", from, TODAY, addDays, TODAY).points);
  const last = Math.round(scoreOver(s, "me", addDays(from, -7), addDays(TODAY, -7), addDays, TODAY).points);
  assert.equal(tile.value, String(mine));
  if (mine === last) assert.equal(tile.sub, "same as last week");
  else assert.equal(tile.sub, (mine > last ? "↑ " : "↓ ") + Math.abs(mine - last) + " on last week");
});

test("on a Monday there is nothing fair to compare, so it states last week's total", () => {
  const monday = "2026-11-23";
  const s = world(monday);
  const tile = weekTile(s, "me", monday);
  const lastWeek = Math.round(scoreOver(s, "me", "2026-11-16", "2026-11-22", addDays, monday).points);
  assert.equal(tile.sub, "last week " + lastWeek);
});

test("the streak tile is the one all-habits streak", () => {
  assert.deepEqual(streakTile(12), { label: "On goal", value: "12", sub: "days running" });
  assert.equal(streakTile(1).sub, "day running");
  assert.equal(streakTile(0).value, "0");
});

test("phone a day: this month against last, in the app's minutes", () => {
  const s = world(TODAY);
  assert.deepEqual(phoneTile(s, "me", TODAY), { label: "Phone a day", value: "1h 00m", sub: "↓ 30m on Oct" });
});

test("early in a month it states last month rather than compare two days with a month", () => {
  const s = world("2026-11-02");
  const tile = phoneTile(s, "me", "2026-11-02");
  assert.equal(tile.value, "1h 30m");
  assert.equal(tile.sub, "in Oct");
});

test("without a screen-time habit there is no phone tile, and 100% days stand in", () => {
  const s = world(TODAY, { screen: false });
  assert.equal(phoneTile(s, "me", TODAY), null);
  const life = lifetime(s, "me", TODAY);
  const t = perfectTile(life);
  assert.equal(t.label, "100% days");
  assert.equal(t.value, String(life.perfectDays));
});

test("the weekly line is whole weeks only: not this one, not the one you joined part-way through", () => {
  const s = world(TODAY);
  const weeks = weeklyPoints(s, "me", TODAY, { weeks: 12, since: "2026-09-01" });
  assert.equal(weeks.length, 11);
  // The week running now (from Monday 23 Nov) is not on it; the last point is the week before.
  assert.equal(weeks[weeks.length - 1].monday, "2026-11-16");
  // Sam joined on Tuesday 1 Sep, so the first whole week starts Monday 7 Sep.
  assert.equal(weeks[0].monday, "2026-09-07");
  const wk = weeks[weeks.length - 1];
  assert.equal(wk.points, Math.round(scoreOver(s, "me", "2026-11-16", "2026-11-22", addDays, TODAY).points));
});

test("the chart starts at zero, labels the end, and needs two weeks to be a line", () => {
  assert.equal(weekChart([{ monday: "2026-11-16", points: 400 }], { width: 350, height: 120 }), null);
  const c = weekChart([
    { monday: "2026-11-02", points: 380 }, { monday: "2026-11-09", points: 455 }, { monday: "2026-11-16", points: 590 },
  ], { width: 350, height: 120 });
  assert.equal(c.ticks[0].value, 0);
  assert.equal(c.ticks[0].y, 120);
  assert.ok(c.max >= 590);
  assert.equal(c.end.label, "590");
  assert.equal(c.xStart, "Nov");
  assert.equal(c.xEnd, "Last week");
  assert.equal(c.weeks[1].name, "Week of 9 Nov");
  // Higher points sit higher on the screen.
  assert.ok(c.points[2][1] < c.points[0][1]);
});

test("runs going: longest first, in each habit's own unit, opted-out habits left off", () => {
  const s = world(TODAY);
  const runs = runsGoing(s, "me", TODAY);
  const names = runs.map((r) => r.name);
  assert.ok(names.includes("Reading"));
  // Steps broke on Wednesday 25 Nov, so its run is a day at most.
  const reading = runs.find((r) => r.name === "Reading");
  assert.equal(runs[0], reading);
  assert.equal(reading.text, runText(reading.run, "day"));
  assert.equal(runText(1, "week"), "1 week");
  assert.equal(runText(4, "month"), "4 months");
});

test("a habit you opted out of is not shown as a run, however long", () => {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.habit("read", { name: "Reading", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.SESSIONS, direction: AT_LEAST, target: 1 }), at("2026-11-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-11-01", 6)),
    E(ev.goal("me", "steps", { active: false }), at("2026-11-01", 7)),
  ];
  // Steps is logged and met every day too, so the opt-out is the only thing keeping it off.
  for (let d = "2026-11-01"; d < TODAY; d = addDays(d, 1)) {
    evs.push(E(ev.log("read", "me", d, 1, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("steps", "me", d, 12000, SOURCE.MANUAL), at(d)));
  }
  const runs = runsGoing(replay(evs), "me", TODAY);
  assert.deepEqual(runs.map((r) => r.name), ["Reading"]);
});

test("the pace is the average of recent scored days, score plus bonus", () => {
  const s = world(TODAY);
  const pace = recentPace(s, "me", TODAY, 14);
  assert.ok(pace > 0 && pace <= 115);
});

test("Me keeps the weekly pattern line, preferring Worth noticing", () => {
  const facts = [
    { title: "Best day", text: "x" },
    { title: "A day to watch", text: "Steps slips on Wednesdays" },
    { title: "Worth noticing", text: "On the 12 days you…" },
  ];
  assert.deepEqual(noticeLine(facts), { title: "Worth noticing", text: "On the 12 days you…" });
  assert.deepEqual(noticeLine(facts.slice(0, 2)), { title: "A day to watch", text: "Steps slips on Wednesdays" });
  assert.equal(noticeLine([]), null);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ me (v2 Me words): " + passed + " tests passed");
