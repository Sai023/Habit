// habitcolour.js — one hue per habit, the same on every phone and every v2 screen.
//
// A habit's hue follows what it measures, so Steps is always teal and the vape always green. A second
// habit of a kind takes a spare hue, and the older one keeps its own. It is worked out from the
// group's shared habits alone, oldest first, so every phone agrees and a new habit never repaints an
// older one. The hues are --habit-1..8 in app.css; category colours stay for category views.

import { METRIC } from "./schema.js";

export const HABIT_HUES = 8;

const HOME = {
  [METRIC.STEPS]: 1,
  [METRIC.SESSIONS]: 2,
  [METRIC.SCREEN_MINUTES]: 3,
  [METRIC.PUFFS]: 4,
  [METRIC.SLEEP]: 5,
  [METRIC.AMOUNT]: 6,
  [METRIC.ACTIVE_CALORIES]: 7,
  [METRIC.APP_OPENS]: 8,
};
// Where a habit goes when its kind's hue is taken: the two least used kinds' hues first.
const SPARE = [7, 8, 1, 2, 3, 4, 5, 6];

/** habitId → hue 1..8, for every habit in the group. */
export function habitHues(state) {
  const habits = [...state.habits.values()].sort((a, b) =>
    String(a.createdDay || "").localeCompare(String(b.createdDay || "")) || String(a.habitId).localeCompare(String(b.habitId)));
  const hues = new Map();
  const taken = new Set();
  let again = 0;
  for (const habit of habits) {
    const home = HOME[habit.metric];
    const hue = home && !taken.has(home) ? home : SPARE.find((h) => !taken.has(h)) || SPARE[again++ % SPARE.length];
    hues.set(habit.habitId, hue);
    taken.add(hue);
  }
  return hues;
}

/** The class a mark wears to take its habit's hue. */
export const hueClass = (hue) => "hue-" + (hue || "none");
