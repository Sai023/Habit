// achievements-open.test.mjs — achievement behaviours found by testing that are NOT fixed, because
// each one is a rule that somebody has to decide, not a defect with one right answer.
//
// Each test states the behaviour the app's own comments promise, and is expected to FAIL today. The
// file stays green while they fail and says so; the day one of them passes it goes red with
// "fixed", so it is moved into achievements-audit.test.mjs as an ordinary test and not forgotten.
//
//   1. A day with a limit counts toward the streak, and the medals, before it has closed. A vape or
//      screen-time day can be on goal at ten in the morning and over it by nine at night, so a medal
//      can appear and vanish within a day. XP already waits for a day to close (levels.js); the
//      streak does not.
//   2. Deleting a habit re-scores every day before it. The streak, a past day's score and lifetime XP
//      all change by themselves, so retiring the habit you keep failing writes medals into history.
//   3. A late entry for a closed day can lower lifetime XP, which is meant to only go up.

import assert from "node:assert/strict";
import { replay, addDays } from "../js/habits.js";
import { ev, METRIC, SOURCE, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import { onGoalStreak } from "../js/summary.js";
import { majorAwards } from "../js/awards.js";
import { dayScore } from "../js/score.js";
import { lifetime } from "../js/levels.js";

let passed = 0;
const stillOpen = [];
const failures = [];
/** The behaviour is wanted but not yet true: failing is the expected state. Passing is news. */
function knownIssue(name, fn) {
  try { fn(); } catch (err) {
    // Only the wanted behaviour being absent counts as known. A crash in the test itself is a real failure.
    if (err && err.code === "ERR_ASSERTION") { stillOpen.push(name); passed += 1; return; }
    failures.push({ name, err });
    return;
  }
  failures.push({ name, err: new Error("fixed: this known issue now passes, so make it an ordinary test") });
}

const TZ = "Africa/Johannesburg";
const START = "2026-09-01";
const D = (n) => addDays(START, n);
const at = (d, hour = 18) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, hour - 2); };

function world(logs, { limit = 5, source = SOURCE.PAUSE, drop = false } = {}) {
  let seq = 0;
  const E = (e, d = START, hour = 7) => ({ eventId: "o" + String(++seq).padStart(5, "0"), ts: at(d, hour) + seq, seq, author: "me", ...e });
  const events = [
    E(ev.member("me", "Me")),
    E(ev.habit("steps", { name: "Steps", tz: TZ, dayStartHour: 4, scored: true, period: PERIOD.DAY, direction: AT_LEAST, target: 1000, aggregate: AGGREGATE.LAST, source: SOURCE.HEALTH_CONNECT, metric: METRIC.STEPS })),
    E(ev.bind("me", "steps", SOURCE.HEALTH_CONNECT)),
    E(ev.habit("vape", { name: "Vape", tz: TZ, dayStartHour: 4, scored: true, period: PERIOD.DAY, direction: AT_MOST, target: limit, aggregate: AGGREGATE.SUM, source, metric: METRIC.PUFFS })),
    E(ev.bind("me", "vape", source)),
  ];
  for (const l of logs) events.push(E(ev.log(l.habit, "me", l.day, l.value, l.source, l.externalId), l.day, 18));
  if (drop) events.push(E(ev.deleteHabit("vape"), D(40), 9));
  return replay(events);
}
const steps = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ habit: "steps", day: D(from + i), value: 2000, source: SOURCE.HEALTH_CONNECT }));
const clean = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ habit: "vape", day: D(from + i), value: 0, source: SOURCE.PAUSE, externalId: "c" + (from + i) }));

knownIssue("a day with a limit does not count toward the streak, or win a medal, until it has closed", () => {
  // Six clean days, then today: steps done and one urge resisted by ten in the morning.
  const morning = world([...steps(0, 6), ...clean(0, 6)]);
  assert.equal(onGoalStreak(morning, "me", D(6)), 6, "today is not over, so it is not yet the seventh day");
  assert.equal(majorAwards(morning, "me", D(6))[0].times, 0, "and Bronze is not won until the day has closed");
});

knownIssue("deleting a habit does not re-score the days before it was deleted", () => {
  const logs = [...steps(0, 11)];
  for (let n = 0; n <= 11; n += 1) logs.push({ habit: "vape", day: D(n), value: n === 3 || n === 10 ? 20 : 2, source: SOURCE.MANUAL, externalId: "v" + n });
  const keeping = world(logs, { source: SOURCE.MANUAL });
  const deleted = world(logs, { source: SOURCE.MANUAL, drop: true });
  assert.equal(onGoalStreak(deleted, "me", D(11)), onGoalStreak(keeping, "me", D(11)), "the streak");
  assert.equal(dayScore(deleted, "me", D(3), D(11)).pct, dayScore(keeping, "me", D(3), D(11)).pct, "a past day");
});

knownIssue("a late entry for a closed day cannot take lifetime XP back", () => {
  const logs = [...steps(0, 6)];
  for (let n = 0; n <= 6; n += 1) logs.push({ habit: "vape", day: D(n), value: 1, source: SOURCE.MANUAL, externalId: "v" + n });
  const before = lifetime(world(logs, { source: SOURCE.MANUAL }), "me", D(7)).banked;
  const after = lifetime(world([...logs, { habit: "vape", day: D(6), value: 30, source: SOURCE.MANUAL, externalId: "late" }], { source: SOURCE.MANUAL }), "me", D(7)).banked;
  assert.ok(after >= before, "XP only goes up: " + before + " then " + after);
});

if (failures.length) {
  for (const { name, err } of failures) console.error("\n✗ " + name + "\n  " + err.message);
  console.error("\n" + failures.length + " now fixed\n");
  process.exit(1);
}
console.log("✓ achievements open issues: " + stillOpen.length + " known and still open (decisions needed):");
for (const name of stillOpen) console.log("    · " + name);
