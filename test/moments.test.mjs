// moments.test.mjs — cheers and nudges: the two new event types, their dedup in replay, that they
// never touch a score, and the Moments built from them.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, T, SOURCE, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD, validate } from "../js/schema.js";
import { dayScore } from "../js/score.js";
import { cheersFor, nudged, openMoments, activityMoments, nudgesForMe } from "../js/moments.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "m" + String(++seq).padStart(4, "0"), ts, seq, author: "x", ...spec });
const TODAY = "2026-09-16";

function base(extra = []) {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-01", 6)),
    E(ev.member("jo", "Jo"), at("2026-09-01", 6)),
    E(ev.member("al", "Al"), at("2026-09-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-09-01", 6)),
    E(ev.habit("puffs", { name: "Vape puffs", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.PUFFS, direction: AT_MOST, target: 8, aggregate: AGGREGATE.SUM }), at("2026-09-01", 6)),
    E(ev.log("steps", "jo", TODAY, 12000, SOURCE.MANUAL), at(TODAY, 9)),
    E(ev.log("puffs", "me", TODAY, 0, SOURCE.MANUAL), at(TODAY, 9)),
    E(ev.log("steps", "me", TODAY, 11000, SOURCE.MANUAL), at(TODAY, 9)),
    ...extra,
  ];
  return { events: evs, state: replay(evs) };
}

test("a cheer counts once per person per thing per day, and never to yourself", () => {
  const { state } = base([
    E(ev.cheer("me", "jo", TODAY, "steps"), at(TODAY, 10)),
    E(ev.cheer("me", "jo", TODAY, "steps"), at(TODAY, 11)),
    E(ev.cheer("al", "jo", TODAY, "steps"), at(TODAY, 12)),
    E(ev.cheer("me", "jo", TODAY, "week"), at(TODAY, 12)),
    E(ev.cheer("me", "me", TODAY, "steps"), at(TODAY, 12)),
  ]);
  assert.deepEqual(cheersFor(state, "jo", TODAY, "steps"), { count: 2, from: ["me", "al"] });
  assert.equal(cheersFor(state, "jo", TODAY, "week").count, 1, "a different thing is a different count");
  assert.equal(cheersFor(state, "me", TODAY, "steps").count, 0);
});

test("one nudge per pair per day survives, whoever sends how many", () => {
  const { state } = base([
    E(ev.nudge("me", "jo", TODAY, ["puffs"]), at(TODAY, 10)),
    E(ev.nudge("me", "jo", TODAY, ["puffs"]), at(TODAY, 11)),
    E(ev.nudge("al", "jo", TODAY, ["puffs"]), at(TODAY, 12)),
  ]);
  assert.equal(state.social.filter((s) => s.kind === "nudge").length, 2);
  assert.equal(nudged(state, "me", "jo", TODAY), true);
  assert.equal(nudged(state, "me", "al", TODAY), false);
});

test("a merged identity cheers as one person", () => {
  const { state } = base([
    E(ev.member("me2", "Sam"), at(TODAY, 6)),
    E({ type: T.MEMBER_MERGE, payload: { v: 1, from: "me2", into: "me" } }, at(TODAY, 7)),
    E(ev.cheer("me", "jo", TODAY, "steps"), at(TODAY, 10)),
    E(ev.cheer("me2", "jo", TODAY, "steps"), at(TODAY, 11)),
  ]);
  assert.equal(cheersFor(state, "jo", TODAY, "steps").count, 1);
});

test("malformed cheers and nudges are refused at the door", () => {
  assert.equal(validate(T.CHEER, { memberId: "me", to: "jo", day: TODAY }), true);
  assert.equal(validate(T.CHEER, { memberId: "me", day: TODAY }), false);
  assert.equal(validate(T.CHEER, { memberId: "me", to: "jo", day: "today" }), false);
  assert.equal(validate(T.NUDGE, { memberId: "me", to: "jo", day: TODAY, habitIds: "puffs" }), false);
});

test("cheers and nudges never change anybody's score", () => {
  const plain = base().state;
  const busy = base([
    E(ev.cheer("me", "jo", TODAY, "steps"), at(TODAY, 10)),
    E(ev.nudge("jo", "me", TODAY, ["puffs"]), at(TODAY, 10)),
  ]).state;
  for (const m of ["me", "jo", "al"]) {
    assert.equal(dayScore(busy, m, TODAY, TODAY).pct, dayScore(plain, m, TODAY, TODAY).pct, m);
  }
});

test("open moments list who still has a hand-kept habit waiting, and whether you nudged them", () => {
  const { state } = base([E(ev.nudge("me", "jo", TODAY, ["puffs"]), at(TODAY, 10))]);
  const open = openMoments(state, "me", TODAY);
  const jo = open.find((o) => o.memberId === "jo");
  assert.equal(jo.who, "Jo");
  assert.equal(jo.sub, "vape puffs is still open");
  assert.deepEqual(jo.habitIds, ["puffs"]);
  assert.equal(jo.nudged, true);
  assert.equal(open.find((o) => o.memberId === "me"), undefined, "never yourself");
  assert.equal(open.find((o) => o.memberId === "al").nudged, false);
});

test("activity moments carry their cheers, and yours is marked", () => {
  const b = base([E(ev.cheer("me", "jo", TODAY, "steps"), at(TODAY, 10)), E(ev.cheer("al", "jo", TODAY, "steps"), at(TODAY, 11))]);
  const list = activityMoments({ state: b.state, events: b.events, me: "me", today: TODAY }, 8);
  const jo = list.find((m) => m.memberId === "jo" && m.about === "steps");
  assert.equal(jo.cheers, 2);
  assert.equal(jo.cheered, true);
  assert.equal(jo.canCheer, true);
  const mine = list.find((m) => m.memberId === "me");
  assert.equal(mine.who, "You");
  assert.equal(mine.canCheer, false, "you cannot cheer yourself");
});

test("a nudge shows on your Today only while what it was about is still open", () => {
  const { state } = base([E(ev.nudge("jo", "al", TODAY, ["puffs"]), at(TODAY, 10))]);
  assert.deepEqual(nudgesForMe(state, "al", TODAY, ["puffs"]), { title: "Jo nudged you", sub: "Something you log yourself is still open today." });
  assert.equal(nudgesForMe(state, "al", TODAY, []), null, "logged since: the nudge has done its job");
  assert.equal(nudgesForMe(state, "me", TODAY, ["puffs"]), null);
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ moments (cheer + nudge): " + passed + " tests passed");
