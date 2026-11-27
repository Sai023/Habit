// workoutsheet.js — today's session, one set at a time.
//
// ---- What it is for ----
//
// Two people have personal programs written as documents. This puts today's session from that
// document on screen and takes the reps against it as they go, so the document stops being a
// thing to remember and the history stops being a thing to reconstruct.
//
// ---- The one design rule ----
//
// A set costs one tap. Everything here follows from that. The number a set opens on is what you
// did last time (or the program's floor), so "Done" is the whole interaction when nothing changed;
// "+" then "Done" when you beat it. One set is active at a time, big enough to hit with a wet thumb,
// and banking it moves you on and starts the rest clock without being asked. Tapping any other
// set makes it the active one, so nothing is trapped behind an order.
//
// ---- What survives closing the app ----
//
// Everything banked, until Finish. The draft lives in localStorage keyed on the day and the
// session, so a phone that locks mid-workout — which is every phone, mid-workout — reopens on the
// same set. Finish writes the log and clears the draft; Cancel keeps it, because a set you did is
// a set you did whether or not you finished the session.
//
// ---- Rope days ----
//
// Ivan's rope sessions are intervals, not sets: a length of work, a length of rest, a number of
// rounds, all stepping up by which week of the program he is in. That is a timer, not a stepper,
// and it gets its own screen below. The core finisher that follows it is an ordinary sets session
// and reuses the ordinary screen.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { confirmSheet } from "./confirmsheet.js";
import { finishWorkout } from "../store.js";
import { caps, openVideo } from "../bridge.js";
import {
  planFor, intervalsFor, lastSession, prefill, prescription, unitOf, isComplete, progress,
  sessionsOf, restDaysOf, personalBests, beatsBest, recordList, workoutInsights, MIN_INSIGHT_SESSIONS,
} from "../workout.js";
import * as fmt from "./format.js";
import { keepScreenOn } from "../bridge.js";
import { loadDraft, saveDraft, clearDraft, draftProgress, draftsInProgress } from "./workoutdraft.js";
import { layerHeader, closeIcon } from "./layer.js";
import { nextSet, canSkip, sessionSub, setName, unitWords, amount, lastTimeLine, exerciseRows, setToOpen } from "../sessionv2.js";
import { weekStrip, paceLine, hubSub, weeklyTarget, scheduleRows, doneThisWeek, todaySub, bestLines, trainingStats, trainingNotes, trainingHint } from "../workoutv2.js";
import { sourceFor } from "../habits.js";

/** " reps", "s", " taps" — the unit as it follows a number. */
/**
 * The window a workout ran in: from Go (or, for a draft from before there was a Go, the sheet's
 * first open — unless that was hours before the first set, in which case five minutes before it;
 * a sheet glanced at in the morning does not start an evening workout) to now.
 */
function sessionClock(openedAt, exercisesOut) {
  const banked = exercisesOut.flatMap((x) => (x.at || []).filter((t) => Number.isFinite(t)));
  const first = banked.length ? Math.min(...banked) : null;
  const STALE_MS = 3 * 60 * 60 * 1000;
  const base = Number.isFinite(openedAt) ? openedAt : (first !== null ? first - 5 * 60 * 1000 : Date.now());
  const startedAt = first !== null && first - base > STALE_MS ? first - 5 * 60 * 1000 : base;
  return { startedAt, endedAt: Date.now() };
}

/**
 * Whether this person wears a watch, remembered on the phone. "none" once they have said so;
 * anything else means the preflight mentions it. A phone-level fact, not a group one.
 */
const WATCH_KEY = "wo-watch";
function watchPref() {
  try { return localStorage.getItem(WATCH_KEY) || "yes"; } catch { return "yes"; }
}
function setWatchPref(v) {
  try { localStorage.setItem(WATCH_KEY, v); } catch { /* unavailable */ }
}

/**
 * Before the first set: the two things worth saying, and Go.
 *
 * ---- Why a screen of its own ----
 *
 * A watch samples the heart every few minutes until a workout is running ON it, and every second
 * once one is. The difference between "wearing a watch" and "started the workout on the watch
 * too" is the difference between three readings and nine hundred, and no amount of engine can
 * make up the gap afterwards. So it is said here, once, before anything is banked — with the
 * session named, so the person picks the matching one on their wrist. And the screen stays on,
 * because a set is thirty seconds of not looking at the phone.
 *
 * One tap for the common case. Somebody without a watch says so once and is not asked again.
 */
function preflight(watchType, onGo, onPaint) {
  const pref = watchPref();
  return el("div.wo-preflight",
    el("h2.sec-title", "Before you start"),
    // Named by the WATCH's own workout type, not the session's: the person is about to scroll a
    // list on their wrist, and "Push + Core" is not on it.
    pref !== "none"
      ? el("p.wo-pre-line", el("span.wo-pre-ic", "\u231A"),
          el("span", "Put your watch on and start ", el("b", watchType), " on it too \u2014 the app lays its heart rate over each set afterwards."))
      : null,
    el("p.wo-pre-line", el("span.wo-pre-ic", "\uD83D\uDCF1"),
      el("span", "The screen stays on until you finish. Done ends a set; the rest clock starts the next.")),
    el("button.tap.wo-go", { onclick: onGo }, "Go \u2192"),
    el("button.link.sec-note", {
      onclick: () => { setWatchPref(pref === "none" ? "yes" : "none"); onPaint(); },
    }, pref === "none" ? "I\u2019m wearing a watch" : "No watch today"),
  );
}

function unitSuffix(ex) {
  const u = unitOf(ex);
  return u === "s" ? "s" : " " + u;
}

/** "0:47" */
function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/** A short buzz where the phone allows one. Silent failure everywhere else. */
function buzz(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* not a phone */ }
}

/**
 * The program, and every session in it. Today's is suggested; any can be started.
 *
 * ---- Why a hub and not "today's session" ----
 *
 * The first cut opened straight into whatever the schedule said today was, and on a rest day it
 * opened into a screen that said so. Which is fine until Monday's session happens on Tuesday —
 * which it will, because life — and the app has no way to take it. The schedule is the
 * document's suggestion; the job is to keep the record. So this lists every session, says which
 * one today suggests, and starts whichever is tapped. What gets logged is that session on the
 * day it was actually done.
 */
export function openWorkoutSheet(host, { state, program, me, today, onDone, onChooseProgram, onHistory = null, v2 = false, habit = null }) {
  // Whatever screen is on the sheet owns its clocks. Closing the sheet by any route (a button, the
  // backdrop, the phone's Back) stops them, so nothing buzzes or holds the screen awake after.
  let leaving = null;
  const onLeave = (stopClocks) => { leaving = stopClocks; };
  const sheet = openSheet(host, {
    onClose: () => { if (leaving) leaving(); if (onDone) onDone(); },
    variant: v2 ? "v2" : null,
  });
  if (v2) hubV2(sheet, { state, program, me, today, onChooseProgram, onHistory, habit, v2: true, onLeave });
  else hub(sheet, { state, program, me, today, onChooseProgram, onLeave });
}

/** The top of a v2 session screen: leave on the left, then what you are in and how far. */
function sessionTop(title, sub, onLeaveTap) {
  return el("div.ses-top",
    el("button.v2-close", { type: "button", "aria-label": "Leave the session. What you have done is kept.", onclick: onLeaveTap }, closeIcon()),
    el("div.ses-top-text", el("h2.ses-title", title), el("p.ses-sub", sub)));
}

/**
 * The v2 Workouts layer: the program hub. The week as seven days, the pace in words, today's
 * session, one left half done, every session where it sits in the week, and the records. Starting a
 * session hands over to the same session screens as before, drawn in the layered frame; their Back
 * comes here. The words are workoutv2.js (tested).
 */
