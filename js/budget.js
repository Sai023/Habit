// budget.js — Pause's one daily budget, which IS your Locked apps goal. Pure, so tested.
//
// Phase 6 made the two numbers one: the minutes Pause lets the slowed apps have today and the
// target the board scores Locked apps against. The goal lives here, in the shared log, because the
// board reads it and a taper or a group change can move it; the shell enforces it. So:
//
//   pauseBudget()  what the shell is told on every summary: the target in force today, and a
//                  change that is set but not yet counting (a looser one waits for tomorrow)
//   budgetGoal()   what to write when the budget is changed from Pause's settings: the same goal
//                  event the My goal sheet writes, carrying every other field of the last one so
//                  changing the minutes never quietly resets a reminder or a sharing choice
//
// Null without a tracked, daily screen-time habit: a phone that only uses Pause keeps a local
// budget of its own, and the shell knows that from the null.

import { isTracking, targetFor, latestGoal } from "./habits.js";
import { pendingGoal } from "./edits.js";
import { METRIC, PERIOD } from "./schema.js";

/** The habit the budget is: your tracked, daily Locked apps (screen-minutes) habit, or null. */
export function budgetHabit(state, me, today) {
  for (const h of state.habits.values()) {
    if (h.metric !== METRIC.SCREEN_MINUTES) continue;
    if ((h.period || PERIOD.DAY) !== PERIOD.DAY) continue;
    if (!isTracking(state, h, me, today)) continue;
    return h;
  }
  return null;
}

/**
 * The budget as the shell needs it, or null. `target` is what today is scored against; `next` is
 * a change already saved that starts on `from` (null when there is none). `tz` and `dayStartHour`
 * are the habit's own, so Pause can spend the budget over the same day the board scores.
 */
export function pauseBudget(state, me, today) {
  const habit = budgetHabit(state, me, today);
  if (!habit) return null;
  const target = Math.round(targetFor(state, habit, me, today));
  if (!(target > 0)) return null;
  const pending = pendingGoal(state, habit, me, today);
  return {
    habitId: habit.habitId,
    name: habit.name || "Locked apps",
    target,
    next: pending ? Math.round(pending.target) : null,
    from: pending ? pending.from : null,
    tz: habit.tz || null,
    dayStartHour: Number.isFinite(habit.dayStartHour) ? habit.dayStartHour : null,
  };
}

/**
 * The goal entry to save for a new budget of [minutes], for store.setGoals. Null when there is no
 * budget habit, or the number is not a sensible one (a whole number of minutes, 5 to 16 hours).
 */
export function budgetGoal(state, me, today, minutes) {
  const habit = budgetHabit(state, me, today);
  const m = Math.round(Number(minutes));
  if (!habit || !Number.isFinite(m) || m < 5 || m > 960) return null;
  const last = latestGoal(state, habit.habitId, me) || {};
  return {
    habitId: habit.habitId,
    target: m,
    active: true,
    remindAt: last.remindAt,
    remindDays: last.remindDays,
    visibility: last.visibility,
  };
}
