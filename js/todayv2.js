// todayv2.js — what the v2 Today says, decided as data.
//
// dayview.js decides the day (banked, potential, the dial's segments, each row's status, the next
// action). This decides the words and the few switches the screen draws from it: the header line,
// what each row reads, which one action leads, and the lines that appear only when something is
// wrong. Pure and tested, so the renderer in ui/todayv2.js makes no decisions of its own.
//
// Two rules run through all of it:
//   • Text never carries the data colour. A row says "over" in words; colour stays on the marks.
//   • Something only interrupts the screen when it is wrong. Pause switched off and a sync that has
//     stopped get a line; a healthy sync and a working Pause say nothing at all.

import { value, dayLabel, daysBetweenISO, ordinal, joinNames } from "./ui/format.js";
import { extraText } from "./explain.js";
import { PAUSE_METRICS } from "./schema.js";
import { leaderboard } from "./score.js";
import { boardStart } from "./season.js";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thursday" and "26 Nov" for a day key, the same on every phone whatever its locale. */
export function dayTitle(day) {
  const [y, m, d] = String(day).split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return { title: WEEKDAYS[at.getUTCDay()], date: d + " " + MONTHS[m - 1] };
}

/** Where I stand on this week's board: { rank, of }. Solo, or nobody on the board, is no rank. */
export function weekStanding(state, me, today) {
  const members = [...state.members.keys()];
  if (members.length < 2) return { rank: null, of: members.length };
  const rows = leaderboard(state, members, boardStart(state, today), today, today);
  const mine = rows.find((r) => r.memberId === me);
  return { rank: mine ? mine.rank : null, of: rows.length };
}

/**
 * The line under the day's name: the date, where I stand this week, and the streak while there is
 * one. A rank only means something with somebody to rank against, so a group of one says none.
 */
export function headerSub(day, { rank = null, of = 0, streak = 0, demo = false } = {}) {
  const parts = [dayTitle(day).date];
  if (rank && of > 1) parts.push(ordinal(rank) + " this week");
  if (streak > 0) parts.push(streak + "-day streak");
  if (demo) parts.push("demo");
  return parts.join(" · ");
}

/**
 * Pause has stopped watching. Only from a shell new enough to say (an older one sends nothing, and
 * nothing is not the same as off), and only for someone tracking a habit Pause measures: without
 * one there is nothing on this screen that it being off makes wrong.
 */
export function pauseAlert(pause, { tracksPause = false } = {}) {
  if (!pause || typeof pause !== "object" || !tracksPause) return null;
  if (pause.accessibility === false) {
    return {
      kind: "pause-off",
      title: "Pause isn’t watching",
      sub: "Android switched it off. Nothing is slowed or counted.",
    };
  }
  return null;
}

/**
 * Sync, said only when it has stopped. A healthy dot by the group's name was always green and so
 * was never read; the one state worth a line is the one where the numbers may be behind.
 */
export function syncAlert(sync, { syncing = false, canPull = false } = {}) {
  if (syncing || !sync) return null;
  const queued = sync.queued || 0;
  const retry = canPull ? " Pull down to try again." : "";
  if (sync.state === "OFFLINE") {
    return { kind: "offline", title: "Offline", sub: (queued ? queued + " waiting to send." : "Showing what this phone last saw.") + retry };
  }
  if (sync.state === "DEGRADED") {
    return { kind: "paused", title: "Sync paused", sub: "The group’s numbers may be behind." + retry };
  }
  return null;
}

/**
 * A trip, said on the screen you open. Before it starts it is booked; while it runs it says which
 * habits still count, because a trip that covers a few days pauses the daily habits and leaves the
 * weekly and monthly ones running (their whole period is not away).
 */
export function awayLine(away, today, stillCounting = []) {
  if (!away) return null;
  if (daysBetweenISO(away.from, today) < 0) {
    return { title: "Travel booked", sub: dayLabel(away.from) + " to " + dayLabel(away.to) };
  }
  const left = daysBetweenISO(today, away.to) + 1;
  const names = stillCounting.map((n) => String(n || "one habit").toLowerCase());
  const title = names.length === 0
    ? "Away, nothing counts today"
    : "Away, " + joinNames(names) + (names.length === 1 ? " still counts" : " still count");
  return { title, sub: left <= 1 ? "Back tomorrow." : left + " days left." };
}

/**
 * The line that asks a phone that is in a group, and not signed in, to sign in with Google. An
 * invitation and not a fault, so it is drawn with the teal dot and never the amber one. The words are
 * Settings' own for the same row, so the two places say the same thing; the reasons are one tap down,
 * in the Google account sheet, rather than crowded into a line above the dial.
 */
export function inviteLine() {
  return { title: "Sign in with Google", sub: "Saves your progress if you change phone." };
}

/**
 * What one row reads: the value, what it is measured against, and the one mark beside it (a tick
 * when done, Log when it is waiting on you). `quiet` dims a value that is a state rather than a
 * number; `warn` is the one amber word, kept for Pause not counting. `extra` is the line under the
 * row for what it adds for a short habit, never while it is not being counted.
 */
export function rowFace(row, { pauseOff = false } = {}) {
  const read = readRow(row, pauseOff);
  return { ...read, extra: read.warn ? null : extraText(row) };
}

