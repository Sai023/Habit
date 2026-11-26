// store.js — the app's command layer.
//
// Every mutation follows the local-first invariant:
//   1) build an immutable event   2) commit to IndexedDB   3) invalidate derived   4) enqueue
//
// The UI always renders from local state, so nothing here depends on the network being up. The
// sync engine drains the queue whenever it can, and merges what other people wrote.

import { db } from "./db.js";
import { replay, addDays, daysBetween, isTracking } from "./habits.js";
import { ev, T, SOURCE, METRIC, MAX_BACKFILL_DAYS, validate, ENTRY_METHOD } from "./schema.js";
import { uuid, groupCode as newGroupCode, normalizeGroupCode } from "./id.js";
import { samplesToEvents, discreteEvent } from "./ingest.js";
import { encodeSetup, encodeInvite } from "./setup-code.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export { uuid };

// ---- derived-state cache ----
//
// getState() replays the ENTIRE log. Every render would otherwise pay for it, several times over
// on a screen that shows a dashboard and a leaderboard together. Habits are UNBOUNDED where a
// trip ends, so this is the thing that ages worst if left alone.
//
// The log is append-only, so an unchanged event COUNT means unchanged derived state — and
// counting is an index read with no deserialization, where replaying is not. Events merged by the
// sync engine land via db.addEvent directly, bypassing this module, but they move the count, so
// the probe catches them without sync.js having to know this cache exists.
let _cache = null;    // { state, count }
let _inflight = null;

export function invalidateDerived() {
  _cache = null;
  _inflight = null;
}

export async function getState() {
  const count = await db.countEvents();
  if (_cache && _cache.count === count) return _cache.state;
  if (_inflight) return _inflight;
  _inflight = (async () => {
    const events = await db.allEvents();
    const state = replay(events);
    _cache = { state, count: events.length };
    _inflight = null;
    return state;
  })();
  return _inflight;
}

// ---- identity ----
//
// There are no accounts. The group code is the capability, exactly as a trip code is in Passport:
// knowing it lets you read and append to this one room and nothing else. A per-device memberId
// (a UUID) is minted once on join, so someone can rename themselves without orphaning their
// history — and so a future Health Connect binding has something stable to attach to.

export async function identity() {
  let memberId = await db.getMeta("memberId");
  if (!memberId) {
    memberId = uuid();
    await db.setMeta("memberId", memberId);
  }
  return {
    memberId,
    name: await db.getMeta("name", ""),
    code: await db.getMeta("groupCode", null),
  };
}

export async function currentCode() {
  return db.getMeta("groupCode", null);
}

/**
 * Start a new group. Returns the code to share with the others.
 *
 * Habits are created here rather than left for later because a group with none is a dead end:
 * there is nothing for anyone to show up for, and nothing for a phone's background sync to read.
 * They are ordinary habits once made — editable, deletable — not a fixed set.
 */
export async function createGroup(name, myName, starters = []) {
  const code = newGroupCode();
  await db.setMeta("groupCode", code);
  await db.setMeta("name", myName || "Me");
  const { memberId } = await identity();

  const specs = [
    ev.meta({ name: name || "Our group", createdAt: Date.now() }),
    ev.member(memberId, myName || "Me"),
  ];
  for (const starter of starters) {
    const { habitId = uuid(), ...fields } = starter;
    specs.push(ev.habit(habitId, fields));
    // A browser cannot read health data, so "manual" is the honest binding until Pause joins on a
    // phone and re-declares it. Claiming otherwise would have missed days read as a broken watch.
    specs.push(ev.bind(memberId, habitId, SOURCE.MANUAL));
  }
  await commitAll(specs);
  return code;
}

/**
 * Make sure every habit has a source declared for me.
 *
 * Called after a join, once the room's habits have actually arrived — you cannot bind to a habit
 * you have not heard of yet. Without this a joiner has no binding at all, and every quiet day
 * falls back to the habit's default source rather than to what their device can really supply.
 */
/**
 * Take somebody off the board.
 *
 * For the case it exists for: one person, two member ids, one of which never reported anything.
 * Not a punishment and not a way to settle an argument — it is how a mistake gets cleaned up
 * before a season is played on top of it.
 *
 * Refuses to remove YOU. Doing so would leave this phone posting as a member the room no longer
 * lists, which reads to everybody else as a silent pipeline and to you as an app that has stopped
 * counting.
 */
/**
 * Fold one member id into another — they are the same person (a rejoin, a reinstall, a wrong code
 * pasted once). Every event `from` ever authored reads as `into` from here on, so their split
 * history becomes one. Append-only: nothing is rewritten, the merge is just another event.
 */
