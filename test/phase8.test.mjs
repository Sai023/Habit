// phase8.test.mjs — the v2 Workouts hub and Group layer words.

import assert from "node:assert/strict";
import { replay, addDays } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, PERIOD } from "../js/schema.js";
import { PROGRAMS } from "../js/programs.js";
import { weekStrip, paceLine, hubSub, weeklyTarget, scheduleRows, doneThisWeek, todaySub, bestLines, shortDay } from "../js/workoutv2.js";
import { groupSub, habitRule, habitRows, retiredRows, peopleRows } from "../js/groupv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "w" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
const TODAY = "2026-11-26"; // Thursday
const PROGRAM = PROGRAMS["match-fit"];

function world() {
  seq = 0;
  return replay([
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.member("jo", "Jo"), at("2026-11-01", 6)),
    E(ev.habit("gym", { name: "Workouts", tz: TZ, scored: true, period: PERIOD.WEEK, metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3, aggregate: "sum", source: SOURCE.HEALTH_CONNECT }), at("2026-11-01", 6)),
    E(ev.habit("vape", { name: "Vape puffs", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.PUFFS, direction: AT_MOST, target: 8, source: SOURCE.MANUAL }), at("2026-11-01", 6)),
    E(ev.habit("savings", { name: "Savings", tz: TZ, scored: true, period: PERIOD.MONTH, metric: METRIC.AMOUNT, direction: AT_LEAST, target: 1000, source: SOURCE.MANUAL }), at("2026-11-01", 6)),
    E(ev.habit("urges", { name: "Vape urges", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.PUFFS, direction: AT_MOST, target: 5 }), at("2026-09-01", 6)),
    E(ev.log("urges", "me", "2026-09-02", 3, SOURCE.MANUAL), at("2026-09-02")),
    E(ev.deleteHabit("urges"), at("2026-09-12")),
    E(ev.goal("me", "savings", { active: false }), at("2026-11-02")),
    E(ev.program("me", "match-fit"), at("2026-11-01", 7)),
    // Monday's Push + Core this week, and one last week; a log on the habit for Monday too.
    E(ev.workout("me", "match-fit", "push-core", "2026-11-23", { exercises: [{ id: "pushup", sets: [12, 14, 32] }] }), at("2026-11-23", 19)),
    E(ev.workout("me", "match-fit", "legs-pull", "2026-11-19", { exercises: [] }), at("2026-11-19", 19)),
    E(ev.log("gym", "me", "2026-11-23", 1, SOURCE.MANUAL), at("2026-11-23", 19)),
    E(ev.log("vape", "jo", "2026-11-23", 3, SOURCE.MANUAL), at("2026-11-23", 19)),
  ]);
}

test("the week strip is Monday first, with sessions as the habit counts them", () => {
  const s = world();
  const strip = weekStrip(s, s.habits.get("gym"), "me", TODAY);
  assert.deepEqual(strip.map((d) => d.letter), ["M", "T", "W", "T", "F", "S", "S"]);
  assert.equal(strip[0].done, 1);
  assert.equal(strip[1].done, 0);
  assert.equal(strip[3].isToday, true);
  assert.equal(strip[4].isFuture, true);
});

test("the pace line agrees with the board's whole-number pace", () => {
  const s = world();
  const gym = s.habits.get("gym");
  // Thursday: three a week expects two by tonight.
  assert.equal(paceLine(gym, 1, 3, TODAY), "1 of 3 · 1 behind pace · watch sessions count too");
  assert.equal(paceLine(gym, 2, 3, TODAY, SOURCE.MANUAL), "2 of 3 · on pace");
  assert.equal(paceLine(gym, 3, 3, TODAY, SOURCE.MANUAL), "3 of 3 · done for the week");
  assert.equal(hubSub(3, PERIOD.WEEK, PROGRAM), "3 a week · following " + PROGRAM.name);
});

/** Only a Workouts habit, three a week for the group, plus whatever the test adds. */
function gymWorld(extra, over = {}) {
  seq = 0;
  return replay([
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.habit("gym", { name: "Workouts", tz: TZ, scored: true, period: PERIOD.WEEK, metric: METRIC.SESSIONS, direction: AT_LEAST, target: 3, aggregate: "sum", ...over }), at("2026-11-01", 6)),
    ...extra(),
  ]);
}

