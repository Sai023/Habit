// sessionv2.js — the live workout's decisions and words. Pure, so tested.
//
// The screen shows one exercise at a time: its sets, the one being done made big, the rest clock,
// and under it the whole session so nothing is trapped behind an order. This file decides which set
// comes next and what each line says; ui/workoutsheet.js draws it and runs the clocks.

import { unitOf, prescription } from "./workout.js";

const isBanked = (draft, ex, set) => Number.isFinite((draft[ex.id] || [])[set]);

function openSets(draft, ex) {
  let n = 0;
  for (let s = 0; s < ex.sets; s += 1) if (!isBanked(draft, ex, s)) n += 1;
  return n;
}

const roundsOf = (exercises) => Math.max(0, ...exercises.map((e) => e.sets));

/**
 * The set to do next, as { ex, set }, or null when every one is banked.
 *
 * A straight session goes exercise by exercise. A circuit goes round by round, all the moves once
 * and then again, which is what the program's own note asks for and what makes "rest at the end of
 * a round" mean anything. Exercises skipped by hand are passed over until nothing else is left.
 *
 * [after] is the set just done or passed over: the search starts beyond it and wraps round. With
 * one exercise on screen, somebody who picked a later one means to carry on from there, not to be
 * taken back to the top after their first set of it. Without it the search starts at the beginning.
 */
export function nextSet(exercises, draft, { circuit = false, skipped = new Set(), after = null } = {}) {
  const order = [];
  if (circuit) {
    for (let set = 0; set < roundsOf(exercises); set += 1) {
      exercises.forEach((e, ex) => { if (set < e.sets) order.push({ ex, set }); });
    }
  } else {
    exercises.forEach((e, ex) => { for (let set = 0; set < e.sets; set += 1) order.push({ ex, set }); });
  }
  const from = after ? order.findIndex((p) => p.ex === after.ex && p.set === after.set) + 1 : 0;
  const open = [...order.slice(from), ...order.slice(0, from)].filter((p) => !isBanked(draft, exercises[p.ex], p.set));
  return open.find((p) => !skipped.has(exercises[p.ex].id)) || open[0] || null;
}

/** Whether skipping the exercise on screen would lead anywhere else. */
export function canSkip(exercises, draft, active, skipped = new Set()) {
  if (!active) return false;
  return exercises.some((e, i) => i !== active.ex && !skipped.has(e.id) && openSets(draft, e) > 0);
}

/** "Exercise 3 of 6 · 18 min". A circuit counts rounds. Before Go, what the session holds. */
export function sessionSub({ exercises, active, circuit = false, live = true, startedAt = null, now = Date.now() }) {
  const n = exercises.length;
  const count = n + (n === 1 ? " exercise" : " exercises");
  if (!live) return circuit ? count + " · " + roundsOf(exercises) + " rounds" : count;
  const where = !active ? "Every set done"
    : circuit ? "Round " + (active.set + 1) + " of " + roundsOf(exercises)
    : "Exercise " + (active.ex + 1) + " of " + n;
  const minutes = Number.isFinite(startedAt) ? Math.floor((now - startedAt) / 60000) : 0;
  return minutes >= 1 ? where + " · " + minutes + " min" : where;
}

/** "Set 2", or "Round 2" in a circuit. */
export function setName(set, circuit = false) {
  return (circuit ? "Round " : "Set ") + (set + 1);
}

/** What follows the number on the big stepper: "reps each side", "seconds", "taps". */
export function unitWords(ex) {
  const unit = unitOf(ex) === "s" ? "seconds" : unitOf(ex);
  return ex.perSide ? unit + " each side" : unit;
}

/** A banked or planned set in words: "10 reps each side", "35s hold". */
export function amount(ex, n) {
  const unit = unitOf(ex);
  const words = unit === "s" ? n + "s hold" : n + " " + (n === 1 ? unit.replace(/s$/, "") : unit);
  return ex.perSide ? words + " each side" : words;
}

/**
 * "Last time 10 · 10 · 9 · best 12". The best can come from another session, so an exercise new to
 * this one says "Best 17" rather than "First time · best 17".
 */
export function lastTimeLine(ex, lastSets, best = null) {
  const banked = (lastSets || []).filter(Number.isFinite);
  const record = Number.isFinite(best) ? best + (unitOf(ex) === "s" ? "s" : "") : null;
  if (!banked.length) return record === null ? "First time" : "Best " + record;
  return "Last time " + banked.join(" · ") + (record === null ? "" : " · best " + record);
}

/** Every exercise in the session and how far it has got, for the list under the one on screen. */
export function exerciseRows(exercises, draft, active, skipped = new Set()) {
  return exercises.map((ex, index) => {
    const banked = ex.sets - openSets(draft, ex);
    const state = banked >= ex.sets ? "done"
      : active && active.ex === index ? "now"
      : skipped.has(ex.id) ? "skipped"
      : "todo";
    const note = state === "done" ? "done"
      : state === "now" ? banked + " of " + ex.sets + " · now"
      : state === "skipped" ? "skipped · " + banked + " of " + ex.sets
      : banked ? banked + " of " + ex.sets
      : prescription(ex);
    return { index, name: ex.name, state, note };
  });
}

/** The set to open when an exercise is picked from the list: its first open one, else its last. */
export function setToOpen(ex, draft) {
  for (let s = 0; s < ex.sets; s += 1) if (!isBanked(draft, ex, s)) return s;
  return Math.max(0, ex.sets - 1);
}