export async function mergeMember(fromId, intoId) {
  if (!fromId || !intoId || fromId === intoId) return false;
  const state = await getState();
  if (!state.members.has(fromId) || !state.members.has(intoId)) return false;
  await commit(ev.mergeMember(fromId, intoId));
  return true;
}

/**
 * Mark a member or habit in or out of ANALYSIS — test data, a streak-gamer, a fixture — without
 * deleting anything. `{ memberId }` or `{ habitId }`; `excluded:false` puts it back. The board and
 * history are unaffected; only the read-model and its insights honour it. See isExcluded.
 */
export async function setExcluded(target, excluded = true) {
  if (!target || (!target.memberId && !target.habitId)) return false;
  await commit(ev.exclude(target, excluded));
  return true;
}

export async function removeMember(memberId) {
  const { memberId: me } = await identity();
  if (!memberId || memberId === me) return false;
  const state = await getState();
  const member = state.members.get(memberId);
  if (!member) return false;
  await commit(ev.member(memberId, member.name, { removed: true }));
  return true;
}

export async function ensureBindings(source = SOURCE.MANUAL) {
  const state = await getState();
  const { memberId } = await identity();
  const specs = [];
  for (const habit of state.habits.values()) {
    if (!state.bindings.has(memberId + "|" + habit.habitId)) {
      specs.push(ev.bind(memberId, habit.habitId, source));
    }
  }
  if (specs.length) await commitAll(specs);
  return specs.length;
}

/**
 * The string to paste into Pause on this phone.
 *
 * Carries the member id, so the shell posts as the same person this browser does rather than
 * appearing as a second member with half the data. Not for sharing — see setup-code.js.
 */
/**
 * The string to send somebody so they can join.
 *
 * Deliberately built from the same connection details as the setup code and WITHOUT the member
 * id, so it can be forwarded to a group chat without turning anybody into anybody else.
 */
export async function inviteCode() {
  const { code } = await identity();
  if (!code) return "";
  const web = typeof location !== "undefined" ? location.origin : "";
  return encodeInvite({ url: SUPABASE_URL, key: SUPABASE_ANON_KEY, code, web });
}

export async function setupCode() {
  const { memberId, name, code } = await identity();
  if (!code) return "";
  // location.origin travels too: Pause fires the daily reminders, and tapping one has to open
  // this app rather than dead-ending in the shell.
  const web = typeof location !== "undefined" ? location.origin : "";
  return encodeSetup({ url: SUPABASE_URL, key: SUPABASE_ANON_KEY, code, memberId, name, web });
}

/**
 * Take on an identity the shell has already established.
 *
 * Pause has been posting to the room under a member id of its own since setup. This browsing
 * context has never seen it: a WebView starts with an empty database, so left alone it would walk
 * the user through onboarding a second time and mint a second id for the same person — half their
 * data on one leaderboard row, half on another, and nothing anywhere saying why.
 *
 * Refuses to repoint a device at a DIFFERENT room. Someone testing standalone, or a build from
 * before this existed, stays authoritative — silently moving a device to another group is far
 * worse than showing onboarding once.
 *
 * ---- But the shell wins on WHO, inside its own room ----
 *
 * Same room, different member, is not a conflict: it is a phone that has been set up again. It
 * happened, and it was as bad as it sounds. A second phone joined by pasting the first phone's
 * SETUP code, so this database recorded the first person's member id. Leaving the group cleared
 * the shell's store — but a WebView's IndexedDB is separate storage and survived it, so after
 * rejoining properly with an invite the shell knew it was Anj and this context still believed it
 * was Sahil. It displayed his day, and everything she logged was written to his row.
 *
 * So a handover naming this same room replaces the member id. The shell is the thing that just
 * completed a join; this context is only remembering what it was told last time.
 */
/**
 * What to do with an identity the shell has offered, given what this context already holds.
 *
 * Pure, and separated from the writing for the usual reason: this is a three-way decision with a
 * security-shaped edge on one side and a data-corruption-shaped edge on the other, and it was
 * previously a pair of early returns nobody could exercise without a browser.
 *
 *   "ignore"   nothing to do, or a request to move this device to a DIFFERENT room. Refused
 *              outright — silently repointing somebody at another group is worse than showing
 *              onboarding twice.
 *   "adopt"    this context has never joined anything. Take the whole identity.
 *   "rebind"   same room, different person. The shell has just been set up and this context is
 *              only remembering what it was told last time, so the shell wins on WHO.
 */
