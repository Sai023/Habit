// boardv2.test.mjs — the v2 Board: lanes, reach, the headline, and You vs them.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, PERIOD } from "../js/schema.js";
import { leaderboard } from "../js/score.js";
import { boardStart } from "../js/season.js";
import { isoWeek, boardSub, raceBoard, raceTitle, silentNote, versus, weekSub } from "../js/boardv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "b" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
const WED = "2026-09-16";

function world() {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    E(ev.member("jo", "Jo"), at("2026-09-01", 6)),
    E(ev.member("al", "Al"), at("2026-09-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-09-01", 6)),
    E(ev.habit("read", { name: "Reading", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.SESSIONS, direction: AT_LEAST, target: 1 }), at("2026-09-01", 6)),
  ];
  for (const d of ["2026-09-14", "2026-09-15", WED]) {
    evs.push(E(ev.log("steps", "me", d, 12000, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("read", "me", d, 1, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("steps", "jo", d, 6000, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("read", "jo", d, 1, SOURCE.MANUAL), at(d)));
  }
  return replay(evs);
}

test("the week is numbered the ISO way, and Sunday's line says it ends tonight", () => {
  assert.equal(isoWeek("2026-11-26"), 48);
  assert.equal(isoWeek("2026-01-01"), 1);
  assert.equal(isoWeek("2027-01-01"), 53, "2026 has 53 ISO weeks");
  assert.equal(boardSub("2026-11-26"), "Week 48 · ends Sunday");
  assert.equal(boardSub("2026-11-29"), "Week 48 · ends tonight");
});

test("lanes follow the board's own ranking, on a perfect-week scale", () => {
  const s = world();
  const b = raceBoard(s, "me", WED);
  const rows = leaderboard(s, [...s.members.keys()], boardStart(s, WED), WED, WED);
  assert.deepEqual(b.lanes.map((l) => l.memberId), rows.map((r) => r.memberId), "same order as the leaderboard");
  assert.equal(b.scale, 700);
  assert.equal(b.lanes[0].memberId, "me");
  assert.equal(b.lead, b.lanes[0].points);
  assert.ok(b.lanes.every((l) => l.fill >= 0 && l.fill <= 1 && l.reach >= l.fill && l.reach <= 1));
  assert.equal(b.daysLeft, 5, "Wednesday to Sunday");
});

test("what is still possible is each person's own: today's unearned part plus the days after", () => {
  const s = world();
  const b = raceBoard(s, "me", WED);
  const me = b.lanes.find((l) => l.memberId === "me");
  const al = b.lanes.find((l) => l.memberId === "al");
  assert.equal(me.possible, me.points + 0 + 400, "a perfect day already banked leaves nothing of today");
  assert.equal(al.possible, al.points + 100 + 400, "nothing banked today leaves all of it");
  assert.equal(al.canCatch, al.possible >= b.lead);
});

test("the headline leads, trails, levels, or says the week has not begun", () => {
  const lane = (memberId, points, possible, rank, name = memberId) => ({ memberId, name, points, possible, rank, canCatch: false });
  const lead = { daysLeft: 3, lanes: [lane("me", 315, 500, 1, "You"), lane("jo", 294, 594, 2, "Thabo")] };
  assert.deepEqual(raceTitle(lead, "me"), { title: "You lead by 21", sub: "3 days left · Thabo can still pass you" });
  const safe = { daysLeft: 1, lanes: [lane("me", 600, 600, 1), lane("jo", 300, 350, 2, "Thabo")] };
  assert.equal(raceTitle(safe, "me").sub, "Last day · nobody can pass you this week");
  const trail = { daysLeft: 3, lanes: [lane("jo", 315, 600, 1, "Thabo"), { ...lane("me", 294, 594, 2), canCatch: true }] };
  assert.deepEqual(raceTitle(trail, "me"), { title: "You’re 2nd, 21 behind Thabo", sub: "3 days left · first is still within reach" });
  const out = { daysLeft: 1, lanes: [lane("jo", 600, 600, 1, "Thabo"), lane("me", 200, 300, 2)] };
  assert.equal(raceTitle(out, "me").sub, "Last day · first is out of reach this week");
  const level = { daysLeft: 3, lanes: [lane("jo", 300, 600, 1, "Thabo"), lane("me", 300, 600, 2)] };
  assert.equal(raceTitle(level, "me").title, "Level with Thabo");
  const monday = { daysLeft: 7, lanes: [lane("me", 0, 700, 1), lane("jo", 0, 700, 2)] };
  assert.deepEqual(raceTitle(monday, "me"), { title: "Everyone starts level", sub: "7 days left · up to 700 more for you" });
  assert.equal(raceTitle({ daysLeft: 3, lanes: [lane("me", 100, 400, 1)] }, "me").title, "Your week");
});

test("the week sheet's line says the week, the points so far and the rate", () => {
  assert.equal(weekSub({ pct: 79, points: 315, bonusPoints: 0 }, "2026-11-26"), "Week 48 · 315 so far · 79 a day");
  assert.equal(weekSub({ pct: 79, points: 315, bonusPoints: 7 }, "2026-11-26"), "Week 48 · 315 so far +7 · 79 a day");
  assert.equal(weekSub({ pct: null }, "2026-11-26"), "Week 48 · nothing scored yet");
});

test("a silent phone is said only on your own lane, only when it happened", () => {
  assert.equal(silentNote({ lanes: [{ isMe: true, row: { noData: 0 } }] }), null);
  assert.equal(silentNote({ lanes: [{ isMe: false, row: { noData: 3 } }, { isMe: true, row: { noData: 2 } }] }).sub,
    "on 2 goals this week, so those earned nothing.");
});

test("You vs them compares rates habit by habit, clamped to the goal, and says who is ahead", () => {
  const mine = { points: 315, perHabit: [{ habitId: "steps", name: "Steps", ratio: 1.1 }, { habitId: "read", name: "Reading", ratio: 0.5 }, { habitId: "solo", name: "Solo", ratio: 1 }] };
  const theirs = { name: "Thabo", points: 294, perHabit: [{ habitId: "steps", name: "Steps", ratio: 0.7 }, { habitId: "read", name: "Reading", ratio: 0.67 }] };
  const v = versus(mine, theirs);
  assert.equal(v.title, "You vs Thabo");
  assert.equal(v.sub, "This week · you lead by 21");
  assert.deepEqual(v.pairs.map((p) => [p.name, p.mine, p.theirs]), [["Steps", 100, 70], ["Reading", 50, 67]], "only habits you both track; bonus is not compared");
  assert.deepEqual(v.aheadOn, ["Steps"]);
  assert.deepEqual(v.behindOn, ["Reading"]);
  assert.equal(versus({ points: 10, perHabit: [] }, { name: "Al", points: 30, perHabit: [] }).sub, "This week · you’re 20 behind");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ boardv2 (v2 Board): " + passed + " tests passed");
