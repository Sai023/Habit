// v2gaps.test.mjs — the v2 screens that came after the first layers: the shared-habit editor and
// the live workout.

import assert from "node:assert/strict";
import { METRIC, AT_LEAST, AT_MOST, PERIOD } from "../js/schema.js";
import { PROGRAMS } from "../js/programs.js";
import { aimLabel, oftenLabel, startingLabel, countsUnder, daysNote } from "../js/editorv2.js";
import { nextSet, canSkip, sessionSub, setName, unitWords, amount, lastTimeLine, exerciseRows, setToOpen } from "../js/sessionv2.js";
import { trainingStats, trainingNotes, trainingHint, programCard } from "../js/workoutv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const CIRCUIT = PROGRAMS["match-fit"].sessions.circuit;
const PUSH = PROGRAMS["match-fit"].sessions["push-core"];

/** Bank sets in the order the screen offers them, and write that order down. */
function walk(session, opts = {}) {
  const draft = {};
  const order = [];
  const endsOfRound = [];
  let at = nextSet(session.exercises, draft, opts);
  while (at) {
    const ex = session.exercises[at.ex];
    order.push(ex.id + "#" + (at.set + 1));
    (draft[ex.id] || (draft[ex.id] = []))[at.set] = 1;
    const next = nextSet(session.exercises, draft, opts);
    // The screen's own rule for "this round is over", which is when a circuit rests.
    if (!next || next.set !== at.set) endsOfRound.push(order.length);
    at = next;
  }
  return { order, endsOfRound };
}

// ---- the shared-habit editor ------------------------------------------------------------------

test("editor: what the kind fixes is said as facts", () => {
  assert.equal(aimLabel(AT_MOST), "Limit · at most");
  assert.equal(aimLabel(AT_LEAST), "Build · at least");
  assert.equal(oftenLabel(PERIOD.DAY), "Every day");
  assert.equal(oftenLabel(PERIOD.WEEK), "Weekly");
  assert.equal(oftenLabel(PERIOD.MONTH), "Monthly");
});

test("editor: the starting number is spoken like every other number", () => {
  assert.equal(startingLabel(METRIC.PUFFS, 80, PERIOD.DAY), "80 a day");
  assert.equal(startingLabel(METRIC.SLEEP, 420, PERIOD.DAY), "7h 00m a day");
  assert.equal(startingLabel(METRIC.SESSIONS, 3, PERIOD.WEEK), "3 a week");
});

test("editor: where it counts, or that it does not", () => {
  assert.equal(countsUnder(METRIC.PUFFS), "Discipline");
  assert.equal(countsUnder(METRIC.STEPS), "Core fitness");
  assert.equal(countsUnder(METRIC.ACTIVE_CALORIES), "Outside the score");
  assert.equal(countsUnder(null), "Outside the score");
});

test("editor: days are said by what is left out", () => {
  assert.equal(daysNote([1, 2, 3, 4, 5, 6, 7]), "Every day of the week");
  assert.equal(daysNote([1, 2, 3, 4, 5, 6]), "The other day is a rest day");
  assert.equal(daysNote([1, 3, 5]), "The other 4 days are rest days");
});

// ---- the live workout -------------------------------------------------------------------------

test("session: a straight session goes exercise by exercise", () => {
  const { order } = walk(PUSH);
  const first = PUSH.exercises[0];
  assert.deepEqual(order.slice(0, first.sets), Array.from({ length: first.sets }, (_, i) => first.id + "#" + (i + 1)));
  assert.equal(order.length, PUSH.exercises.reduce((n, e) => n + e.sets, 0));
});

test("session: a circuit goes all the moves once, then again", () => {
  const ids = CIRCUIT.exercises.map((e) => e.id);
  const { order } = walk(CIRCUIT, { circuit: true });
  assert.deepEqual(order.slice(0, ids.length), ids.map((id) => id + "#1"));
  assert.deepEqual(order.slice(ids.length, ids.length * 2), ids.map((id) => id + "#2"));
});