export function identityAction(handover, stored) {
  const code = handover && handover.code;
  const memberId = handover && handover.memberId;
  if (!code || !memberId) return "ignore";

  const held = (stored && stored.code) || null;
  if (!held) return "adopt";
  if (held !== code) return "ignore";
  return (stored && stored.memberId) === memberId ? "ignore" : "rebind";
}

export async function adoptIdentity({ code, memberId, name } = {}) {
  const stored = {
    code: await db.getMeta("groupCode", null),
    memberId: await db.getMeta("memberId", null),
  };

  switch (identityAction({ code, memberId }, stored)) {
    case "adopt":
      await db.setMeta("groupCode", code);
      await db.setMeta("memberId", memberId);
      await db.setMeta("name", name || "Me");
      break;

    case "rebind":
      await db.setMeta("memberId", memberId);
      if (name) await db.setMeta("name", name);
      break;

    default:
      return false;
  }

  // Every derived figure was computed for the previous member. Without this the screen keeps
  // showing the last person's day until something else happens to invalidate it — which is the
  // symptom the rebind branch exists to end.
  invalidateDerived();
  // No member event is committed here. The shell already pushed one under this id when it joined,
  // so this device is adopting an identity the room has heard of, not announcing a new one.
  return true;
}

/**
 * Join an existing group. Creates nothing but the local pointer; the next pull brings the habits,
 * the members and the whole history down and the app materialises from that.
 */
export async function joinGroup(code, myName) {
  // Normalise rather than merely validate: what arrives has been read off one screen and typed
  // into another phone, so it turns up with stray spaces, an autocorrected dash, or no prefix.
  const normalized = normalizeGroupCode(code);
  if (!normalized) throw new Error("That doesn't look like a group code.");
  await db.setMeta("groupCode", normalized);
  await db.setMeta("name", myName || "Me");
  const { memberId } = await identity();
  await commit(ev.member(memberId, myName || "Me"));
  return normalized;
}

export async function rename(myName) {
  const { memberId } = await identity();
  await db.setMeta("name", myName);
  return commit(ev.member(memberId, myName));
}

// ---- the event helper ----

/**
 * Commit one event locally and queue it for the cloud.
 *
 * `author` is the memberId rather than a display name: names change, and a leaderboard keyed on a
 * string that someone can edit would lose their history the first time they fixed a typo.
 */
export async function commit(spec) {
  const { memberId } = await identity();
  // The write boundary: a bug that builds a malformed event should fail loudly here, not write
  // junk that every device then has to replay. (Same check replay uses to skip a poison event.)
  if (!validate(spec.type, spec.payload)) throw new Error("refusing to write a malformed " + spec.type);
  const event = {
    eventId: uuid(),
    type: spec.type,
    author: memberId,
    ts: Date.now(),
    payload: spec.payload,
  };
  await db.addEvent(event);
  invalidateDerived();
  await db.enqueue(event.eventId);
  return event;
}

/** Commit several events as one batch — one derive invalidation, one queue pass. */
export async function commitAll(specs) {
  if (!specs || !specs.length) return [];
  for (const s of specs) if (!validate(s.type, s.payload)) throw new Error("refusing to write a malformed " + s.type);
  const { memberId } = await identity();
  const now = Date.now();
  // A millisecond apart, deliberately. Identical timestamps make replay fall back to comparing
  // event ids, which are random — so a batch of habits created together would come out in a
  // different order on every device, and the dashboard would shuffle its own cards.
  const events = specs.map((s, i) => ({
    eventId: uuid(), type: s.type, author: memberId, ts: now + i, payload: s.payload,
  }));
  for (const e of events) await db.addEvent(e);
  invalidateDerived();
  for (const e of events) await db.enqueue(e.eventId);
  return events;
}

// ---- habits ----

export async function saveHabit(habitId, fields) {
  return commit(ev.habit(habitId || uuid(), fields));
}

/**
 * Draw a line under the standings and start counting again from [fromDay].
 *
 * Wipes the LEADERBOARD only. Habits, targets, tapers, every logged number and every per-habit
 * streak survive untouched — this writes one group setting and deletes nothing, because the season
 * is derived from the log rather than kept as a tally. See seasonStart().
 */
export async function startNewSeason(fromDay, weeks = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fromDay || ""))) {
    throw new Error("A season has to start on a real day.");
  }
  // Written every time, null included. Meta is merged rather than replaced on replay, so leaving
  // the key out would let the PREVIOUS season's length survive into a new one that was deliberately
  // set to run without an end — the field has to be overwritten, not omitted.
  const seasonWeeks = Number.isInteger(weeks) && weeks > 0 ? weeks : null;
  return commit(ev.meta({ seasonFrom: fromDay, seasonWeeks }));
}

