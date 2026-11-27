// workoutv2.js — what the v2 Workouts layer (the program hub) says. Pure, so tested.
//
// The Workouts habit's layer is the program hub: the week as seven days with the sessions done,
// how the week stands against its target in words, today's session, one left half done, every
// session with where it sits in the week, and the records. The session screen itself is the same
// engine as before (workoutsheet.js), drawn in the layered frame.

import { addDays, isoDayOfWeek, valueOn, targetFor } from "./habits.js";
import { expectedBy } from "./score.js";
import { SOURCE, PERIOD } from "./schema.js";
import { sessionsOf, restDaysOf, lastSession, intervalsFor } from "./workout.js";

const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thu 20 Nov". */
export function shortDay(day) {
  return DAYS[isoDayOfWeek(day) - 1] + " " + Number(day.slice(8, 10)) + " " + MONTHS[Number(day.slice(5, 7)) - 1];
}

/**
 * The week, Monday first: each day's sessions as the habit counts them (so a watch session counts
 * here exactly as it does on the board), today marked, days still to come marked as such.
 */
export function weekStrip(state, habit, me, today) {
  const monday = addDays(today, -(isoDayOfWeek(today) - 1));
  return LETTERS.map((letter, i) => {
    const day = addDays(monday, i);
    const v = habit ? valueOn(state, habit, me, day) : null;
    return { letter, day, done: Number.isFinite(v) && v > 0 ? v : 0, isToday: day === today, isFuture: day > today };
  });
}

/**
 * "1 of 3 · 1 behind pace", "2 of 3 · on pace", "3 of 3 · done for the week". Pace is the whole
 * number the board expects by tonight (expectedBy), so the words and the score agree. A watch
 * counts too when the habit is fed by Health Connect, and the line says so once.
 */
export function paceLine(habit, done, target, today, source = habit && habit.source) {
  const expected = habit ? expectedBy({ ...habit, target }, today) : 0;
  let line = done + " of " + target + " · ";
  if (done >= target) line += "done for the week";
  else if (done >= expected) line += "on pace";
  else line += (expected - done) + " behind pace";
  if (source === SOURCE.HEALTH_CONNECT) line += " · watch sessions count too";
  return line;
}

/** "3 a week · following Match Fit". */
export function hubSub(target, period, program) {
  const per = period === PERIOD.MONTH ? " a month" : period === PERIOD.DAY ? " a day" : " a week";
  return target + per + (program ? " · following " + program.name : "");
}

/** The number this week is judged against, for this person. */
export function weeklyTarget(state, habit, me, today) {
  if (!habit) return 3;
  const t = targetFor(state, habit, me, today);
  return Number.isFinite(t) && t > 0 ? Math.round(t) : Math.round(habit.target || 3);
}

/**
 * Every session with its days and where it stands this week, then the rest days: "Mon · Push +
 * Core · done Mon", "Thu · Legs + Pull · today", "Sat · Rope · week 4", "Sun · Tennis · rest day".
 * [doneThisWeek] maps a session id to the day it was done this week.
 */
export function scheduleRows(program, today, doneThisWeek = new Map()) {
  if (!program) return [];
  const todayName = DAYS[isoDayOfWeek(today) - 1];
  const rows = sessionsOf(program).map(({ session, days }) => {
    const doneOn = doneThisWeek.get(session.id);
    let note;
    if (doneOn) note = "done " + DAYS[isoDayOfWeek(doneOn) - 1];
    else if (days.includes(todayName)) note = "today";
    else if (session.kind === "intervals") {
      const rx = intervalsFor(program, session, today);
      note = rx ? "intervals, week " + rx.week : "intervals";
    } else if (session.kind === "video") note = session.minutes + " min class";
    else note = session.exercises.length + " exercises";
    return { id: session.id, session, days: days.join(" · "), name: session.name, note, isToday: note === "today", done: !!doneOn, rest: false };
  });
  for (const r of restDaysOf(program)) {
    rows.push({ id: "rest-" + r.day, session: null, days: r.day, name: r.label, note: "rest day", isToday: r.day === todayName, done: false, rest: true });
  }
  const order = (d) => DAYS.indexOf(String(d).split(" · ")[0]);
  return rows.sort((a, b) => order(a.days) - order(b.days));
}

/** Which session ids were done this week, and on which day (the latest). */
export function doneThisWeek(state, me, today) {
  const monday = addDays(today, -(isoDayOfWeek(today) - 1));
  const out = new Map();
  for (const w of (state.workouts && state.workouts.get(me)) || []) {
    if (w.day < monday || w.day > today) continue;
    const prev = out.get(w.sessionId);
    if (!prev || w.day > prev) out.set(w.sessionId, w.day);
  }
  return out;
}

/** Today's session card: what it is, and that the sets come prefilled from last time. */
export function todaySub(state, me, session, today) {
  if (!session) return "";
  if (session.kind === "video") return session.minutes + " min class";
  if (session.kind === "intervals") return "Intervals";
  const last = lastSession(state, me, session.id, today);
  return session.exercises.length + " exercises · " + (last ? "prefilled from " + shortDay(last.day) : "first time through");
}

/** "Push-ups · best set 32 · Mon 24 Nov", newest records first, at most [limit]. */
export function bestLines(records, limit = 3) {
  return (records || []).slice(0, limit).map((r) => ({
    name: r.name,
    value: r.set.value + (r.unit === "s" ? "s hold" : r.unit === "rounds" ? " rounds" : " reps"),
    when: shortDay(r.set.day),
  }));
}