test("the hub judges the week on the goal the score does: a mid-week change waits for Monday", () => {
  // A weekly goal is read at the start of its week. The hub read today's, so after raising three
  // to five on a Tuesday it said "3 of 5" about a week the board counted as won.
  const s = gymWorld(() => [
    E(ev.goal("me", "gym", { target: 3 }), at("2026-11-01", 7)),
    E(ev.goal("me", "gym", { target: 5 }), at("2026-11-24", 8)),
  ]);
  const gym = s.habits.get("gym");
  assert.equal(weeklyTarget(s, gym, "me", TODAY), 3, "this week is still judged on three");
  assert.equal(weeklyTarget(s, gym, "me", "2026-11-30"), 5, "and from Monday, five");
});

test("the hub reads a weekly taper where the week ends, as the score does", () => {
  // The taper counts from the day the goal was set, a Wednesday here, so its first step falls
  // inside the next week and the whole of that week is judged on the stepped number.
  const s = gymWorld(
    () => [E(ev.goal("me", "gym", { target: 3 }), at("2026-11-11", 8))],
    { taper: { amount: 1, everyDays: 7 } },
  );
  assert.equal(weeklyTarget(s, s.habits.get("gym"), "me", "2026-11-16"), 4);
});

test("the schedule: each session where it sits this week, rest days in place", () => {
  const s = world();
  const done = doneThisWeek(s, "me", TODAY);
  assert.equal(done.get("push-core"), "2026-11-23");
  assert.equal(done.has("legs-pull"), false); // last week's does not count
  const rows = scheduleRows(PROGRAM, TODAY, done);
  const push = rows.find((r) => r.id === "push-core");
  assert.equal(push.note, "done Mon");
  assert.ok(rows.some((r) => r.rest && r.note === "rest day"));
  // In weekday order.
  const order = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const firsts = rows.map((r) => order.indexOf(r.days.split(" · ")[0]));
  assert.deepEqual(firsts, [...firsts].sort((a, b) => a - b));
});

test("today's card says where the sets come from", () => {
  const s = world();
  const legs = PROGRAM.sessions["legs-pull"];
  assert.equal(todaySub(s, "me", legs, TODAY), legs.exercises.length + " exercises · prefilled from Thu 19 Nov");
  const fresh = replay([E(ev.member("me", "Sam"), at("2026-11-01"))]);
  assert.match(todaySub(fresh, "me", legs, TODAY), /first time through$/);
});

test("personal bests read as a line each, newest first", () => {
  const lines = bestLines([
    { name: "Push-up", unit: "reps", set: { value: 32, day: "2026-11-23" } },
    { name: "Plank", unit: "s", set: { value: 130, day: "2026-10-20" } },
  ]);
  assert.deepEqual(lines[0], { name: "Push-up", value: "32 reps", when: "Mon 23 Nov" });
  assert.equal(lines[1].value, "130s hold");
  assert.equal(shortDay("2026-11-26"), "Thu 26 Nov");
});

test("the group: who and how many, each habit's rule, and whether you are in", () => {
  const s = world();
  assert.equal(groupSub(s), "2 people · 3 habits");
  assert.equal(habitRule(s.habits.get("gym"), SOURCE.HEALTH_CONNECT), "Weekly · at least · counted automatically");
  assert.equal(habitRule(s.habits.get("vape"), SOURCE.MANUAL), "Daily · at most · logged by hand");
  const rows = habitRows(s, "me", TODAY);
  assert.equal(rows.find((r) => r.habitId === "savings").status, "Opted out");
  assert.equal(rows[rows.length - 1].status, "Opted out"); // the ones you are in come first
});

test("retired habits keep their history and say when they left", () => {
  const s = world();
  const r = retiredRows(s);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, "Vape urges");
  assert.equal(r[0].sub, "Retired 12 Sep · history kept");
  assert.ok(r[0].def && r[0].def.metric === METRIC.PUFFS);
});

test("people: you first, then by how much they have logged", () => {
  const rows = peopleRows(world(), "me");
  assert.equal(rows[0].memberId, "me");
  assert.equal(rows[0].isMe, true);
  assert.equal(rows[1].sub, "1 entry");
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ phase 8 (workouts hub, group): " + passed + " tests passed");
