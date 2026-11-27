// groupv2.js — what the v2 Group layer says. Pure, so tested.
//
// The group as two lists: the habits (what each asks, how it is tracked, whether you are in) and
// the people. Retired habits sit under the live ones with their history kept and a way back.

import { isTracking, sourceFor } from "./habits.js";
import { AT_MOST, PERIOD, AUTOMATIC_SOURCES } from "./schema.js";
import { countMemberLogs, countHabitLogs } from "./roster.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CADENCE = { [PERIOD.DAY]: "Daily", [PERIOD.WEEK]: "Weekly", [PERIOD.MONTH]: "Monthly" };

/** "4 people · 6 habits". */
export function groupSub(state) {
  const people = state.members.size;
  const habits = state.habits.size;
  return people + (people === 1 ? " person" : " people") + " · " + habits + (habits === 1 ? " habit" : " habits");
}

/** "Daily · at least · counted by phone or watch", "Monthly · at most · logged by hand". */
export function habitRule(habit, source) {
  const how = AUTOMATIC_SOURCES.has(source) ? "counted automatically" : "logged by hand";
  return (CADENCE[habit.period || PERIOD.DAY] || "Daily") + " · "
    + (habit.direction === AT_MOST ? "at most" : "at least") + " · " + how;
}

/** One habit's row: its name, its rule for you, and whether you are in. */
export function habitRows(state, me, today) {
  return [...state.habits.values()]
    .map((h) => ({
      habitId: h.habitId,
      name: h.name || "Habit",
      sub: habitRule(h, sourceFor(state, h, me)),
      status: isTracking(state, h, me, today) ? "In" : "Opted out",
      scored: h.scored !== false,
    }))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "In" ? -1 : 1));
}

/** "12 Sep". */
const dayMonth = (ms) => {
  const d = new Date(ms);
  return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
};

/** Retired habits, newest first: "Retired 12 Sep · history kept" (or "· nothing logged"). */
export function retiredRows(state) {
  const out = [];
  for (const [habitId, r] of (state.retired || new Map())) {
    const kept = countHabitLogs(state, habitId);
    out.push({
      habitId,
      name: (r.def && r.def.name) || "Habit",
      def: r.def,
      at: r.at || 0,
      sub: "Retired " + (r.at ? dayMonth(r.at) : "earlier") + " · " + (kept ? "history kept" : "nothing logged"),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** The people, you first, then by how much they have logged. */
export function peopleRows(state, me) {
  return [...state.members.values()]
    .map((m) => ({ memberId: m.memberId, name: m.name || "Someone", isMe: m.memberId === me, logged: countMemberLogs(state, m.memberId) }))
    .map((p) => ({ ...p, sub: p.logged ? p.logged.toLocaleString() + (p.logged === 1 ? " entry" : " entries") : "nothing logged yet" }))
    .sort((a, b) => (a.isMe ? -1 : b.isMe ? 1 : b.logged - a.logged || a.name.localeCompare(b.name)));
}