/**
 * Seasons from now on: a new one on the [day]-th of every month, starting [fromDay], on their own.
 *
 * One line, and every season after it is derived from it — nothing is written at each rollover,
 * so there is nothing that can fail to be written. Replaces a hand-started season from [fromDay],
 * and is itself replaced by the next rule written, schedule or by hand. See season.js.
 */
export async function scheduleSeasons(fromDay, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fromDay || ""))) {
    throw new Error("A season has to start on a real day.");
  }
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    throw new Error("Pick a day of the month every month has: 1 to 28.");
  }
  return commit(ev.meta({ seasonCycle: { from: fromDay, day } }));
}

export async function deleteHabit(habitId) {
  return commit(ev.deleteHabit(habitId));
}

/**
 * Bring a retired habit back — under its OWN id, so every entry ever logged against it reattaches
 * and its birthday (taper, streak) is unchanged. `fields` is the definition kept in state.retired.
 * It is a plain habit_def event: the same thing an edit writes, which is exactly why the reducer
 * treats a restore and an edit identically. See HABIT_DEF / HABIT_DELETE in habits.js.
 */
export async function restoreHabit(habitId, fields) {
  return commit(ev.habit(habitId, fields));
}

/**
 * Set MY goals: which of the group's habits I'm doing, and my own number for each.
 *
 * Committed as one batch so a whole setup screen is a single sync, and so the group never sees a
 * half-configured member with three of their five goals in place.
 */
export async function setGoals(entries) {
  const { memberId } = await identity();
  const specs = (entries || []).map((e) =>
    ev.goal(memberId, e.habitId, {
      target: e.target, active: e.active !== false,
      remindAt: e.remindAt, remindDays: e.remindDays, visibility: e.visibility,
    }));
  return commitAll(specs);
}

export async function bindSource(habitId, source) {
  const { memberId } = await identity();
  return commit(ev.bind(memberId, habitId, source));
}

/**
 * Book a stretch of days off. Returns the id, which is how it is later ended.
 *
 * The id matters because the log only appends: without one there is no way to say "I came back
 * early" that is not also a way to say "excuse last week". See schema.ev.exempt.
 */
export async function setTravelMode(from, to, habitId = null) {
  const { memberId } = await identity();
  const exemptId = uuid();
  await commit(ev.exempt(memberId, from, to, "travel", habitId, exemptId));
  return exemptId;
}

/**
 * End a booked stretch, from [on] onwards. Defaults to cancelling it outright.
 *
 * Ending is expressed as moving the last day earlier, because that is the only edit replay accepts
 * on an existing period — and a `to` before the `from` matches no day at all, which is what makes
 * "cancel" and "cut short" the same operation with different arguments.
 */
export async function endTravelMode(exemptId, from, on = null) {
  const { memberId } = await identity();
  const last = on || addDays(from, -1);
  return commit(ev.exempt(memberId, from, last, "travel", null, exemptId));
}

// ---- logging ----

/** A manual entry, or a value the user corrected by hand. */
export async function logValue(habitId, day, value, source = "manual", reading = null, window = null) {
  const { memberId } = await identity();
  const method = reading != null ? ENTRY_METHOD.METER : ENTRY_METHOD.TYPED;
  return commit(ev.log(habitId, memberId, day, value, source, null, reading, window, method));
}

/**
 * A counter reading, as several days' puffs. One event per day, the reading on the last of them
 * — so the next reading is worked out from this one and the days in between each get their share.
 */
export async function logMeter(habitId, perDay, reading) {
  const { memberId } = await identity();
  const entryDay = perDay[perDay.length - 1].day;
  // Do not write rows the engine will reject on replay anyway — see MAX_BACKFILL_DAYS. A day
  // further back than that was an unreported day and stays one; its share of the puffs is on
  // paper in the sheet's sentence and nowhere else.
  const kept = perDay.filter((d) => daysBetween(d.day, entryDay) <= MAX_BACKFILL_DAYS);
  // A reading REPLACES what was typed for each day it covers, even on a habit that adds. A
  // corrected counter is the same day said again, not a second helping of it — so each day's
  // typed entries are withdrawn first, in the same batch, and the log stays append-only.
  const specs = [];
  for (const d of kept) {
    specs.push(ev.clearLog(habitId, memberId, d.day, SOURCE.MANUAL));
    specs.push(ev.log(habitId, memberId, d.day, d.value, SOURCE.MANUAL, null, d.day === entryDay ? reading : null, null, ENTRY_METHOD.METER));
  }
  return commitAll(specs);
}

