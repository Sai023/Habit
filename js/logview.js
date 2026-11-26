// logview.js — what the v2 log sheet says, decided as data.
//
// The log sheet (ui/logsheet.js) keeps every rule it already had: counter readings worked out into
// days, "None today", the earlier-day picker for steps kept by hand, the counter-number catch. What
// v2 adds is that every entry is shown with its time and can be taken back on its own, and that the
// counter catch does the sum for you instead of only switching modes. Pure and tested.

import { value, updatedLabel, addDaysISO } from "./ui/format.js";
import { AT_MOST, PERIOD } from "./schema.js";
import { meterEntry } from "./habits.js";

const CADENCE = { [PERIOD.DAY]: "today", [PERIOD.WEEK]: "this week", [PERIOD.MONTH]: "this month" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const n = (x) => Number(x).toLocaleString();

/**
 * The sheet's title and the line under it: the limit or goal for the day the sheet is aimed at, and
 * what is logged against it so far. [when] is "today", or "on Tue" for an earlier day.
 */
export function logHeader({ name, direction, period = PERIOD.DAY, metric, target, current, when = null }) {
  const span = when || CADENCE[period] || "today";
  const goal = (direction === AT_MOST ? "Limit " : "Goal ") + value(metric, target) + " " + span;
  const so = current == null ? "nothing logged yet" : value(metric, current) + " so far";
  return { title: name || "Habit", sub: goal + " · " + so };
}

/**
 * One row per typed entry, oldest first, each with its time. On a habit that ADDS every entry
 * counts; on one that keeps the LAST number, saving again replaces, so the earlier entries are
 * marked "replaced" and only the newest one counts. That is the replace rule, said where it bites.
 */
export function entryRows(entries, { metric, isSum = false, now = Date.now() } = {}) {
  const list = entries || [];
  return list.map((e, i) => {
    const counts = isSum || i === list.length - 1;
    const reading = Number.isFinite(e.reading) ? "counter " + n(e.reading) + " · " : "";
    // Under "Entered today", "today 10:46" says today twice; an entry from today is just its time.
    const label = updatedLabel(e.ts, now);
    const when = label.startsWith("today ") ? "at " + label.slice(6) : label;
    return {
      eventId: e.eventId || null,
      value: value(metric, e.value),
      note: reading + when + (counts ? "" : " · replaced"),
      counts,
      removable: !!e.eventId,
    };
  });
}

/** "earlier today", "yesterday", or "on Tue": when the last counter reading was taken. */
function whenRead(day, today) {
  if (day === today) return "earlier today";
  if (day === addDaysISO(today, -1)) return "yesterday";
  const [y, m, d] = day.split("-").map(Number);
  return "on " + WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/**
 * The counter-number catch, worked out. A number that dwarfs a day's puffs was probably read off
 * the vape's counter; rather than only offering to switch modes, say what it would mean as a reading
 * (the same meterEntry the counter mode uses) and offer exactly that.
 */
export function counterGuard(suspect, { before = null, sameDay = null, day, today, typed = null }) {
  const plan = meterEntry(suspect, before, day, sameDay);
  // A reading replaces what was typed for each day it covers (logMeter). With puffs already entered
  // that is a real change, and one tap away here, so it is said rather than discovered.
  const replaces = typed > 0 ? " It replaces the " + n(typed) + " you entered." : "";
  const span = day === today ? "today" : "that day";
  let text = n(suspect) + " is far more than a day’s puffs. ";
  let use;
  if (plan.baseline) {
    text += "As a first counter reading it becomes your starting point, and " + span + " counts 0.";
    use = "Use it as the counter";
  } else if (plan.sinceBaseline) {
    text += "This morning’s reading was " + n(sameDay.reading) + ", so as a reading it’s " + n(plan.puffs) + " puffs " + span + ".";
    use = "Use it as the counter · " + n(plan.puffs) + " " + span;
  } else if (plan.reset) {
    text += "It is below the last reading (" + n(before.reading) + "), so as a reading it starts a new device at " + n(plan.puffs) + ".";
    use = "Use it as the counter · " + n(plan.puffs) + " " + span;
  } else {
    const spread = plan.days > 1 ? " over " + plan.days + " days" : " " + span;
    text += "The counter read " + n(before.reading) + " " + whenRead(before.day, today) + ", so as a reading it’s " + n(plan.puffs) + " puffs" + spread + ".";
    use = "Use it as the counter · " + n(plan.puffs) + spread;
  }
  return { head: "That looks like your counter", text: text + replaces, use, anyway: "Log " + n(suspect) + " anyway", plan };
}