function hubV2(sheet, ctx) {
  const { state, program, me, today, onChooseProgram, onHistory, habit } = ctx;
  const plan = planFor(program, today);
  const sessions = sessionsOf(program).map((x) => x.session);
  const target = weeklyTarget(state, habit, me, today);
  const strip = weekStrip(state, habit, me, today);
  const done = strip.reduce((n, d) => n + d.done, 0);
  const source = habit ? sourceFor(state, habit, me) : null;
  const drafts = draftsInProgress(program, sessions, today);
  const rows = scheduleRows(program, today, doneThisWeek(state, me, today));
  const bests = bestLines(recordList(personalBests(state, me, program)), 3);
  const insights = workoutInsights(state, me, program, today);
  const stats = trainingStats(insights);
  const notes = trainingNotes(insights);

  function start(session) {
    const args = { ...ctx, session, back: () => hubV2(sheet, ctx) };
    if (session.kind === "intervals") ropeSession(sheet, args);
    else if (session.kind === "video") videoSession(sheet, args);
    else setsSession(sheet, args);
  }

  sheet.paint(
    el("div.wo.wo-v2",
      layerHeader({ title: "Workouts", sub: hubSub(target, habit ? habit.period : null, program), onClose: () => sheet.close(), grabber: false }),

      el("div.wo-week", { role: "list", "aria-label": done + " sessions this week" },
        strip.map((d) => el("span.wo-day" + (d.done ? ".is-done" : "") + (d.isToday ? ".is-today" : "") + (d.isFuture ? ".is-future" : ""),
          { role: "listitem", "aria-label": d.day + (d.done ? ", done" : "") },
          el("i"), el("span", d.letter)))),
      el("p.wo-pace", paceLine(habit, done, target, today, source)),

      plan && plan.session
        ? el("div.wo-today",
            el("span.wo-eyebrow", "Today's session"),
            el("b.wo-today-name", plan.session.name),
            el("span.wo-today-sub", todaySub(state, me, plan.session, today)),
            el("button.v2-cta.is-block", { type: "button", onclick: () => start(plan.session) }, "Start session"))
        : el("div.wo-today.is-rest",
            el("span.wo-eyebrow", "Today"),
            el("b.wo-today-name", (plan && plan.rest) || "Rest day"),
            el("span.wo-today-sub", (plan && plan.note) || "Or pick any session below. It counts on the day you do it.")),

      drafts.map(({ session, at }) => el("div.wo-draft",
        el("span.wo-draft-text",
          el("b", session.name + ", half done"),
          el("span", at.of ? at.done + " of " + at.of + " sets" : at.done + " rounds")),
        el("button.v2-pill.is-outline", { type: "button", onclick: () => start(session) }, "Resume"))),

      el("div.v2-sec-head", el("b", "All sessions")),
      el("div.wo-rows", rows.map((r) => el(r.session ? "button.wo-row" : "div.wo-row.is-rest",
        r.session ? { type: "button", onclick: () => start(r.session) } : {},
        el("span.wo-row-name", r.days.split(" · ")[0] + " · " + r.name),
        el("span.wo-row-note" + (r.isToday ? ".is-today" : r.done ? ".is-done" : ""), r.note)))),

      bests.length
        ? [
            el("div.v2-sec-head", el("b", "Personal bests")),
            el("div.wo-rows", bests.map((b) => el("div.wo-row",
              el("span.wo-row-name", b.name),
              el("span.wo-row-note", el("b", b.value), " · " + b.when)))),
          ]
        : null,

      stats.length
        ? [
            el("div.v2-sec-head", el("b", "Your training"), el("span", "on " + program.name)),
            el("div.wo-tstats", stats.map((t) => el("div.wo-tstat", el("b", t.value), el("span", t.label)))),
            notes.length
              ? el("div.wo-rows", notes.map((n) => el("div.wo-note", el("span", n.label), el("p", n.text))))
              : null,
            trainingHint(insights) ? el("p.v2-note", trainingHint(insights)) : null,
          ]
        : null,

      program.before
        ? el("details.wo-before", el("summary", program.before.title), el("ul.wo-before-list", program.before.points.map((pt) => el("li", pt))))
        : null,

      el("div.v2-board-links",
        onHistory && ((state.workouts && state.workouts.get(me)) || []).length
          ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); onHistory(); } }, "Every workout")
          : null,
        onChooseProgram ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); onChooseProgram(); } }, "Change program") : null),
    ),
  );
}

/**
 * What the record says about you, in a handful of tiles.
 *
 * Nothing here unless there is something to say: a person one session in gets the session count
 * and nothing that pretends to be a pattern. Favourite and least favourite are said for what they
 * are — finished in full, and cut short — because the app cannot read minds and should not act
 * as though it can. See workoutInsights for the definitions.
 */
function trainingBlock(ins) {
  if (!ins || !ins.sessions) return null;
  const tiles = [];
  const tile = (n, label, cls = "") => el("div.wo-stat" + cls, el("b", String(n)), el("span", label));

  tiles.push(tile(ins.sessions, ins.sessions === 1 ? "session" : "sessions"));
  if (ins.streakWeeks >= 2) tiles.push(tile(ins.streakWeeks, "weeks in a row", ".is-hot"));
  else if (ins.recent) tiles.push(tile(ins.recent, "in 30 days"));
  if (ins.sets) tiles.push(tile(ins.sets, "sets banked"));
  if (ins.volume.reps) tiles.push(tile(ins.volume.reps.toLocaleString(), "reps lifted"));
  if (ins.volume.seconds >= 60) tiles.push(tile(Math.round(ins.volume.seconds / 60), "minutes held"));
  if (ins.rope && ins.rope.rounds) tiles.push(tile(ins.rope.rounds, "rope rounds"));
  if (ins.classes && ins.classes.minutes) tiles.push(tile(ins.classes.minutes, "minutes on the mat"));

  const lines = [];
  if (ins.classes && ins.classes.favourite && ins.classes.favourite.count >= 2) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "💚 Most done"),
      el("span", ins.classes.favourite.name + " \u2014 " + ins.classes.favourite.count + " times"),
    ));
  }
  if (ins.classes && ins.classes.feeling) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "💬 Lately"),
      el("span", ins.classes.feeling === "hard" ? "The last few felt hard. A rest day is part of the plan."
        : ins.classes.feeling === "easy" ? "The last few felt easy. The intermediate classes are there when you want them."
        : "The last few felt about right."),
    ));
  }
  if (ins.favourite) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "💚 Favourite"),
      el("span", ins.favourite.name + " \u2014 never cut short"),
    ));
  }
  if (ins.leastFavourite) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "😒 Least favourite"),
      el("span", ins.leastFavourite.name + " \u2014 finished " + Math.round(ins.leastFavourite.rate * 100) + "% of its sets"),
    ));
  }
  if (ins.mostImproved) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "📈 Most improved"),
      el("span", ins.mostImproved.name + " \u2014 " + ins.mostImproved.from + " \u2192 " + ins.mostImproved.to
        + " (+" + Math.round(ins.mostImproved.gain * 100) + "%)"),
    ));
  }
  if (ins.busiestDay) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "📅 Your day"),
      el("span", ins.busiestDay.day + " \u2014 " + ins.busiestDay.count + " sessions there, whatever the plan says"),
    ));
  }
  if (ins.rope && ins.rope.longestWork) {
    lines.push(el("p.wo-fact",
      el("span.wo-fact-k", "🔥 Longest interval"),
      el("span", ins.rope.longestWork + "s of work, week " + ins.rope.week + " of the progression"),
    ));
  }

  // The records, compactly. Best single set per exercise, newest first.
  const records = recordList(ins.pbs, 6);

  return el("div.wo-training",
    el("h2.sec-title", "Your training"),
    el("div.wo-stats", tiles),
    lines.length ? el("div.wo-facts", lines) : null,
    records.length
      ? el("details.wo-records",
          el("summary", "Personal bests \u00b7 " + ins.pbs.size),
          el("div.wo-record-list", records.map((r) => el("div.wo-record",
            el("span.wo-record-name", r.name),
            el("b.wo-record-n", r.set.value + (r.unit === "s" ? "s" : r.unit === "rounds" ? " rounds" : "")),
            el("span.wo-record-when", fmt.dayLabel(r.set.day).split(",")[0]),
          ))),
        )
      : null,
    ins.sessions < MIN_INSIGHT_SESSIONS
      ? el("p.note-inline", "Favourites and patterns appear after " + MIN_INSIGHT_SESSIONS + " sessions.")
      : null,
  );
}