test("session: a circuit rests at the end of a round and nowhere else", () => {
  const n = CIRCUIT.exercises.length;
  const { endsOfRound } = walk(CIRCUIT, { circuit: true });
  assert.deepEqual(endsOfRound, [n, n * 2, n * 3]);
});

test("session: a skipped exercise waits until everything else is done", () => {
  const [a, b, c] = PUSH.exercises;
  const skipped = new Set([a.id]);
  assert.deepEqual(nextSet(PUSH.exercises, {}, { skipped }), { ex: 1, set: 0 });
  const { order } = walk({ exercises: [a, b, c] }, { skipped });
  assert.equal(order[0], b.id + "#1");
  assert.equal(order.at(-1), a.id + "#" + a.sets, "it comes back at the end rather than vanishing");
});

test("session: after a set picked by hand, it carries on from there and wraps round", () => {
  const three = PUSH.exercises.slice(0, 3);
  const [a, b, c] = three;
  const draft = { [b.id]: [8] };
  assert.deepEqual(nextSet(three, draft, { after: { ex: 1, set: 0 } }), { ex: 1, set: 1 }, "the same exercise's next set");
  draft[b.id] = Array.from({ length: b.sets }, () => 8);
  assert.deepEqual(nextSet(three, draft, { after: { ex: 1, set: b.sets - 1 } }), { ex: 2, set: 0 }, "then onwards");
  draft[c.id] = Array.from({ length: c.sets }, () => 8);
  assert.deepEqual(nextSet(three, draft, { after: { ex: 2, set: c.sets - 1 } }), { ex: 0, set: 0 }, "then back for what was passed");
  draft[a.id] = Array.from({ length: a.sets }, () => 8);
  assert.equal(nextSet(three, draft, { after: { ex: 0, set: 0 } }), null);
});

test("session: skipping moves forward, not back to the top", () => {
  const three = PUSH.exercises.slice(0, 3);
  assert.deepEqual(nextSet(three, {}, { after: { ex: 1, set: 0 }, skipped: new Set([three[1].id]) }), { ex: 2, set: 0 });
});

test("session: skip is offered only when it leads somewhere", () => {
  const two = PUSH.exercises.slice(0, 2);
  assert.equal(canSkip(two, {}, { ex: 0, set: 0 }), true);
  assert.equal(canSkip(two, {}, { ex: 0, set: 0 }, new Set([two[1].id])), false);
  const done = { [two[1].id]: Array.from({ length: two[1].sets }, () => 5) };
  assert.equal(canSkip(two, done, { ex: 0, set: 0 }), false);
  assert.equal(canSkip(two, {}, null), false);
});

test("session: the line under the title", () => {
  const exercises = PUSH.exercises;
  const now = 1_000_000_000;
  assert.equal(sessionSub({ exercises, active: null, live: false }), exercises.length + " exercises");
  assert.equal(sessionSub({ exercises: CIRCUIT.exercises, active: null, live: false, circuit: true }), "5 exercises · 3 rounds");
  assert.equal(sessionSub({ exercises, active: { ex: 2, set: 0 }, startedAt: now - 18 * 60000 - 5000, now }),
    "Exercise 3 of " + exercises.length + " · 18 min");
  assert.equal(sessionSub({ exercises, active: { ex: 0, set: 0 }, startedAt: now - 30000, now }), "Exercise 1 of " + exercises.length);
  assert.equal(sessionSub({ exercises: CIRCUIT.exercises, active: { ex: 3, set: 1 }, circuit: true, startedAt: now, now }), "Round 2 of 3");
  assert.equal(sessionSub({ exercises, active: null, startedAt: now - 60000, now }), "Every set done · 1 min");
});

test("session: sets in words", () => {
  const reps = { sets: 3, reps: [8, 12] };
  const side = { sets: 3, reps: [10, 10], perSide: true };
  const hold = { sets: 3, seconds: [30, 45] };
  assert.equal(amount(reps, 10), "10 reps");
  assert.equal(amount(reps, 1), "1 rep");
  assert.equal(amount(side, 10), "10 reps each side");
  assert.equal(amount(hold, 35), "35s hold");
  assert.equal(unitWords(side), "reps each side");
  assert.equal(unitWords(hold), "seconds");
  assert.equal(setName(2), "Set 3");
  assert.equal(setName(0, true), "Round 1");
});