/**
 * Take back what you typed for one habit-day.
 *
 * Appends a withdrawal rather than removing anything — the row is on three phones and a server,
 * and everything here is derived by replaying the log. See ev.clearLog.
 *
 * Only the MANUAL entries. The sensor's own rows are left exactly where they are, which is the
 * point: a typed number overrules a watch for its day, and taking it back is how you hand the day
 * back to the watch once it has caught up.
 */
export async function clearManual(habitId, day) {
  const { memberId } = await identity();
  return commit(ev.clearLog(habitId, memberId, day, "manual"));
}

/** Cheer somebody, for one thing on one day ("week", or a habitId). Social only. */
export async function cheer(to, day, about = "week") {
  const { memberId } = await identity();
  return commit(ev.cheer(memberId, to, day, about));
}

/** Nudge somebody about what is still open for them today. One per pair per day survives replay. */
export async function nudge(to, day, habitIds = []) {
  const { memberId } = await identity();
  return commit(ev.nudge(memberId, to, day, habitIds));
}

/** Take back one typed entry, by the event that wrote it, and leave the rest of the day alone. */
export async function removeEntry(habitId, day, eventId) {
  const { memberId } = await identity();
  return commit(ev.clearLog(habitId, memberId, day, "manual", eventId));
}

// ---- workouts ----

/** Follow a program, or none. */
export async function chooseProgram(programId) {
  const { memberId } = await identity();
  return commit(ev.program(memberId, programId || null));
}

/**
 * Finish a session: write what was done, and tell the Workouts habit a workout happened.
 *
 * ---- Two events, on purpose ----
 *
 * The sets are the workout's business and live in T.WORKOUT. "A workout happened today" is the
 * Workouts HABIT's business, and the habit does not read workouts — it reads its own log, from
 * whatever source feeds it. So a second event goes into that log, the ordinary way, as one
 * session on this day, carrying the workout's own event id as its externalId. The engine
 * de-duplicates sessions on that id, so finishing twice corrects the sets and does not count a
 * second workout; and a watch that caught the same session under its own id is a separate row,
 * which is how it has always been.
 *
 * Only if this member is tracking a Workouts habit. Somebody following a program without
 * competing on workouts still gets their history; the board just never hears about it.
 */
export async function finishWorkout({ programId, sessionId, day, exercises, rounds, work, rest, minutes, effort, startedAt, endedAt, roundsAt }) {
  const state = await getState();
  const { memberId } = await identity();

  const fields = { exercises };
  if (Number.isFinite(rounds)) fields.rounds = rounds;
  if (Number.isFinite(work)) fields.work = work;
  if (Number.isFinite(rest)) fields.rest = rest;
  if (Number.isFinite(minutes)) fields.minutes = minutes;
  if (effort) fields.effort = effort;
  // The clock, so the watch's heart rate and calories can be laid over the workout later.
  if (Number.isFinite(startedAt)) fields.startedAt = startedAt;
  if (Number.isFinite(endedAt)) fields.endedAt = endedAt;
  if (Array.isArray(roundsAt) && roundsAt.length) fields.roundsAt = roundsAt;
  const done = await commit(ev.workout(memberId, programId, sessionId, day, fields));

  const workouts = [...state.habits.values()].find(
    (h) => h.metric === METRIC.SESSIONS && isTracking(state, h, memberId),
  );
  if (workouts) {
    // externalId is the day + session rather than the event id, so a second Finish on the same
    // day is the same session as far as the habit is concerned and dedupes, exactly as the sets
    // above replace rather than stack.
    await commit(ev.log(workouts.habitId, memberId, day, 1, SOURCE.MANUAL, "workout:" + day + ":" + sessionId));
  }
  return done;
}

/** One discrete thing that just happened — an urge resisted, a workout done. */
export async function logDiscrete(habitId, day, amount = 1, source = "pause") {
  const state = await getState();
  const { memberId } = await identity();
  const spec = discreteEvent(state, memberId, habitId, day, amount, source);
  return spec ? commit(spec) : null;
}

/**
 * Take a batch of sensor readings from the native shell and write only what is worth writing.
 *
 * The throttle bookkeeping lives in `meta` so it survives the WebView being torn down and
 * recreated — which Android will do freely, and which would otherwise reset the throttle and put
 * the flood of per-poll rows straight back.
 */
export async function ingestSamples(batch, now = Date.now()) {
  const state = await getState();
  const { memberId } = await identity();
  const stored = await db.getMeta("ingest:emitted", []);
  const { events, emitted } = samplesToEvents(state, memberId, batch, {
    now,
    emitted: new Map(stored),
  });
  if (!events.length) return [];
  await commitAll(events);
  await db.setMeta("ingest:emitted", [...emitted]);
  return events;
}

