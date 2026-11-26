// habitlayer.js — the v2 habit layer's own words, decided as data.
//
// The layer is the existing habit detail (history.js decides its chart, runs, trend and the group
// rows, all tested) in the v2 frame, plus three things the design adds:
//   • a header line that says the goal, who records it, and a goal change that is coming;
//   • pills that say what the window set aside or counted, and when the habit was last written to,
//     so a stale number is visibly stale;
//   • for a habit Pause measures, today's budget and the apps behind it, from the phone itself.
// Pure: the renderer in ui/habitdetail.js draws what this returns.

import { value, updatedLabel } from "./ui/format.js";
import { SOURCE, AT_MOST, PERIOD, METRIC } from "./schema.js";
import { MISS } from "./habits.js";

const PER = { [PERIOD.DAY]: "a day", [PERIOD.WEEK]: "a week", [PERIOD.MONTH]: "a month" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon 30 Nov", the same on every phone. */
function shortDay(day) {
  const [y, m, d] = String(day).split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + " " + d + " " + MONTHS[m - 1];
}

/** Who records the number, in a few words. A source decides what "not logged" can even mean. */
export function sourcePhrase(source) {
  switch (source) {
    case SOURCE.PAUSE: return "Pause counts it";
    case SOURCE.PHONE: return "your phone works it out";
    case SOURCE.HEALTH_CONNECT: return "from Health Connect";
    case SOURCE.STRAVA: return "from Strava";
    default: return "you log it";
  }
}

/**
 * The line under the habit's name: the goal in force now, who records it, and a change already set
 * for a later period ("drops to 7 from Mon 30 Nov"), so nobody is surprised by a target that moves.
 */
export function habitSub({ direction, period = PERIOD.DAY, metric, target, source, pending = null }) {
  const v = (n) => value(metric, n);
  const parts = [(direction === AT_MOST ? "Stay under " : "Reach ") + v(target) + " " + (PER[period] || PER[PERIOD.DAY])];
  parts.push(sourcePhrase(source));
  if (pending && Number.isFinite(pending.target) && pending.target !== target) {
    parts.push((pending.target < target ? "drops to " : "rises to ") + v(pending.target) + " from " + shortDay(pending.from));
  }
  return parts.join(" · ");
}

/** When anything was last written to this habit for this person, from any source. Null if never. */
export function lastEntryAt(state, habit, memberId) {
  let best = null;
  const prefix = habit.habitId + "|" + memberId + "|";
  for (const [key, entries] of state.logs) {
    if (!key.startsWith(prefix)) continue;
    for (const e of entries) {
      if (Number.isFinite(e.ts) && e.ts > 0 && (best === null || e.ts > best)) best = e.ts;
    }
  }
  return best;
}

const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

/**
 * The pills under the chart, about the window on screen. Each says what the engine did and why:
 *   • a hand-kept period with no entry was a miss (the engine scores it so; saying it is fair);
 *   • a sensor that said nothing was set aside, never counted against you;
 *   • rest periods;
 *   • when the habit was last written to, so a number that has stopped moving shows its age.
 */
export function habitPills({ entries = [], summary = {}, automatic = false, label = "day", lastAt = null, now = Date.now() }) {
  const pills = [];
  if (!automatic) {
    const empty = entries.filter((e) => !e.open && e.status === MISS && e.value == null).length;
    if (empty) pills.push(plural(empty, label) + " had no entry, counted as a miss");
  }
  if (automatic && summary.quiet) pills.push(plural(summary.quiet, "sensor gap") + ", not counted against you");
  if (summary.resting) pills.push(plural(summary.resting, "rest " + label));
  if (lastAt) pills.push((automatic ? "Last reading " : "Last logged ") + updatedLabel(lastAt, now));
  return pills;
}

/**
 * The coaching line: this window against the one before, in the habit's own direction.
 *
 * Rounded to what the unit shows, two different averages can print the same, and the screen said
 * "Better than the 14 days before: 2 then, 2 now." So a count gets one decimal when that happens,
 * and if the numbers still read the same (or it is a duration, where a tenth of a minute means
 * nothing) the line says they are about the same rather than claiming a change it cannot show.
 */
export function coachLine(move, { metric, label = "day" } = {}) {
  if (!move) return null;
  const periods = plural(move.periods, label);
  const same = "About the same as the " + periods + " before.";
  if (move.flat) return same;
  let before = value(metric, move.before);
  let now = value(metric, move.now);
  if (before === now) {
    if (metric === METRIC.SLEEP || metric === METRIC.SCREEN_MINUTES) return same;
    const tenth = (n) => (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
    before = tenth(move.before);
    now = tenth(move.now);
    if (before === now) return same;
  }
  return (move.better ? "Better" : "Worse") + " than the " + periods + " before: " + before + " then, " + now + " now.";
}

/**
 * Today's budget for a habit Pause measures, and the apps behind it from this phone.
 *
 * The headline is the habit's own number for today, the one the row on Today shows and the group
 * is scored on. The apps come from the phone (readPhoneToday) and are counted from midnight, so
 * they carry their own total rather than pretending to add up to the headline. App names never
 * leave the phone; this only draws them.
 */
export function lockedApps({ value: used = null, target, phone = null, metric }) {
  const v = (n) => value(metric, n);
  const minutes = used != null ? used : (phone ? phone.minutes : null);
  const over = minutes != null && minutes > target;
  const budget = minutes == null ? null : {
    figure: v(minutes),
    of: "of " + v(target) + " today",
    fill: target > 0 ? Math.min(1, minutes / target) : 0,
    over,
    left: over ? v(minutes - target) + " over" : v(target - minutes) + " left",
    state: over ? "Over the budget" : "Under so far",
  };
  const top = phone && phone.apps.length ? Math.max(1, phone.apps[0].minutes) : 1;
  const apps = phone ? phone.apps.map((a) => ({ name: a.name, text: v(a.minutes), fill: a.minutes / top })) : [];
  return {
    budget,
    apps,
    appsTotal: phone ? v(phone.minutes) : null,
    appsNote: phone
      ? (phone.source === "usage" ? "Exact, from Android’s usage records" : "From Pause’s own count") + ", since midnight."
      : null,
    walked: phone && phone.breathingScreens > 0
      ? { figure: String(phone.walkedAway), of: "of " + plural(phone.breathingScreens, "pause") + " today" }
      : null,
  };
}