test("session: last time and the record", () => {
  assert.equal(lastTimeLine({ reps: [8, 12] }, [10, 10, null, 9], 12), "Last time 10 · 10 · 9 · best 12");
  assert.equal(lastTimeLine({ seconds: [30, 45] }, [30], 40), "Last time 30 · best 40s");
  assert.equal(lastTimeLine({ reps: [8, 12] }, null, null), "First time");
  assert.equal(lastTimeLine({ reps: [8, 12] }, null, 17), "Best 17", "a record from another session is not a contradiction");
});

test("session: the whole session, and where each exercise has got to", () => {
  const [a, b, c] = PUSH.exercises;
  const draft = { [a.id]: Array.from({ length: a.sets }, () => 8) };
  const rows = exerciseRows([a, b, c], draft, { ex: 1, set: 0 }, new Set([c.id]));
  assert.deepEqual(rows.map((r) => r.state), ["done", "now", "skipped"]);
  assert.equal(rows[1].note, "0 of " + b.sets + " · now");
  assert.equal(rows[2].note, "skipped · 0 of " + c.sets);
  assert.equal(setToOpen(a, draft), a.sets - 1);
  assert.equal(setToOpen(b, draft), 0);
});

// ---- the training summary on the Workouts layer -------------------------------------------------

const INS = {
  sessions: 12, recent: 8, streakWeeks: 4, sets: 148, volume: { reps: 1240, seconds: 420 },
  favourite: { name: "Push-up", rate: 1 }, leastFavourite: { name: "Pull-up", rate: 0.62 },
  mostImproved: { name: "Squat", unit: "reps", from: 30, to: 45, gain: 0.5 },
  busiestDay: { day: "Tue", count: 5 }, rope: null, classes: null,
};

test("training: the figures, with only the kinds of work the program has", () => {
  const labels = trainingStats(INS).map((t) => t.label);
  assert.deepEqual(labels, ["sessions", "weeks in a row", "sets", "reps", "minutes held"]);
  assert.equal(trainingStats({ ...INS, streakWeeks: 1 })[1].label, "in 30 days");
  assert.deepEqual(trainingStats({ sessions: 0 }), []);
});

test("training: 'every set' is only said when it was every set", () => {
  const notes = trainingNotes(INS);
  assert.equal(notes[0].text, "Push-up: every set, every time");
  assert.equal(notes[1].text, "Pull-up: 62% of its sets");
  const nearly = trainingNotes({ ...INS, favourite: { name: "Push-up", rate: 0.9 } });
  assert.equal(nearly[0].text, "Push-up: 90% of its sets");
  assert.equal(notes[2].text, "Squat: 30 to 45 reps a session, up 50%");
});

test("training: a hint while there is too little to go on", () => {
  assert.equal(trainingHint({ sessions: 1 }), "Patterns show up after 3 sessions.");
  assert.equal(trainingHint(INS), null);
  assert.equal(trainingHint({ sessions: 0 }), null);
});

test("habit page: what is waiting on the Workouts layer, a half-done session first", () => {
  const program = PROGRAMS["match-fit"];
  const push = program.sessions["push-core"];
  assert.equal(programCard(program, { session: push }).title, push.name);
  assert.equal(programCard(program, { session: push }).button, "Open Workouts");
  assert.equal(programCard(program, { rest: "Tennis" }).title, "Tennis");
  assert.equal(programCard(program, null).title, "Rest day");
  const half = programCard(program, { rest: "Tennis" }, [{ session: push, at: { done: 4, of: 15 } }, { session: push, at: { done: 2, of: 9 } }]);
  assert.equal(half.title, push.name + ", half done");
  assert.equal(half.sub, "4 of 15 sets · and 1 more");
  assert.equal(half.button, "Resume in Workouts");
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ v2 later screens: " + passed + " tests passed");