function readRow(row, pauseOff) {
  const v = (n) => value(row.metric, n);
  if (row.status === "rest") return face("Rest day", "", { quiet: true });
  if (pauseOff && PAUSE_METRICS.has(row.metric)) return face("Not counting", "", { warn: true });
  if (row.awaiting) return face("Not logged", "", { quiet: true, log: true });

  switch (row.layout) {
    case "accumulation":
      if (row.state === "met") return face(v(row.value), "", { done: true });
      return face(row.value == null ? "—" : v(row.value), "/ " + v(row.target));
    case "ceiling":
      if (row.over) return face(v(row.value), "over " + v(row.target), { over: true });
      return face(v(row.value || 0), "/ " + v(row.target));
    case "event": {
      const n = row.value || 0;
      if (n === 0) return face("None today", "", { done: true });
      if (n > row.target) return face(v(n), "over " + v(row.target), { over: true });
      return face(v(n), "/ " + v(row.target));
    }
    case "week":
      return face((row.done || 0) + " of " + row.need, "this week", { done: !!row.weekMet });
    case "month":
      if (!row.logged) return face("Nothing yet", "this month", { quiet: true });
      return face(v(row.value), row.filledPct >= 100 ? "" : "/ " + v(row.target), { done: row.filledPct >= 100 });
    default:
      return face(v(row.value), "");
  }
}

function face(valueText, target, { quiet = false, warn = false, done = false, over = false, log = false } = {}) {
  return { value: valueText, target, quiet, warn, done, over, log };
}

/**
 * The one action under the dial, from dayView's `next`: log the biggest habit waiting on you, and
 * say what the day reaches when you do; else catch up a week behind its pace; else nothing. Pause
 * being off takes its place, because nothing else on the screen can be trusted until it is fixed.
 */
export function primaryAction(view, { alert = null } = {}) {
  if (alert && alert.kind === "pause-off") return null;
  const n = view && view.next;
  if (!n) return null;
  const name = String(n.name || "habit").toLowerCase();
  if (n.kind === "log") {
    const reach = n.gain > 0 ? "  ·  reach " + (view.banked + n.gain) : "";
    return { kind: "log", habitId: n.habitId, label: "Log " + name + reach };
  }
  if (n.kind === "catch-up") {
    return { kind: "catch-up", habitId: n.habitId, label: n.name + "  ·  " + n.need + " behind pace" };
  }
  return null;
}

/**
 * The quiet line under the dial when there is no action: a perfect day says so, otherwise the hours
 * left, otherwise nothing.
 */
export function restLine(view, hoursLeft) {
  if (!view) return null;
  if (view.banked >= 100) return "A perfect day. Nothing left to do.";
  if (view.next) return null;
  return hoursLeft ? hoursLeft + "h left today" : null;
}

/** What the dial is read out as, since a ring of arcs says nothing to a screen reader. */
export function dialLabel(view) {
  const base = view.banked + " of 100 today";
  return view.potential > view.banked
    ? base + ", up to " + view.potential + " if you log the rest. Opens the score."
    : base + ". Opens the score.";
}

/**
 * The score sheet's title and the line under it. The title is the banked number, the same one the
 * dial shows; the line says what is still on the table, or that nothing is waiting on a log.
 */
export function scoreHeadline(view) {
  const title = view.banked + " of 100";
  if (view.potential > view.banked) return { title, sub: "Up to " + view.potential + " tonight if you log the rest." };
  if (view.banked >= 100) return { title, sub: "A perfect day." };
  return { title, sub: "Nothing is waiting on a log." };
}

/**
 * The score sheet's meter list. In the dial's order, so the two read as one picture; each bar's
 * length is what the habit is worth (the longest is full width), its fill what it has earned, in
 * whole points. What a habit past its goal adds for a short one sits under its own bar (`extra`,
 * as long as the same points on the bar), and the fills and extras add up to the headline. A
 * waiting row reads "Not logged" on an empty, faded track.
 */
export function scoreMeters(view, explained) {
  const byId = new Map(explained.lines.map((l) => [l.habitId, l]));
  const rowsById = new Map(view.rows.map((r) => [r.habitId, r]));
  const order = view.segments.map((s) => s.key).filter((id) => byId.has(id));
  const maxWorth = Math.max(1, ...order.map((id) => byId.get(id).worth));
  return order.map((id) => {
    const line = byId.get(id);
    const row = rowsById.get(id);
    const pending = !!(row && row.awaiting);
    const quiet = pending && !(line.earned > 0);
    return {
      habitId: id,
      name: line.name,
      category: line.category,
      hue: line.hue,
      worth: line.worth,
      earned: line.earned,
      pending,
      quiet,
      width: line.worth / maxWorth,
      fill: line.earned / line.worth,
      extra: line.extra,
      extraWidth: line.extra / line.worth,
      extraText: line.extraText,
      valueText: quiet ? "Not logged" : line.earned + " / " + line.worth,
      sentence: line.sentence,
    };
  });
}

/**
 * The bonus, as one line under the meters, named by the habits that earned it. Silent on a day with
 * none. Bonus sits beside the score rather than inside it, and it is what breaks a tie on the board.
 */
export function bonusNote(explained, hero) {
  const banked = Math.round(explained.bonus || 0);
  const withheld = Math.round((hero && hero.bonus && hero.bonus.withheld) || 0);
  if (!(banked > 0) && !(withheld > 0)) return null;
  const names = [...new Set(explained.bonusFrom || [])];
  const parts = [];
  if (banked > 0) {
    parts.push(names.length
      ? "You beat your " + joinNames(names) + " target" + (names.length === 1 ? "" : "s") + "."
      : "You beat a target.");
    parts.push("Bonus sits beside your score and breaks ties.");
  }
  if (withheld > 0) parts.push(withheld + " more is held back while a target steps down.");
  return { amount: banked > 0 ? "+" + banked : "+0", text: parts.join(" ") };
}