function hub(sheet, ctx) {
  const { state, program, me, today, onChooseProgram, onHistory } = ctx;
  const plan = planFor(program, today);
  const suggested = plan && plan.session ? plan.session.id : null;
  const sessions = sessionsOf(program);
  const rests = restDaysOf(program);

  function start(session) {
    const args = { ...ctx, session, back: () => hub(sheet, ctx) };
    if (session.kind === "intervals") ropeSession(sheet, args);
    else if (session.kind === "video") videoSession(sheet, args);
    else setsSession(sheet, args);
  }

  /** One line about the last time this session was done, or that it has not been. */
  function lastLine(session) {
    const last = lastSession(state, me, session.id, null);
    if (!last) return "not done yet";
    const sets = (last.exercises || []).reduce((n, e) => n + e.sets.filter(Number.isFinite).length, 0);
    // A class says how it felt, and its minutes only when it was cut short — the row already
    // says how long the class is.
    const what = Number.isFinite(last.minutes)
      ? [last.minutes !== session.minutes ? last.minutes + " min" : null, last.effort ? EFFORT[last.effort] : null].filter(Boolean).join(" \u00b7 ") || "done"
      : Number.isFinite(last.rounds) ? last.rounds + " rounds" : sets + " sets";
    return "last " + fmt.dayLabel(last.day) + " \u00b7 " + what;
  }

  /** The rope session's line names the week's stage rather than its sets. */
  function ropeLine(session) {
    const rx = intervalsFor(program, session, today);
    return rx ? "Week " + rx.week + " \u00b7 " + rx.name : "";
  }

  const subFor = (session) => {
    // Half done beats everything else the line could say: it is the one fact that changes what
    // the next tap does.
    const at = draftProgress(program, session, today);
    if (at) return "In progress \u00b7 " + (at.of ? at.done + " of " + at.of + " sets" : at.done + " rounds");
    return session.kind === "intervals"
      ? ropeLine(session)
      : session.kind === "video"
        ? session.minutes + " min \u00b7 " + lastLine(session)
        : session.exercises.length + " exercises \u00b7 " + lastLine(session);
  };

  sheet.paint(
    el("div.form.wo",
      el("div.sheet-head", el("span.sheet-title", program.name)),
      el("p.sheet-now", program.tagline),

      // The document's own warnings, collapsed but present. Somebody who has never trained is
      // one screen from a set of push-ups, and "stop at sharp joint pain" belongs on the way in.
      program.before
        ? el("details.wo-before",
            el("summary", program.before.title),
            el("ul.wo-before-list", program.before.points.map((pt) => el("li", pt))),
          )
        : null,

      el("h2.sec-title", "Today \u00b7 " + fmt.dayLabel(today).split(",")[0]),
      plan && plan.session
        ? el("button.tap.wo-start", { onclick: () => start(plan.session) },
            el("span.wo-start-name", "Start " + plan.session.name + " \u2192"),
            el("span.wo-start-sub", subFor(plan.session)),
          )
        : el("div.wo-rest-today",
            el("b", (plan && plan.rest) || "Rest"),
            plan && plan.note ? el("span", plan.note) : null,
            el("span", "Or pick any session below. It is logged on the day you do it."),
          ),

      trainingBlock(workoutInsights(state, me, program, today)),
      // The log the block above adds up, one workout at a time. Only once there is one.
      onHistory && ((state.workouts && state.workouts.get(me)) || []).length
        ? el("button.link.sec-note.wo-history", { onclick: () => { sheet.close(); onHistory(); } }, "Every workout \u2192")
        : null,

      el("h2.sec-title", "All sessions"),
      el("div.wo-sessions", sessions.map(({ session, days }) => el("button.wo-session"
        + (session.id === suggested ? ".is-today" : "")
        + (draftProgress(program, session, today) ? ".is-open" : "")
        + (session.kind === "video" ? ".has-thumb" : ""), { onclick: () => start(session) },
        session.kind === "video" ? thumb(session.video, "wo-session-thumb") : null,
        el("span.wo-session-main",
          el("span.wo-session-name", session.name),
          el("span.wo-session-sub", subFor(session)),
        ),
        el("span.wo-session-days", days.join(" \u00b7 ")),
        el("span.wo-session-go", "\u2192"),
      ))),

      rests.length
        ? el("div.wo-rests",
            el("p.wo-rests-line", rests.map((r) => r.day + " " + r.label).join(" \u00b7 ")),
            program.restNote
              ? el("details.wo-restnote", el("summary", "Why rest days matter"), el("p", program.restNote))
              : null,
          )
        : null,

      el("div.sheet-actions",
        el("button.ghost", { onclick: () => sheet.close() }, "Close"),
        onChooseProgram
          ? el("button.ghost", { onclick: () => { sheet.close(); onChooseProgram(); } }, "Change program")
          : null,
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Sets and circuits
// ---------------------------------------------------------------------------

function setsSession(sheet, { state, program, session, me, today, finisherOf = null, onFinished = null, historyId = null, back = null, v2 = false, onLeave = () => {} }) {
  // A finisher's sets are stored inside the rope day's event, so last time is looked up under the
  // rope's id rather than the finisher's own.
  const previous = lastSession(state, me, historyId || session.id, today);
  const exercises = session.exercises;
  const isCircuit = session.kind === "circuit";

  // draft[exerciseId] = [n, n, ...]  — banked sets. undefined slots are not yet done.
  const saved = loadDraft(program.id, session.id, today);
  const draft = (saved && saved.draft) || {};
  // The clock: when each set's work began (draftFrom) and when it was banked (draftAt), both
  // [exerciseId] -> [ms, ...]; when Go was tapped (startedAt); and whether it has been (live).
  // A finisher runs inside a rope day that already went through Go, so it is live from the start.
  const draftAt = (saved && saved.at) || {};
  const draftFrom = (saved && saved.from) || {};
  let startedAt = (saved && Number.isFinite(saved.startedAt)) ? saved.startedAt : null;
  let live = !!(saved && saved.live) || !!finisherOf || Object.keys(draft).length > 0;
  if (live && startedAt === null) startedAt = Date.now();
  // Exercises passed over with "Skip" (v2). Kept in the draft, so reopening keeps them passed over.
  const skipped = new Set(Array.isArray(saved && saved.skipped) ? saved.skipped : []);
  // Which set is active: the next unbanked one, exercise by exercise, or round by round in a circuit.
  let active = firstOpen();
  // The number in the active set's stepper. Starts on the prefill.
  let value = active ? prefill(exercises[active.ex], previous, active.set) : 0;
  let rest = null;       // { until: ms, total: s } while the rest clock runs
  let restTimer = null;
  // A timed set in progress: the plank you are holding right now. Counts up from Start; Stop
  // banks the seconds. The target is the low end of the prescription, and the phone buzzes when
  // it is reached so nobody has to watch the number — which was the whole point of asking for a
  // timer in the app rather than a stopwatch beside it.
  let hold = null;       // { startedAt: ms, target: s, reached: bool }
  let holdTimer = null;
  let busy = false;
  // Records as they stood when the session opened. Compared against, never updated mid-session,
  // so the second set that beats the old record is celebrated as beating it too — which is what
  // it did. The map is rebuilt from the log on the next open.
  const pbs = personalBests(state, me, program);
  // What just happened, for the one tile that should move. paint() rebuilds the DOM, so without
  // this every banked tile would replay its animation on every repaint.
  let just = null;       // { ex, set, pb: bool }

  function firstOpen() {
    return nextSet(exercises, draft, { circuit: isCircuit, skipped });
  }

  function persist() {
    saveDraft({ programId: program.id, sessionId: session.id, day: today, draft, at: draftAt, from: draftFrom, startedAt, live, skipped: [...skipped] });
  }

  /** Go: the workout begins now, the first set with it, and the screen stays on. */
  function go() {
    live = true;
    startedAt = Date.now();
    startSet(Date.now());
    keepScreenOn(true);
    persist();
    paint();
  }

  /** The active set's work begins — at Go, when the rest runs out, or on a tap of Start. */
  function startSet(when) {
    if (!active) return;
    const ex = exercises[active.ex];
    const from = draftFrom[ex.id] || (draftFrom[ex.id] = []);
    from[active.set] = when;
    persist();
  }
  function startedActive() {
    if (!active) return null;
    const from = (draftFrom[exercises[active.ex].id] || [])[active.set];
    return Number.isFinite(from) ? from : null;
  }

  function focus(ex, set) {
    just = null;
    if (hold) cancelHold();
    // Picked by hand is no longer skipped.
    if (skipped.delete(exercises[ex].id)) persist();
    active = { ex, set };
    const banked = draft[exercises[ex].id] || [];
    value = Number.isFinite(banked[set]) ? banked[set] : prefill(exercises[ex], previous, set);
    // A set picked by hand, not yet done, starts now — unless the rest clock is still running,
    // in which case it starts when that ends.
    if (live && !Number.isFinite(banked[set]) && !rest && startedActive() === null) startSet(Date.now());
    paint();
  }

  function bank() {
    if (!active) return;
    const ex = exercises[active.ex];
    const list = draft[ex.id] || (draft[ex.id] = []);
    list[active.set] = value;
    const when = draftAt[ex.id] || (draftAt[ex.id] = []);
    when[active.set] = Date.now();
    // A set done straight after the last one, with the rest clock still running, began when
    // the last one ended: they did not rest. Otherwise its start was already stamped.
    const from = draftFrom[ex.id] || (draftFrom[ex.id] = []);
    if (!Number.isFinite(from[active.set])) from[active.set] = lastEnd() ?? startedAt ?? Date.now();
    persist();
    const pb = beatsBest(pbs, ex.id, value);
    just = { ex: active.ex, set: active.set, pb };
    // A record gets a longer, different buzz than a set. It is the one moment in a workout worth
    // a phone's attention, and it should feel unlike the other fourteen.
    buzz(pb ? [40, 30, 40, 30, 120] : 20);
    // Move on, and start the clock. Between sets of one exercise the rest is the session's; a
    // circuit rests only between ROUNDS, which is the same "set index" across every exercise.
    // The old screen goes back to the first open set; v2 carries on from the one just done.
    const next = v2 ? nextSet(exercises, draft, { circuit: isCircuit, skipped, after: active }) : firstOpen();
    const roundEnded = isCircuit && (!next || next.set !== active.set);
    const startClock = isCircuit ? roundEnded : true;
    active = next;
    value = active ? prefill(exercises[active.ex], previous, active.set) : 0;
    if (startClock && active) startRest(session.restSeconds || 60);
    // A circuit moves straight to the next exercise: its work begins now.
    else if (active) startSet(Date.now());
    paint();
  }

  /** v2: pass over the exercise on screen. It comes back once everything else is done. */
  function skipExercise() {
    if (!active) return;
    if (hold) cancelHold();
    stopRest();
    just = null;
    skipped.add(exercises[active.ex].id);
    active = nextSet(exercises, draft, { circuit: isCircuit, skipped, after: active });
    value = active ? prefill(exercises[active.ex], previous, active.set) : 0;
    if (live && active && startedActive() === null) startSet(Date.now());
    persist();
    paint();
  }

  /** When the most recently banked set ended, or null before the first. */
  function lastEnd() {
    let best = null;
    for (const ex of exercises) {
      for (const t of draftAt[ex.id] || []) if (Number.isFinite(t) && (best === null || t > best)) best = t;
    }
    return best;
  }

  function startHold(ex) {
    stopRest();
    hold = { startedAt: Date.now(), target: ex.seconds ? ex.seconds[0] : 0, reached: false };
    startSet(hold.startedAt);
    buzz(20);
    paint();
    holdTimer = setInterval(tickHold, 250);
  }

  /** The clock, moved in place; the one structural change is the target being reached. */
  function tickHold() {
    if (!hold) return;
    const elapsed = (Date.now() - hold.startedAt) / 1000;
    const clockEl = document.querySelector(".wo-hold-clock");
    if (clockEl) clockEl.textContent = clock(elapsed);
    if (!hold.reached && hold.target && elapsed >= hold.target) {
      hold.reached = true;
      buzz([80, 40, 80]);
      const wrap = document.querySelector(".wo-hold");
      if (wrap) wrap.classList.add("is-reached");
      const line = document.querySelector(".wo-hold-target");
      if (line) line.textContent = "target reached — keep going or stop";
    }
  }

  /** Stop, and bank what was held. */
  function stopHold() {
    if (!hold) return;
    const elapsed = Math.round((Date.now() - hold.startedAt) / 1000);
    clearInterval(holdTimer);
    holdTimer = null;
    hold = null;
    value = elapsed;
    bank();
  }

  /** Abandon the hold without banking — a false start, a phone call. */
  function cancelHold() {
    clearInterval(holdTimer);
    holdTimer = null;
    hold = null;
    paint();
  }

  function startRest(seconds) {
    stopRest();
    rest = { until: Date.now() + seconds * 1000, total: seconds };
    // The clock and its bar are updated IN PLACE, four times a second. Rebuilding the sheet on
    // every tick was the cause of a bug worth writing down: paint() recreates every element, and
    // a recreated element restarts its CSS animation — so the "new personal best" banner and the
    // set-tile pop, both meant to play once, replayed every 250ms for the length of the rest and
    // strobed. Only the end of the rest is a structural change; only that calls paint().
    restTimer = setInterval(() => {
      if (!rest) return;
      if (Date.now() >= rest.until) {
        buzz([60, 40, 60]);
        stopRest();
        // The rest is over: the next set's work begins now, unless Start moves it later.
        startSet(Date.now());
        paint();
        return;
      }
      tickRest();
    }, 250);
  }

  /** The active set's own clock, moved in place once a second. */
  let workTimer = setInterval(() => {
    const from = startedActive();
    const clockEl = document.querySelector(".wo-work-clock");
    if (clockEl && from !== null && !rest) clockEl.textContent = clock((Date.now() - from) / 1000);
    const subEl = v2 ? document.querySelector(".ses-sub") : null;
    if (subEl) subEl.textContent = headerSub();
  }, 1000);

  /** The two things that move during a rest, moved without touching anything else. */
  function tickRest() {
    if (!rest) return;
    const left = (rest.until - Date.now()) / 1000;
    const clockEl = document.querySelector(".wo-rest-clock");
    const barEl = document.querySelector(".wo-rest-bar > i");
    if (clockEl) clockEl.textContent = clock(left);
    if (barEl) barEl.style.width = Math.max(0, Math.min(100, (left / rest.total) * 100)) + "%";
    const ringEl = document.querySelector(".ses-ring");
    if (ringEl) ringEl.style.setProperty("--p", String(restShare()));
  }
  /** How much of the rest is left, 0 to 1, for the ring. */
  function restShare() {
    return rest ? Math.max(0, Math.min(1, (rest.until - Date.now()) / 1000 / rest.total)) : 0;
  }
  function headerSub() {
    return (finisherOf ? finisherOf + " · " : "")
      + sessionSub({ exercises, active, circuit: isCircuit, live, startedAt });
  }
  function stopRest() {
    if (restTimer) clearInterval(restTimer);
    restTimer = null;
    rest = null;
  }
  // A closed sheet must not leave a clock ticking into a DOM that is gone — nor the screen held.
  const stopAllClocks = () => {
    stopRest();
    if (holdTimer) clearInterval(holdTimer);
    holdTimer = null; hold = null;
    if (workTimer) clearInterval(workTimer);
    workTimer = null;
    keepScreenOn(false);
  };
  onLeave(stopAllClocks);

  async function finish() {
    if (busy) return;
    const done = progress(session, draft);
    if (!isComplete(session, draft)) {
      const ok = await confirmSheet(document.body, {
        title: "Finish with " + done.done + " of " + done.of + " sets?",
        body: "It still counts as a workout. The sets you skipped just won't be in the history.",
        confirmLabel: "Finish", cancelLabel: "Keep going", v2,
      });
      if (!ok) return;
    }
    busy = true; paint();
    try {
      const exercisesOut = exercises.map((ex) => ({
        id: ex.id,
        sets: (draft[ex.id] || []).slice(0, ex.sets).map((n) => (Number.isFinite(n) ? n : null)),
        at: (draft[ex.id] || []).slice(0, ex.sets).map((n, i) => (Number.isFinite(n) ? ((draftAt[ex.id] || [])[i] ?? null) : null)),
        from: (draft[ex.id] || []).slice(0, ex.sets).map((n, i) => (Number.isFinite(n) ? ((draftFrom[ex.id] || [])[i] ?? null) : null)),
      }));
      const clockOut = sessionClock(startedAt, exercisesOut);
      if (onFinished) {
        // A finisher hands its sets back to the rope session, which writes one event for the day.
        await onFinished(exercisesOut, clockOut);
      } else {
        await finishWorkout({ programId: program.id, sessionId: session.id, day: today, exercises: exercisesOut, ...clockOut });
      }
      clearDraft(session.id);
      stopAllClocks();
      sheet.close();
    } catch (err) {
      busy = false;
      paint();
      const { showProblem } = await import("./problem.js");
      showProblem("Couldn't save the workout: " + (err && err.message ? err.message : err));
    }
  }

  function setTile(ex, exIndex, setIndex) {
    const banked = draft[ex.id] || [];
    const isActive = active && active.ex === exIndex && active.set === setIndex;
    const done = Number.isFinite(banked[setIndex]);
    const shown = done ? banked[setIndex] : prefill(ex, previous, setIndex);
    const isJust = just && just.ex === exIndex && just.set === setIndex;
    const pbTile = done && beatsBest(pbs, ex.id, banked[setIndex]);
    return el("button.wo-set" + (done ? ".is-done" : "") + (isActive ? ".is-active" : "")
      + (isJust ? ".is-just" : "") + (pbTile ? ".is-pb" : ""), {
      onclick: () => focus(exIndex, setIndex),
      "aria-label": "Set " + (setIndex + 1) + (done ? ", done, " + shown : "") + (pbTile ? ", a personal best" : ""),
    },
      el("span.wo-set-n", String(shown)),
      el("span.wo-set-i", pbTile ? "PB" : done ? "✓" : String(setIndex + 1)),
    );
  }

  /** The stepper's number, and the by-hand button that repeats it, without a repaint. */
  function showValue(ex) {
    const n = document.querySelector(".wo-active .wo-value-n");
    if (n) n.textContent = String(value);
    if (ex.seconds) {
      const byHand = document.querySelector(".wo-active .wo-done.tap-quiet");
      if (byHand) byHand.textContent = "Enter " + value + "s by hand";
    }
  }

  function activeControl(ex) {
    const unit = unitOf(ex);
    const step = ex.seconds ? 5 : 1;
    const setLabel = active ? " · set " + (active.set + 1) + " of " + ex.sets : "";

    // A timed exercise gets a clock. Running: the count and Stop, nothing else on the panel, so
    // the one tap a person makes while shaking on a plank cannot land on the wrong control.
    if (ex.seconds && hold) {
      return el("div.wo-active.wo-hold" + (hold.reached ? ".is-reached" : ""),
        el("div.wo-hold-face",
          el("b.wo-hold-clock", clock((Date.now() - hold.startedAt) / 1000)),
          el("span.wo-hold-target", hold.reached ? "target reached — keep going or stop" : "target " + hold.target + "s"),
        ),
        el("button.tap.wo-done", { onclick: stopHold }, "Stop" + setLabel),
        el("button.link", { onclick: cancelHold }, "Cancel this hold"),
      );
    }

    const from = startedActive();
    return el("div.wo-active",
      // The set's own clock, and Start for the person who rested longer than the clock. Not for
      // a timed hold, which has a clock of its own below.
      !ex.seconds && live
        ? el("div.wo-work",
            rest
              ? el("span.wo-work-k", "Next set after the rest")
              : el("span.wo-work-k", "Working ", el("b.wo-work-clock", from !== null ? clock((Date.now() - from) / 1000) : "0:00")),
            !rest ? el("button.link", { onclick: () => { startSet(Date.now()); paint(); } }, "Start now") : null,
          )
        : null,
      // Timed: Start is the way in. The stepper stays below it for a hold timed elsewhere, or a
      // number to correct — the same set can be typed as well as timed.
      ex.seconds
        ? el("button.tap.wo-done.wo-start", { onclick: () => startHold(ex) }, "\u25B6 Start hold" + setLabel)
        : null,
      // The number is moved IN PLACE. A tap on plus or minus changes exactly two strings — the
      // value and, for a timed set, the button that repeats it — and rebuilding the sheet for
      // that was what sent the reader to the top of it on every tap.
      el("div.wo-stepper",
        el("button.step", { onclick: () => { value = Math.max(0, value - step); showValue(ex); }, "aria-label": "Less" }, "−"),
        el("div.wo-value", el("span.wo-value-n", String(value)), el("span.wo-unit", " " + unit + (ex.perSide ? "/side" : ""))),
        el("button.step", { onclick: () => { value += step; showValue(ex); }, "aria-label": "More" }, "+"),
      ),
      el("button.tap" + (ex.seconds ? ".tap-quiet" : "") + ".wo-done", { onclick: bank },
        (ex.seconds ? "Enter " + value + "s by hand" : "Done") + (ex.seconds ? "" : setLabel)),
    );
  }

  function exerciseCard(ex, i) {
    const isActiveEx = active && active.ex === i;
    const lastTime = previous && previous.exercises.find((e) => e.id === ex.id);
    // How to do it: open on the FIRST set of each exercise, folded on the rest. Read it once per
    // session, then it is out of the way of the number — and a person who has never done a hollow
    // body hold is told what one is before being asked how long they held it.
    const firstSet = isActiveEx && active.set === 0;
    return el("section.wo-ex" + (isActiveEx ? ".is-active" : ""),
      el("div.wo-ex-head",
        el("span.wo-ex-name", ex.name),
        el("span.wo-ex-rx", prescription(ex)),
      ),
      isActiveEx && ex.steps && ex.steps.length
        ? el("details.wo-howto", firstSet ? { open: true } : {},
            el("summary", "How to do it"),
            el("ol", ex.steps.map((step) => el("li", step))),
          )
        : null,
      el("div.wo-sets", Array.from({ length: ex.sets }, (_, s) => setTile(ex, i, s))),
      isActiveEx ? activeControl(ex) : null,
      // The cue while it is the thing you are doing; the watch-for underneath. It is a safety line
      // as often as a form line, so it is always shown on the active exercise.
      isActiveEx && ex.cue ? el("p.wo-cue", "💡 " + ex.cue) : null,
      isActiveEx && ex.watch ? el("p.wo-watch", "⚠ " + ex.watch) : null,
      // Last time and the record, on one line, so the two numbers that decide what to aim for
      // are beside the tiles that take the aim. The record is the best single set ever, with its
      // date — a number to beat is only motivating if you believe it is real.
      (lastTime && lastTime.sets.length) || pbs.get(ex.id)
        ? el("p.wo-last",
            lastTime && lastTime.sets.length
              ? el("span", "Last " + lastTime.sets.filter(Number.isFinite).join(" \u00b7 "))
              : el("span", "First time"),
            pbs.get(ex.id)
              ? el("span.wo-pb", " \u00b7 PB " + pbs.get(ex.id).set.value + unitSuffix(ex)
                  + " (" + fmt.dayLabel(pbs.get(ex.id).set.day).split(",")[0] + ")")
              : null,
          )
        : null,
      // The moment. Drawn once, on the card, for the set that just beat the record.
      just && just.pb && just.ex === i
        ? el("p.wo-newpb", "🏆 New personal best \u2014 " + (draft[ex.id] || [])[just.set] + unitSuffix(ex))
        : null,
    );
  }

  /** One set of the exercise on screen that is not the one being done: banked, or still to come. */
  function setRowV2(ex, i, s) {
    const banked = draft[ex.id] || [];
    const done = Number.isFinite(banked[s]);
    const n = done ? banked[s] : prefill(ex, previous, s);
    const best = done && beatsBest(pbs, ex.id, banked[s]);
    return el("button.ses-set" + (done ? ".is-done" : ""), {
      type: "button", onclick: () => focus(i, s),
      "aria-label": setName(s, isCircuit) + (done ? ", done, " : ", planned, ") + amount(ex, n) + (best ? ", a personal best" : ""),
    },
      el("span.ses-set-n", setName(s, isCircuit)),
      el("span.ses-set-v", amount(ex, n)),
      best ? el("span.ses-set-pb", "Best") : null,
      done ? el("span.ses-set-tick", { "aria-hidden": "true" }, "✓") : null,
    );
  }

  /** The set being done, made big: what it was last time, the number, and its clock. */
  function nowCardV2(ex) {
    const step = ex.seconds ? 5 : 1;
    const lastTime = previous && previous.exercises.find((e) => e.id === ex.id);
    const best = pbs.get(ex.id) ? pbs.get(ex.id).set.value : null;
    if (ex.seconds && hold) {
      return el("div.ses-now.wo-active.wo-hold" + (hold.reached ? ".is-reached" : ""),
        el("div.ses-now-head", el("b", setName(active.set, isCircuit)), el("span", lastTimeLine(ex, lastTime && lastTime.sets, best))),
        el("div.wo-hold-face",
          el("b.wo-hold-clock", clock((Date.now() - hold.startedAt) / 1000)),
          el("span.wo-hold-target", hold.reached ? "target reached — keep going or stop" : "target " + hold.target + "s")));
    }
    const from = startedActive();
    return el("div.ses-now.wo-active",
      el("div.ses-now-head", el("b", setName(active.set, isCircuit)), el("span", lastTimeLine(ex, lastTime && lastTime.sets, best))),
      el("div.ses-stepper",
        el("button.ses-round", { type: "button", "aria-label": "Less", onclick: () => { value = Math.max(0, value - step); showValue(ex); } }, "−"),
        el("div.ses-value", el("span.wo-value-n", String(value)), el("span.ses-unit", unitWords(ex))),
        el("button.ses-round", { type: "button", "aria-label": "More", onclick: () => { value += step; showValue(ex); } }, "+")),
      ex.seconds
        ? el("button.v2-quiet.is-block.wo-done.tap-quiet", { type: "button", onclick: bank }, "Enter " + value + "s by hand")
        : live && !rest
          ? el("p.ses-work", el("span", "Working ", el("b.wo-work-clock", from !== null ? clock((Date.now() - from) / 1000) : "0:00")),
              el("button.v2-link", { type: "button", onclick: () => { startSet(Date.now()); paint(); } }, "Start the clock now"))
          : null,
    );
  }

  function restCardV2() {
    if (!rest) return null;
    return el("div.ses-rest",
      el("span.ses-ring", { style: "--p:" + restShare(), "aria-hidden": "true" }),
      el("div.ses-rest-text",
        el("b", "Rest · ", el("span.wo-rest-clock", clock((rest.until - Date.now()) / 1000))),
        el("span", (isCircuit ? "Next round after the rest" : "Next set after the rest") + " · the phone buzzes")),
      el("button.v2-link", { type: "button", onclick: () => { stopRest(); startSet(Date.now()); paint(); } }, "Skip rest"),
    );
  }

  /** The one primary action, whatever the set on screen needs next. */
  function primaryV2(ex) {
    const named = setName(active.set, isCircuit).toLowerCase();
    if (ex.seconds && hold) {
      return [
        el("button.v2-cta.is-block", { type: "button", onclick: stopHold }, "Stop · " + named),
        el("button.v2-link", { type: "button", onclick: cancelHold }, "Cancel this hold"),
      ];
    }
    return ex.seconds
      ? el("button.v2-cta.is-block", { type: "button", onclick: () => startHold(ex) }, "Start hold · " + named)
      : el("button.v2-cta.is-block", { type: "button", onclick: bank }, "Done · " + named);
  }

  /**
   * v2: one exercise at a time. Its sets with the one being done made big, the rest clock, one
   * primary button, and under them the whole session, any part of which is a tap away.
   */
  function paintV2() {
    const done = progress(session, draft);
    const ex = active ? exercises[active.ex] : null;
    const complete = isComplete(session, draft);
    const fresh = done.done === 0;
    // Before Go nothing is "now": the list reads as what the session holds.
    const rows = exerciseRows(exercises, draft, live ? active : null, skipped);
    const leave = () => { stopAllClocks(); if (back) back(); else sheet.close(); };
    const record = just && just.pb ? exercises[just.ex] : null;

    sheet.paint(
      el("div.wo.v2g.ses",
        sessionTop(session.name, headerSub(), leave),
        el("div.ses-meter", { role: "progressbar", "aria-label": done.done + " of " + done.of + " sets done", "aria-valuemin": "0", "aria-valuemax": String(done.of), "aria-valuenow": String(done.done) },
          el("i", { style: "width:" + Math.round((done.done / Math.max(1, done.of)) * 100) + "%" })),

        fresh && session.intro ? el("p.ses-intro", session.intro) : null,
        fresh && program.warmup && !finisherOf ? el("p.ses-intro", el("b", "Warm up: "), program.warmup) : null,
        fresh && previous ? el("p.ses-intro", "Numbers start where you left them on " + fmt.dayLabel(previous.day) + ". Tap + when you beat one.") : null,

        !live ? preflight("Circuit training", go, paint) : null,

        record
          ? el("p.ses-pb", { role: "status" }, el("b", "New personal best"), " · " + record.name + ", " + amount(record, (draft[record.id] || [])[just.set]))
          : null,

        live && ex ? [
          el("h3.ses-ex", ex.name),
          ex.cue || ex.watch
            ? el("p.ses-cue",
                ex.cue ? el("span", ex.cue + " ") : null,
                ex.watch ? [el("b", "Watch for: "), ex.watch] : null)
            : null,
          ex.steps && ex.steps.length
            ? el("details.wo-howto", active.set === 0 ? { open: true } : {},
                el("summary", "How to do it"),
                el("ol", ex.steps.map((step) => el("li", step))))
            : null,
          el("div.ses-sets", Array.from({ length: ex.sets }, (_, s) => (s === active.set ? nowCardV2(ex) : setRowV2(ex, active.ex, s)))),
          restCardV2(),
          el("div.ses-actions",
            primaryV2(ex),
            !hold && canSkip(exercises, draft, active, skipped)
              ? el("button.v2-link.ses-skip", { type: "button", onclick: skipExercise }, "Skip this exercise")
              : null),
        ] : null,

        live && !ex ? el("p.ses-alldone", "Every set is banked. Finish to count the workout.") : null,

        el("div.v2-sec-head.ses-list-head", el("b", "This session"), el("span", done.done + " of " + done.of + " sets")),
        el("div.ses-list", rows.map((r) => el(live ? "button.ses-ex-row.is-" + r.state : "div.ses-ex-row.is-" + r.state,
          live ? { type: "button", onclick: () => focus(r.index, setToOpen(exercises[r.index], draft)) } : {},
          el("span.ses-ex-dot", { "aria-hidden": "true" }),
          el("span.ses-ex-name", r.name),
          el("span.ses-ex-note", r.note)))),

        live
          ? el("button." + (complete ? "v2-cta" : "v2-quiet") + ".is-block.ses-finish", { type: "button", onclick: finish, disabled: busy },
              busy ? "Saving…" : finisherOf ? "Finish " + session.name.toLowerCase() : "Finish workout")
          : null,
        el("p.ses-note", "Leaving keeps what you've banked. Finish writes it down and counts the workout."),
      ),
    );
  }

  function paint() {
    if (v2) return paintV2();
    const done = progress(session, draft);
    sheet.paint(
      el("div.form.wo",
        el("div.sheet-head",
          el("span.sheet-title", (finisherOf ? finisherOf + " · " : "") + session.name),
          el("span.wo-progress", done.done + " of " + done.of + (isCircuit ? " rounds" : " sets")),
        ),
        el("div.wo-bar", el("i", { style: "width:" + Math.round((done.done / Math.max(1, done.of)) * 100) + "%" })),
        session.intro ? el("p.sheet-now", session.intro) : null,
        // Warm-up, before the first set and only then. Once something is banked they have started.
        program.warmup && done.done === 0 && !finisherOf
          ? el("p.wo-warmup", "🔥 " + program.warmup)
          : null,
        previous ? el("p.note-inline", "Prefilled from " + fmt.dayLabel(previous.day) + ". Tap + when you beat it.") : null,

        !live ? preflight("Circuit training", go, paint) : null,

        rest
          ? el("div.wo-rest",
              el("div.wo-rest-row",
                el("span.wo-rest-label", "Rest"),
                el("b.wo-rest-clock", clock((rest.until - Date.now()) / 1000)),
                el("button.link", { onclick: () => { stopRest(); startSet(Date.now()); paint(); } }, "Skip"),
              ),
              // Drains left to right as the rest runs out. Motion is information here: a glance
              // at the bar says "nearly" without reading a number.
              el("div.wo-rest-bar", el("i", {
                style: "width:" + Math.max(0, Math.min(100, ((rest.until - Date.now()) / 1000 / rest.total) * 100)) + "%",
              })),
            )
          : null,

        live ? exercises.map(exerciseCard) : null,

        el("div.sheet-actions",
          el("button.ghost", { onclick: () => { stopAllClocks(); if (back) back(); else sheet.close(); } },
            back ? "\u2190 Back" : "Later"),
          el("button.tap" + (isComplete(session, draft) ? ".is-ready" : ""), { onclick: finish, disabled: busy },
            busy ? "Saving\u2026" : (finisherOf ? "Finish " + session.name.toLowerCase() : "Finish workout")),
        ),
        el("p.note-inline", "Going back keeps what you've banked. Finish writes it down and counts the workout."),
      ),
    );
  }

  paint();
}

// ---------------------------------------------------------------------------
// Rope: intervals, then the finisher
// ---------------------------------------------------------------------------

/** How a class felt, in the person's words. */
export const EFFORT = { easy: "easy", right: "just right", hard: "hard" };

/** A YouTube thumbnail, sized by class. Loads from YouTube's image host; alt is the title. */
function thumb(v, cls) {
  const img = el("img." + cls, {
    src: "https://i.ytimg.com/vi/" + v.id + "/hqdefault.jpg",
    alt: v.title, loading: "lazy", decoding: "async",
  });
  return img;
}

/**
 * The player, or the way to one.
 *
 * Three cases, decided by where the page is running:
 *   • the shell says it can play — a thumbnail with a play button; the shell opens the video
 *     in its own player, over the app, with no bridge attached (the point: this page's bridge
 *     is visible to every frame in it, and a third party's player should not be one of them)
 *   • the shell cannot — the same card, and the tap leaves for YouTube itself and comes back
 *   • a plain browser — the video inline, since there is no bridge here to protect
 */
function player(v) {
  const c = caps();
  if (c.embedded && c.video) {
    return el("button.wo-player.wo-player-card", {
      onclick: () => openVideo({ id: v.id, title: v.title }),
      "aria-label": "Play " + v.title,
    }, thumb(v, "wo-player-thumb"), el("span.wo-play", "\u25B6"));
  }
  if (c.embedded) {
    return el("a.wo-player.wo-player-card", {
      href: "https://www.youtube.com/watch?v=" + v.id, target: "_blank", rel: "noopener",
      "aria-label": "Play " + v.title + " on YouTube",
    }, thumb(v, "wo-player-thumb"), el("span.wo-play", "\u25B6"));
  }
  const frame = document.createElement("iframe");
  frame.className = "wo-player wo-player-frame";
  frame.src = "https://www.youtube-nocookie.com/embed/" + v.id + "?playsinline=1&rel=0&modestbranding=1";
  frame.title = v.title;
  frame.allow = "accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen";
  frame.allowFullscreen = true;
  return frame;
}

/**
 * A class: press play, follow along, say how it went.
 *
 * Nothing is counted rep by rep. What is kept is that it was done, for how long, and how it
 * felt — which is everything a person following a video can honestly report, and enough for
 * the record to say "twenty-three classes, four hundred minutes on the mat, the tennis one
 * most". Minutes open on the length of the class; a class stopped early is a smaller number
 * and still a class.
 */
function videoSession(sheet, { state, program, session, me, today, back = null, v2 = false, onLeave = () => {} }) {
  onLeave(null);
  const previous = lastSession(state, me, session.id, today);
  let minutes = session.minutes;
  let effort = previous && previous.effort ? previous.effort : "right";
  let busy = false;
  let error = "";

  async function finish() {
    if (busy) return;
    busy = true; error = ""; paint();
    try {
      // A class has no sets to stamp; its window is the minutes done, ending now.
      const endedAt = Date.now();
      await finishWorkout({ programId: program.id, sessionId: session.id, day: today, exercises: [], minutes, effort,
        startedAt: endedAt - minutes * 60 * 1000, endedAt });
      buzz([40, 30, 40]);
      sheet.close();
    } catch (err) {
      error = "Couldn't save: " + (err && err.message ? err.message : err);
      busy = false;
      paint();
    }
  }

  function paint() {
    const v = session.video;
    const about = session.focus + (session.level ? " \u00b7 " + session.level : "");
    const leave = () => { if (back) back(); else sheet.close(); };
    sheet.paint(
      el("div.form.wo.wo-class" + (v2 ? ".v2g.ses" : ""),
        v2
          ? sessionTop(session.name, session.minutes + " min class \u00b7 " + about, leave)
          : [
              el("div.sheet-head",
                el("span.sheet-title", session.name),
                el("span.wo-progress", session.minutes + " min"),
              ),
              el("p.sheet-now", about),
            ],

        player(v),
        el("p.wo-credit", v.title, el("span.wo-credit-by", " \u2014 " + v.channel + ", on YouTube")),

        previous
          ? el("p.wo-last", "Last " + fmt.dayLabel(previous.day) + " \u00b7 " + (previous.minutes || session.minutes) + " min"
              + (previous.effort ? " \u00b7 " + EFFORT[previous.effort] : ""))
          : el("p.wo-last", "First time"),

        program.warmup && !previous ? el("p.note-inline", program.warmup) : null,

        // Afterwards: how long, and how it felt. Two questions, both with a sensible default,
        // so the honest common case — did the whole class, it was fine — is one tap.
        el("div.wo-class-log",
          el("div.wo-class-row",
            el("span.wo-class-k", "Minutes done"),
            el("div.wo-stepper.wo-stepper-sm",
              el("button.step", { onclick: () => { minutes = Math.max(0, minutes - 5); paint(); }, "aria-label": "Less" }, "\u2212"),
              el("div.wo-value", String(minutes), el("span.wo-unit", " min")),
              el("button.step", { onclick: () => { minutes += 5; paint(); }, "aria-label": "More" }, "+"),
            ),
          ),
          el("div.wo-class-row",
            el("span.wo-class-k", "How was it?"),
            el("div.wo-effort", Object.entries(EFFORT).map(([key, label]) => el("button.wo-effort-chip" + (effort === key ? ".is-on" : ""), {
              onclick: () => { effort = key; paint(); },
              "aria-pressed": effort === key ? "true" : "false",
            }, label))),
          ),
        ),

        error ? el("p.err", error) : null,
        v2
          ? el("button.v2-cta.is-block.ses-finish", { type: "button", onclick: finish, disabled: busy || minutes <= 0 },
              busy ? "Saving\u2026" : "Done \u00b7 " + minutes + " min")
          : el("div.sheet-actions",
              el("button.ghost", { onclick: leave }, back ? "\u2190 Back" : "Close"),
              el("button.tap" + (minutes > 0 ? ".is-ready" : ""), { onclick: finish, disabled: busy || minutes <= 0 },
                busy ? "Saving\u2026" : "Done \u00b7 " + minutes + " min"),
            ),
        el(v2 ? "p.ses-note" : "p.note-inline", "Done counts the class as a workout for today. The video plays where it lives; nothing is copied."),
      ),
    );
  }
  paint();
}

function ropeSession(sheet, { state, program, session, me, today, back = null, v2 = false, onLeave = () => {} }) {
  const rx = intervalsFor(program, session, today);
  const saved = loadDraft(program.id, session.id, today);
  // The lengths in force: the low end of the range until the person bumps them.
  let work = (saved && saved.work) || rx.work[0];
  let restLen = (saved && saved.rest) || rx.rest[0];
  let target = rx.rounds[0];
  let completed = (saved && saved.rounds) || 0;
  // When the rope was first started today, and when each round ended. The finisher's sets carry
  // their own clock; the day's event gets the earliest start and the latest end of the two.
  let ropeStartedAt = (saved && Number.isFinite(saved.startedAt)) ? saved.startedAt : null;
  const roundsAt = (saved && Array.isArray(saved.roundsAt)) ? saved.roundsAt.slice() : [];
  // Go has been tapped: the preflight is behind us. A draft with rounds in it went through it.
  let ropeLive = !!(saved && saved.live) || completed > 0;

  let phase = "idle";      // idle | work | rest | done
  let until = 0;           // when the current phase ends
  let timer = null;
  let busy = false;

  function persist() {
    saveDraft({ programId: program.id, sessionId: session.id, day: today, rounds: completed, work, rest: restLen, startedAt: ropeStartedAt, roundsAt, live: ropeLive });
  }

  function go() {
    ropeLive = true;
    if (ropeStartedAt === null) ropeStartedAt = Date.now();
    keepScreenOn(true);
    persist();
    paint();
  }

  function start() {
    if (ropeStartedAt === null) { ropeStartedAt = Date.now(); persist(); }
    phase = "work";
    until = Date.now() + work * 1000;
    // Starting is a phase change, so it repaints: without this the screen went on saying READY,
    // with Start still showing, until the first round ended, and a second tap ran a second clock.
    stop();
    paint();
    tick();
    timer = setInterval(tick, 250);
  }
  function tick() {
    if (phase === "idle" || phase === "done") return;
    if (Date.now() < until) {
      // Same rule as the rest clock: the number moves, the sheet does not. A phase change is the
      // structural event and is the only thing below that repaints.
      const clockEl = document.querySelector(".wo-clock");
      if (clockEl) clockEl.textContent = clock((until - Date.now()) / 1000);
      return;
    }
    if (phase === "work") {
      completed += 1;
      roundsAt[completed - 1] = Date.now();
      persist();
      buzz([80, 40, 80]);
      if (completed >= target) { phase = "done"; stop(); paint(); return; }
      phase = "rest";
      until = Date.now() + restLen * 1000;
    } else {
      buzz(120);
      phase = "work";
      until = Date.now() + work * 1000;
    }
    paint();
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }
  onLeave(() => { stop(); keepScreenOn(false); });
  function pause() { stop(); phase = "idle"; paint(); }

  function finisher() {
    // Hand over to the ordinary sets screen for the core finisher. Its Finish comes back here
    // with the sets, and one event is written for the whole rope day.
    stop();
    // Its own id for the draft, or its sets would overwrite the rope's banked rounds under the
    // same key. The event it produces is still the rope session's — see onFinished.
    const fin = { ...session.finisher, id: session.id + ":finisher", kind: "sets", restSeconds: 45 };
    setsSession(sheet, {
      state, program, session: fin, me, today, finisherOf: "Rope", historyId: session.id, v2, onLeave,
      onFinished: async (exercises, clockOut) => {
        await finishWorkout({
          programId: program.id, sessionId: session.id, day: today,
          exercises, rounds: completed, work, rest: restLen, roundsAt,
          startedAt: ropeStartedAt ?? clockOut.startedAt, endedAt: clockOut.endedAt,
        });
        keepScreenOn(false);
        // The rope's own draft; the finisher's is cleared by the sets screen that owns it.
        clearDraft(session.id);
      },
    });
  }

  async function finishNow() {
    if (busy) return;
    if (completed < target) {
      const ok = await confirmSheet(document.body, {
        title: "Finish with " + completed + " of " + target + " rounds?",
        body: "It still counts as a workout. You can skip the core finisher too.",
        confirmLabel: "Finish", cancelLabel: "Keep going", v2,
      });
      if (!ok) return;
    }
    busy = true; paint();
    try {
      await finishWorkout({
        programId: program.id, sessionId: session.id, day: today,
        exercises: [], rounds: completed, work, rest: restLen, roundsAt,
        startedAt: ropeStartedAt ?? Date.now(), endedAt: Date.now(),
      });
      keepScreenOn(false);
      clearDraft(session.id); stop(); sheet.close();
    } catch (err) {
      busy = false; paint();
      const { showProblem } = await import("./problem.js");
      showProblem("Couldn't save the workout: " + (err && err.message ? err.message : err));
    }
  }

  function lengthChip(label, get, set, range) {
    return el("div.wo-len",
      el("span.wo-len-label", label),
      el("div.wo-len-ctl",
        el("button.step.small", { onclick: () => { set(Math.max(5, get() - 5)); persist(); paint(); }, disabled: phase !== "idle" }, "−"),
        el("b", get() + "s"),
        el("button.step.small", { onclick: () => { set(get() + 5); persist(); paint(); }, disabled: phase !== "idle" }, "+"),
      ),
      el("span.wo-len-range", range[0] === range[1] ? "" : range[0] + "–" + range[1] + "s this week"),
    );
  }

  /** The rope's one primary action: start or resume, pause, or on to the core finisher. */
  function ropePrimary(cls) {
    if (phase === "idle" && completed < target) return el(cls, { type: "button", onclick: start }, completed ? "Resume" : "Start");
    if (phase === "work" || phase === "rest") return el(cls, { type: "button", onclick: pause }, "Pause");
    return el(cls, { type: "button", onclick: finisher }, "Core finisher →");
  }

  function paint() {
    const left = phase === "work" || phase === "rest" ? (until - Date.now()) / 1000 : (phase === "idle" ? work : 0);
    const leave = () => { stop(); keepScreenOn(false); if (back) back(); else sheet.close(); };
    sheet.paint(
      el("div.form.wo" + (v2 ? ".v2g.ses" : ""),
        v2
          ? [sessionTop("Rope", "Week " + rx.week + " · " + rx.name, leave), el("p.ses-intro", rx.note)]
          : [
              el("div.sheet-head",
                el("span.sheet-title", "Rope"),
                el("span.wo-progress", "Week " + rx.week),
              ),
              el("p.wo-stage", rx.name),
              el("p.sheet-now", rx.note),
            ],

        !ropeLive ? preflight("Jump rope (or Circuit training)", go, paint) : null,

        ropeLive ? el("div.wo-clock-wrap" + (phase === "work" ? ".is-work" : phase === "rest" ? ".is-rest" : phase === "done" ? ".is-done" : ""),
          el("span.wo-clock-phase",
            phase === "work" ? "WORK" : phase === "rest" ? "REST" : phase === "done" ? "DONE" : "READY"),
          el("b.wo-clock", phase === "done" ? "✓" : clock(left)),
          // Resting: what is banked. Working: which one this is. "Round 2 of 8" over a rest clock
          // read as being in round 2, when round 1 had just finished.
          el("span.wo-clock-round",
            phase === "done" ? completed + " rounds"
              : phase === "rest" ? completed + " of " + target + " done · next is round " + (completed + 1)
              : "Round " + Math.min(target, completed + 1) + " of " + target),
        ) : null,

        ropeLive && phase === "idle"
          ? el("div.wo-lens",
              lengthChip("Work", () => work, (v) => { work = v; }, rx.work),
              lengthChip("Rest", () => restLen, (v) => { restLen = v; }, rx.rest),
            )
          : null,

        // The basics, open until the first round is banked. After that they are one tap away.
        session.basics && session.basics.steps
          ? el("details.wo-howto", completed === 0 && phase === "idle" ? { open: true } : {},
              el("summary", "Jump rope \u2014 the basics"),
              el("ol", session.basics.steps.map((step) => el("li", step))),
            )
          : null,
        session.basics ? el("p.wo-cue", v2 ? session.basics.cue : "💡 " + session.basics.cue) : null,
        session.basics ? el("p.wo-watch", v2 ? [el("b", "Watch for: "), session.basics.watch] : "⚠ " + session.basics.watch) : null,
        program.warmup && completed === 0 && phase === "idle"
          ? el("p.wo-warmup", v2 ? [el("b", "Warm up: "), program.warmup] : "🔥 " + program.warmup)
          : null,

        v2
          ? [
              ropeLive ? el("div.ses-actions", ropePrimary("button.v2-cta.is-block")) : null,
              el("button.v2-quiet.is-block.ses-finish", { type: "button", onclick: finishNow, disabled: busy },
                busy ? "Saving…" : "Finish without finisher"),
              el("p.ses-note", "Leaving keeps the rounds you've done."),
            ]
          : [
              ropeLive ? el("div.sheet-actions", ropePrimary("button.tap")) : null,
              el("div.sheet-actions",
                el("button.ghost", { onclick: leave }, back ? "\u2190 Back" : "Later"),
                el("button.ghost", { onclick: finishNow, disabled: busy }, busy ? "Saving…" : "Finish without finisher"),
              ),
            ],
      ),
    );
  }

  paint();
}
