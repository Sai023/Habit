// editorv2.js — what the v2 shared-habit editor says. Pure, so tested.
//
// The shared editor changes the group's habit. What the kind of habit fixes (the aim, how often,
// the number a newcomer starts on, which part of the score it counts under) is said as facts, not
// offered as switches: letting somebody pick "at least 20 puffs a day" is the thing the type exists
// to stop. Your own number, and how yours is recorded, live in My goal.

import { AT_MOST, PERIOD, SCORED_METRICS } from "./schema.js";
import { categoryFor, CATEGORY_LABEL } from "./score.js";
import { value } from "./ui/format.js";

const OFTEN = { [PERIOD.DAY]: "Every day", [PERIOD.WEEK]: "Weekly", [PERIOD.MONTH]: "Monthly" };
const PER = { [PERIOD.DAY]: "a day", [PERIOD.WEEK]: "a week", [PERIOD.MONTH]: "a month" };

export function aimLabel(direction) {
  return direction === AT_MOST ? "Limit · at most" : "Build · at least";
}

export function oftenLabel(period) {
  return OFTEN[period] || OFTEN[PERIOD.DAY];
}

/** "a day", "a week", "a month": what a number typed into the editor is per. */
export function perLabel(period) {
  return PER[period] || PER[PERIOD.DAY];
}

/** "80 a day": the number someone who has not chosen their own is measured against. */
export function startingLabel(metric, target, period) {
  return value(metric, target) + " " + perLabel(period);
}

/** Which part of the day's hundred this counts under, or that it counts under none. */
export function countsUnder(metric) {
  return SCORED_METRICS.has(metric) ? CATEGORY_LABEL[categoryFor({ metric })] : "Outside the score";
}

/** Which days a daily habit asks about, in a few words. */
export function daysNote(days) {
  const n = (days || []).length;
  if (n >= 7) return "Every day of the week";
  return "The other " + (7 - n === 1 ? "day is a rest day" : (7 - n) + " days are rest days");
}
