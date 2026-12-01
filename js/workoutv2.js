// workoutv2.js — what the v2 Workouts layer (the program hub) says. Pure, so tested.
//
// The Workouts habit's layer is the program hub: the week as seven days with the sessions done,
// how the week stands against its target in words, today's session, one left half done, every
// session with where it sits in the week, and the records. The session screen itself is the same
// engine as before (workoutsheet.js), drawn in the layered frame.

import { addDays, isoDayOfWeek, valueOn, targetFor, periodKey, periodStart, periodEnd } from "./habits.js";
import { expectedBy } from "./score.js";
import { SOURCE, PERIOD } from "./schema.js";
import { sessionsOf, restDaysOf, lastSession, intervalsFor, MIN_INSIGHT_SESSIONS } from "./workout.js";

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
  const expected = habit ? expectedBy(habit, today, target) : 0;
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
  // The same two days the score reads: the goal in force when the period opened, and where a
  // taper has got to by its end. Asking about today instead showed a change before it counted.
  const key = periodKey(today, habit.period, habit.monthStart);
  const t = targetFor(state, habit, me,
    periodEnd(key, habit.period, habit.monthStart), periodStart(key, habit.period, habit.monthStart));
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

/**
 * The Workouts habit page's way into the program: what is waiting there today. A session left half
 * done comes first, because that is what somebody opening this page is most likely looking for.
 */
export function programCard(program, plan, open = []) {
  if (open.length) {
    const { session, at } = open[0];
    return {
      eyebrow: program.name,
      title: session.name + ", half done",
      sub: (at.of ? at.done + " of " + at.of + " sets" : at.done + " rounds")
        + (open.length > 1 ? " · and " + (open.length - 1) + " more" : ""),
      button: "Resume in Workouts",
    };
  }
  if (plan && plan.session) {
    return { eyebrow: program.name, title: plan.session.name, sub: "Today's session", button: "Open Workouts" };
  }
  return {
    eyebrow: program.name, title: (plan && plan.rest) || "Rest day",
    sub: "Any session counts on the day you do it", button: "Open Workouts",
  };
}

/** What the record adds up to, as a few figures. Only the kinds of work this program has. */
export function trainingStats(ins) {
  if (!ins || !ins.sessions) return [];
  const many = (n) => Math.round(n).toLocaleString();
  const out = [{ value: many(ins.sessions), label: ins.sessions === 1 ? "session" : "sessions" }];
  if (ins.streakWeeks >= 2) out.push({ value: many(ins.streakWeeks), label: "weeks in a row" });
  else if (ins.recent) out.push({ value: many(ins.recent), label: "in 30 days" });
  if (ins.sets) out.push({ value: many(ins.sets), label: ins.sets === 1 ? "set" : "sets" });
  if (ins.volume && ins.volume.reps) out.push({ value: many(ins.volume.reps), label: "reps" });
  if (ins.volume && ins.volume.seconds >= 60) out.push({ value: many(ins.volume.seconds / 60), label: "minutes held" });
  if (ins.rope && ins.rope.rounds) out.push({ value: many(ins.rope.rounds), label: "rope rounds" });
  if (ins.classes && ins.classes.minutes) out.push({ value: many(ins.classes.minutes), label: "class minutes" });
  return out;
}

const LATELY = {
  hard: "The last few classes felt hard. A rest day is part of the plan.",
  easy: "The last few classes felt easy. The harder ones are there when you want them.",
  right: "The last few classes felt about right.",
};

/**
 * The patterns worth a line each, said as what the record shows and not as what anybody feels.
 * "Finished most" is only "every set" when it really was: the highest rate is not always all of it.
 */
export function trainingNotes(ins) {
  const lines = [];
  if (!ins || !ins.sessions) return lines;
  const finished = (e) => (e.rate >= 0.999 ? "every set, every time" : Math.round(e.rate * 100) + "% of its sets");
  const c = ins.classes;
  if (c && c.favourite && c.favourite.count >= 2) lines.push({ label: "Most done", text: c.favourite.name + ", " + c.favourite.count + " times" });
  if (c && c.feeling) lines.push({ label: "Lately", text: LATELY[c.feeling] });
  if (ins.favourite) lines.push({ label: "Finished most", text: ins.favourite.name + ": " + finished(ins.favourite) });
  if (ins.leastFavourite) lines.push({ label: "Finished least", text: ins.leastFavourite.name + ": " + finished(ins.leastFavourite) });
  if (ins.mostImproved) {
    const m = ins.mostImproved;
    lines.push({
      label: "Most improved",
      text: m.name + ": " + m.from + " to " + m.to + (m.unit === "s" ? "s" : " " + (m.unit || "reps")) + " a session, up " + Math.round(m.gain * 100) + "%",
    });
  }
  if (ins.busiestDay) lines.push({ label: "Your busiest day", text: ins.busiestDay.day + ", " + ins.busiestDay.count + " sessions" });
  if (ins.rope && ins.rope.longestWork) lines.push({ label: "Longest interval", text: ins.rope.longestWork + "s of work" });
  return lines;
}

/** Said only while there is too little to find patterns in. */
export function trainingHint(ins) {
  return ins && ins.sessions && ins.sessions < MIN_INSIGHT_SESSIONS
    ? "Patterns show up after " + MIN_INSIGHT_SESSIONS + " sessions."
    : null;
}

/** "Push-ups · best set 32 · Mon 24 Nov", newest records first, at most [limit]. */
export function bestLines(records, limit = 3) {
  return (records || []).slice(0, limit).map((r) => ({
    name: r.name,
    value: r.set.value + (r.unit === "s" ? "s hold" : r.unit === "rounds" ? " rounds" : " reps"),
    when: shortDay(r.set.day),
  }));
}
