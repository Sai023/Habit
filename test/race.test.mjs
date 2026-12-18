// race.test.mjs — the Board's race and head-to-head.
//
// The race must order people exactly as the board ranks them, show how far each could still reach
// before the week closes, and say plainly whether the leader is catchable. Head-to-head compares
// hit rates only, never values, so it cannot show what someone's sharing setting hides.

import assert from "node:assert/strict";
import { raceLanes, raceHeadline, headToHead, daysAfter } from "../js/race.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const rows = [
  { memberId: "t", name: "Thabo", points: 294, rank: 2 },
  { memberId: "me", name: "You", points: 315, rank: 1 },
  { memberId: "l", name: "Lerato", points: 163, rank: 4 },
  { memberId: "s", name: "Sipho", points: 251, rank: 3 },
];

test("lanes follow the board's own ranking, not a re-sort of their own", () => {
  const race = raceLanes(rows, { daysLeft: 3 });
  assert.deepEqual(race.lanes.map((l) => l.name), ["You", "Thabo", "Sipho", "Lerato"]);
  assert.equal(race.lead, 315);
  assert.equal(race.inPlay, 300);
});

test("each lane says how far it could still reach and whether the leader is catchable", () => {
  const race = raceLanes(rows, { daysLeft: 3 });
  const lerato = race.lanes.find((l) => l.name === "Lerato");
  assert.equal(lerato.reachable, 463);
  assert.equal(lerato.canCatch, true, "463 can still pass 315");
  const late = raceLanes(rows, { daysLeft: 1 });
  assert.equal(late.lanes.find((l) => l.name === "Lerato").canCatch, false, "on Sunday 263 cannot");
});

test("the headline: leading by how much over whom, or how far behind and whether it is still on", () => {
  const race = raceLanes(rows, { daysLeft: 3 });
  assert.deepEqual(raceHeadline(race, "me"), { leading: true, by: 21, chaser: "Thabo", inPlay: 300 });
  const sipho = raceHeadline(race, "s");
  assert.equal(sipho.leading, false);
  assert.equal(sipho.rank, 3);
  assert.equal(sipho.behindLeader, 64);
  assert.equal(sipho.nextUp, "Thabo");
  assert.equal(sipho.toNext, 43);
  assert.equal(sipho.canCatch, true);
  assert.equal(raceHeadline(race, "nobody"), null);
});

test("days after today run to Sunday", () => {
  assert.equal(daysAfter("2026-11-26"), 3, "Thursday leaves Friday, Saturday, Sunday");
  assert.equal(daysAfter("2026-11-29"), 0, "Sunday is the last day");
  assert.equal(daysAfter("2026-11-23"), 6, "Monday");
});

test("head-to-head compares hit rates on habits you both track, and names who is ahead where", () => {
  const mine = { points: 315, perHabit: [
    { habitId: "steps", name: "Steps", ratio: 1 }, { habitId: "gym", name: "Workouts", ratio: 0.5 },
    { habitId: "apps", name: "Locked apps", ratio: 1 }, { habitId: "save", name: "Savings", ratio: 0.35 },
  ] };
  const theirs = { points: 294, perHabit: [
    { habitId: "steps", name: "Steps", ratio: 1 }, { habitId: "gym", name: "Workouts", ratio: 0.67 },
    { habitId: "apps", name: "Locked apps", ratio: 0.7 }, { habitId: "sleep", name: "Sleep", ratio: 1 },
  ] };
  const h = headToHead(mine, theirs);
  assert.equal(h.pairs.length, 3, "only habits you both track");
  assert.deepEqual(h.aheadOn, ["Locked apps"]);
  assert.deepEqual(h.behindOn, ["Workouts"]);
  assert.equal(h.gap, 21);
  assert.ok(h.pairs.every((p) => !("value" in p)), "rates only, never values");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ race (the Board): " + passed + " tests passed");
