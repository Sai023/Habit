// lockedv2.js — what this phone's own record says about reaching for the slowed apps. Pure, so tested.
//
// The shell sends it over the bridge for the Locked apps layer: breathing screens by hour of day,
// the last seven days, how long a visit usually lasts, and the focus hours already set. Totals only,
// drawn on this phone and never written to the group's log.

import { value } from "./ui/format.js";
import { METRIC } from "./schema.js";

/** Fewer breathing screens than this and an "hour you reach most" is noise. */
export const MIN_FOR_HOURS = 12;

const duration = (minutes) => value(METRIC.SCREEN_MINUTES, minutes);
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

/** "12am", "7am", "12pm", "8pm". */
export function hourName(h) {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return twelve + (h < 12 ? "am" : "pm");
}

/** The four marks under the 24 columns. */
export const HOUR_AXIS = ["12a", "6a", "12p", "6p"];

/** Breathing screens by hour of day: the columns, the busiest hour, and what each one says. */
export function hoursChart(history) {
  if (!history) return null;
  const values = history.hours;
  const total = values.reduce((s, n) => s + n, 0);
  if (total < MIN_FOR_HOURS) return null;
  const max = Math.max(...values);
  const peak = values.indexOf(max);
  const readout = (h) => hourName(h) + " · " + plural(values[h], "time");
  return {
    values, max, peak, total, readout,
    shown: "Most at " + readout(peak),
    summary: "Breathing screens by hour of day, " + total + " in all. Most at " + hourName(peak) + ", " + max + ".",
  };
}

/** Whether the focus hours already close the middle of hour [h]. Equal ends close the whole day. */
export function focusCovers(focus, h) {
  if (!focus || !focus.on) return false;
  const at = h * 60 + 30;
  if (focus.start === focus.end) return true;
  return focus.start < focus.end ? at >= focus.start && at < focus.end : at >= focus.start || at < focus.end;
}

/** The busiest hour, with the way to close it; null once the focus hours already do. */
export function focusNudge(history, chart) {
  if (!chart || focusCovers(history.focus, chart.peak)) return null;
  return {
    text: "Focus hours can keep them shut around " + hourName(chart.peak) + ".",
    button: "Set Focus hours",
  };
}

/** The last seven days in three figures, or null with nothing to count. */
export function weekFigures(history) {
  const week = history && history.week;
  if (!week || !week.reached) return null;
  const opened = Math.min(week.opened, week.reached);
  return [
    { figure: String(week.reached), label: week.reached === 1 ? "pause" : "pauses" },
    { figure: String(opened), label: "opened" },
    { figure: String(week.reached - opened), label: "not opened" },
  ];
}

/**
 * About how long the week's unopened pauses would have taken: each one at a usual visit's length.
 * An estimate, and said to be one; null without a usual visit or anything left unopened.
 */
export function timeSaved(history) {
  const week = history && history.week;
  const usual = history && history.visitMinutes;
  if (!week || !usual) return null;
  const kept = week.reached - Math.min(week.opened, week.reached);
  if (kept <= 0) return null;
  return {
    figure: "About " + duration(kept * usual),
    note: "An estimate: " + plural(kept, "pause") + " you didn't open, each at your usual " + duration(usual) + " visit.",
  };
}
