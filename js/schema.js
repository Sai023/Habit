// schema.js — the event vocabulary, and the rules that keep old clients safe.
//
// Habit events ride in the SAME append-only `public.events` table as Passport's trip events
// (see supabase/schema.sql in the passport repo): one generic row of {uuid, code, type, author,
// ts, payload}. Reusing it means push_events/pull_events, the RLS model, the per-room cursors
// and the daily keepalive all work here with no new SQL at all.
//
// Two rules make that reuse safe:
//
//   1. Every type is prefixed `habit_`, so the two domains can never be confused by a reader
//      of either log, and Passport's analytics views (which filter on expense types) are
//      untouched.
//   2. Every payload carries `v`. A client that meets a type or a version it does not know
//      IGNORES the event rather than throwing — see replay() in habits.js. Pause ships as a
//      sideloaded APK to three phones that will not all update on the same day, so an old
//      build MUST degrade quietly instead of corrupting a shared log.

export const SCHEMA_VERSION = 1;

/** Event types. Anything not in here is ignored on replay (forward compatibility). */
export const T = {
  META:         "habit_meta",         // group name + group-wide settings (last write wins)
  MEMBER:       "habit_member",       // someone joined, or renamed themselves
  MEMBER_MERGE: "habit_member_merge",  // two member ids are the same person — fold one into the other
  EXCLUDE:      "habit_exclude",        // mark a member or habit in/out of ANALYSIS (never deleted)
  HABIT_DEF:    "habit_def",          // a habit's definition (last write wins per habitId)
  HABIT_DELETE: "habit_def_delete",   // retire a habit; its logs stay for history
  LOG:          "habit_log",          // ONE observation for one member, habit and day
  LOG_CLEAR:    "habit_log_clear",    // withdraw what one member TYPED for one habit-day
  PROGRAM:      "habit_program",      // which workout program one member follows (last wins)
  WORKOUT:      "habit_workout",      // one finished session: the sets done, per exercise
  VITALS:       "habit_vitals",       // what the watch said during one session (heart, calories)
  EXEMPT:       "habit_exempt",       // travel mode / planned rest — a range of days
  BINDING:      "habit_source",       // which source feeds one habit FOR ONE MEMBER
  GOAL:         "habit_goal",         // one member's own target, and whether they track it
  CHEER:        "habit_cheer",        // one member cheers another, for one thing on one day (social only)
  NUDGE:        "habit_nudge",        // one member nudges another about what is still open today (social only)
};

/**
 * What a habit measures. The metric is group-wide (everyone's "Steps" means steps); the SOURCE
 * that supplies it is per member, because the same group has two phones on Health Connect and one
 * that types it in. See T.BINDING.
 *
 * Canonical units, so a target means the same thing whoever reported it:
 *   steps            a count
 *   sleep_minutes    minutes (Health Connect reports a duration; the native side converts)
 *   active_calories  kcal
 *   urges            a count of discrete events
 */
export const METRIC = {
  STEPS: "steps",
  SLEEP: "sleep_minutes",
  ACTIVE_CALORIES: "active_calories",
  PUFFS: "puffs",                 // puffs off the vape, counted through the day
  APP_OPENS: "app_opens",         // Pause already counts these
  SCREEN_MINUTES: "screen_minutes",
  SESSIONS: "sessions",           // workouts, meditations — things you did N of
  AMOUNT: "amount",               // money saved, in whatever the group counts in
};

/**
 * How long a habit gets to be judged over.
 *
 * Not every commitment is daily, and forcing one to be makes it a lie. "Exercise three times
 * a week" is not "exercise 0.43 times a day", and a savings target is a single question asked
 * once a month. A period changes what a streak counts, what a miss means, and — most of all —
 * how the leaderboard combines habits that produce wildly different numbers of results.
 */
export const PERIOD = { DAY: "day", WEEK: "week", MONTH: "month" };

/**
 * The six things the board is willing to score.
 *
 * ---- Why a fixed list ----
 *
 * Every habit used to count. `scored` defaulted to true, so anything anybody invented took a share
 * of the day and a place in the standings — and because the four category weights are fixed and
 * split between whatever is eligible, one person adding "read 20 pages" quietly re-weighted the
 * day for themselves against everybody else. Two people in one group could be running the same
 * habits and be scored on different arithmetic.
 *
 * A competition needs the same events for everyone. These are the six, and they are the ones the
 * group agreed on rather than the ones the engine happens to understand: ACTIVE_CALORIES and
 * APP_OPENS are both perfectly measurable and neither is on the list — app opens because "opens"
 * and "screen time" sitting side by side is a distinction nobody wants to have to draw.
 *
 * Anything else is still worth tracking. It shows on Today, it keeps its streak, and it is simply
 * not part of the contest — which the new-habit screen and the board both say out loud, because a
 * habit that silently does not count is worse than one you cannot create.
 */
export const SCORED_METRICS = new Set([
  METRIC.STEPS,
  METRIC.SLEEP,
  METRIC.SESSIONS,        // workouts
  METRIC.AMOUNT,          // savings
  METRIC.PUFFS,
  METRIC.SCREEN_MINUTES,
]);

/**
 * Metrics that no longer exist, and what they became.
 *
 * `urges` counted "times you gave in" and was meant for single digits. In practice the group used
 * it as a puff counter — a ceiling of eighty with seventy-eight logged on an ordinary day — so the
 * name described something nobody was measuring. Retiring it is a RENAME, not a unit change: the
 * numbers already were puffs, the category was already Discipline, and the breathing screen
 * already treated it the same way, so every past log keeps its meaning exactly.
 *
 * Applied at replay rather than by rewriting the room. The log is append-only and every device
 * replays all of it, so translating on read migrates all three phones at once and leaves the
 * history honest about what was actually written.
 */
export const LEGACY_METRIC = { urges: METRIC.PUFFS };

/**
 * Names this build has retired, and what they are called now.
 *
 * A habit's name is stored in the log, which is append-only and replayed by every device — so
 * renaming a preset renames it for habits created AFTERWARDS and leaves every existing one saying
 * the old thing. Editing the row would mean writing a habit_def on somebody's behalf, on whichever
 * device happened to open first, to change a display string.
 *
 * So it is done on the way out of replay instead: only when the stored name is exactly the old
 * default, which means nobody has typed over it. Somebody who renamed theirs to "Instagram" keeps
 * "Instagram", and the moment anybody edits the habit the new name is written for real.
 *
 * Keyed by metric so a custom habit that happens to be called "Screen time" is left alone.
 */
export const LEGACY_NAME = {
  [METRIC.SCREEN_MINUTES]: { "Screen time": "Locked apps", "Screentime": "Locked apps" },
};

/**
 * Grace scales with the period, or it means nothing.
 *
 * One token per seven clean days is a fortnight of good behaviour for a daily habit. Applied
 * to a monthly goal it would be seven months, which nobody will ever reach; applied the other
 * way it would forgive a third of the year.
 */
export const GRACE_BY_PERIOD = {
  [PERIOD.DAY]: { earnEvery: 7, cap: 2 },
  [PERIOD.WEEK]: { earnEvery: 4, cap: 1 },
  [PERIOD.MONTH]: { earnEvery: 3, cap: 1 },
};

/** Goal direction. `at_least` counts up to a target; `at_most` stays under a ceiling. */
export const AT_LEAST = "at_least";
export const AT_MOST = "at_most";

/**
 * Where an observation came from. The distinction is load-bearing, not cosmetic: an AUTOMATIC
 * source that reports nothing for a day means the pipeline was silent, which is NOT the same as
 * the user failing. A MANUAL source reporting nothing means they did not log it, which is.
 * See dayStatus() in habits.js.
 */
export const SOURCE = {
  HEALTH_CONNECT: "health_connect",
  STRAVA:         "strava",
  PAUSE:          "pause",    // the intervention screen (urges resisted / given in)
  // The phone worked it out from its own behaviour rather than reading a sensor: sleep, guessed
  // from how long it was left alone overnight. Distinct from PAUSE, which means this app counted
  // something it did itself — one is a measurement, the other an inference, and a person is
  // entitled to know which they are being scored on.
  PHONE:          "phone",
  MANUAL:         "manual",
};
export const AUTOMATIC_SOURCES = new Set([
  SOURCE.HEALTH_CONNECT, SOURCE.STRAVA, SOURCE.PAUSE, SOURCE.PHONE,
]);

/**
 * HOW a value got onto the log — its provenance, distinct from `source` (which says WHICH feed).
 *
 *   sensor  a device or the app measured it (health connect, strava, phone, pause)
 *   meter   read off a cumulative counter and turned into a day's total (see meterEntry)
 *   typed   a person entered the number themselves
 *
 * Stamped at the write boundary where the method is actually known; derivable from source+reading
 * for events written before this field existed. It lets analytics weight a measurement above a
 * self-reported number — see CONFIDENCE in dailyfacts.js — rather than treating all values alike.
 */
export const ENTRY_METHOD = { SENSOR: "sensor", METER: "meter", TYPED: "typed" };

/**
 * What the phone can work out on its own, without a watch.
 *
 * Only sleep, and only as a fallback. A watch answers it properly — but most people take theirs
 * off at night, which is the one night it needed to be on, and the phone is on the bedside table
 * whether or not anybody decided it should be.
 */
export const PHONE_ESTIMATED = new Set([METRIC.SLEEP]);

/** What a watch can answer for, and what only the Pause shell can. */
/**
 * Metrics whose day is the provider's day — midnight to midnight — whatever the group's default.
 *
 * The default day starts at 04:00, for the vape: a puff at one in the morning belongs to the
 * night before. Steps are counted by an app that starts its day at midnight, and a Saturday that
 * runs 04:00 to 04:00 will never agree with Samsung Health's Saturday: Friday night's steps land
 * on Friday here and on Saturday there, and the two numbers are compared side by side. Sleep is
 * NOT in this set: a night belongs to the morning it ends, and a midnight boundary would split it.
 */
export const PROVIDER_DAY_METRICS = new Set([METRIC.STEPS, METRIC.ACTIVE_CALORIES]);

export const HEALTH_METRICS = new Set([
  METRIC.STEPS, METRIC.SLEEP, METRIC.ACTIVE_CALORIES,
  // Health Connect keeps exercise sessions, which Samsung Health writes into. A workout is the
  // one health metric that is a COUNT OF EVENTS rather than a running total, so the shell sends
  // one row per session carrying Health Connect's own id and the engine de-duplicates on it.
  METRIC.SESSIONS,
]);
export const PAUSE_METRICS = new Set([METRIC.APP_OPENS, METRIC.SCREEN_MINUTES]);

/**
 * Which source THIS device can honestly claim to feed a metric from.
 *
 * A binding is a promise about where a number will come from, and the engine keeps it: an
 * automatic source that goes quiet is NO_DATA — a pipeline that broke rather than a person who
 * failed — while a manual one going quiet is a plain miss. Bind a browser to a watch it does not
 * have and every honest miss it ever records gets excused as an outage.
 *
 * The mirror of `bindingSourceFor` in the Kotlin shell, and it has to stay one: both sides write
 * bindings for the same member into the same log, so disagreeing about what this phone is would
 * have them overwriting each other every time either ran.
 */
/**
 * Is this a habit the breathing screen can interrupt?
 *
 * A rule about the habit's SHAPE, not about who feeds it. An urge is a discrete thing that happens
 * and can be talked out of; screen time is a running total nobody interrupts, and steps are not a
 * temptation. Keying this off the source instead meant it only ever fired for habits whose binding
 * had been written by hand, which no habit created in the app ever has.
 */
export function isInterventionHabit(habit) {
  if (!habit || habit.direction !== AT_MOST) return false;
  return habit.metric === METRIC.PUFFS;
}

export function sourceForDevice(metric, { pause = false, health = false } = {}) {
  if (PAUSE_METRICS.has(metric)) return pause ? SOURCE.PAUSE : SOURCE.MANUAL;
  if (HEALTH_METRICS.has(metric)) {
    if (health) return SOURCE.HEALTH_CONNECT;
    // A real automatic source rather than a consolation prize, and only inside the shell — a
    // browser tab cannot watch a screen go dark. The shell will not show its own habit screens
    // until the accessibility service is on, so being embedded is the same statement as being able
    // to observe this.
    if (pause && PHONE_ESTIMATED.has(metric)) return SOURCE.PHONE;
    return SOURCE.MANUAL;
  }
  return SOURCE.MANUAL;
}

/** How much of a habit the rest of the group can see. */
export const VISIBILITY = { FULL: "full", PROGRESS: "progress", PRIVATE: "private" };

/**
 * How a day's readings combine. This is not a detail — getting it wrong silently multiplies or
 * discards real data:
 *   LAST  each reading is the day's running TOTAL (Health Connect steps, sleep). Summing them
 *         would count the same steps every time the watch syncs.
 *   SUM   each reading is one discrete thing that happened (an urge, a workout). Taking the last
 *         would throw away everything but the most recent one.
 */
export const AGGREGATE = { LAST: "last", SUM: "sum" };

/**
 * A log authored more than this many days after the day it describes is ignored.
 *
 * This is what stops history being rewritten — without it, anyone could win last week's crown on
 * Tuesday. It keys off the event's OWN timestamp (when the observation was made), not when it
 * synced, so a phone that was offline for a week still backfills correctly: Health Connect read
 * Monday's steps on Monday, even if the row only reached the server on Friday.
 */
export const MAX_BACKFILL_DAYS = 2;

/** Defaults for a new habit. Every one of these is overridable per habit in the editor. */
export const HABIT_DEFAULTS = {
  direction: AT_LEAST,
  target: 1,
  period: PERIOD.DAY,            // day | week | month — see PERIOD
  weight: 1,                     // how much this habit counts on the board, relative to the rest
  days: [1, 2, 3, 4, 5, 6, 7],   // ISO weekdays the habit is active. Daily habits only.
  dayStartHour: 4,               // 01:00 counts as yesterday — see dayKey()
  tz: "Africa/Johannesburg",     // PINNED, not read from the device: travel must not move the boundary
  metric: null,                  // null = nothing automatic can feed it; see METRIC
  source: SOURCE.MANUAL,         // the DEFAULT binding; a member can override it (T.BINDING)
  aggregate: "last",           // see AGGREGATE — urges and workouts want "sum"
  visibility: VISIBILITY.PROGRESS,
  scored: null,                  // null = decide from direction (reduce habits opt OUT by default)
  grace: { earnEvery: 7, cap: 2 },
  // How a ceiling comes down over time. Null for a habit that does not taper.
  //
  //   { amount: 1,  everyDays: 7, floor: 0 }   minus one a week
  //   { percent: 10, everyDays: 7, floor: 0 }  minus a tenth of the ORIGINAL a week — linear, so
  //                                            eighty reaches zero in ten weeks rather than
  //                                            asymptoting the way compounding would
  //
  // The schedule runs from the MEMBER's baseline (their first goal), not the habit's birthday, so
  // somebody joining a six-month-old habit starts at the top of their own taper.
  taper: null,
  // Which weekdays the REMINDER fires on, or null for "the same days it is scored".
  //
  // Separate from `days` on purpose. For a daily habit the two coincide and null says so — the
  // days it nudges you are the days it judges you, which is the property `days` was given to
  // preserve. A weekly habit is different: "three workouts a week" says nothing about which three,
  // so the engine ignores `days` entirely for it, and a reminder had no choice but to fire every
  // morning. Writing the answer into `days` instead would have been the cheap fix and a bad one —
  // it is read by the taper's miss count, so "remind me Mon/Wed/Fri" would have started changing
  // what counts as a missed day.
  remindDays: null,
  // Minute of the day to be reminded, or null for no reminder. On the HABIT rather than in a
  // settings screen, so the days it nudges you are by construction the days it scores — a reminder
  // kept somewhere else drifts away from the commitment the moment either one is edited.
  remindAt: null,
  // Which of the four category shares it counts towards. Null means "work it out from the metric",
  // which is right for everything except the ones that are a judgement — reading is rest, not
  // fitness, and no metric can say so.
  category: null,
};

/** Build a payload with the version stamp every event needs. */
const p = (obj) => ({ v: SCHEMA_VERSION, ...obj });

export const ev = {
  meta:      (fields) => ({ type: T.META,         payload: p(fields) }),
  // `fields` carries { removed: true } to retire somebody. The name goes with it deliberately: a
  // build too old to know about `removed` ignores it and keeps the row exactly as it was, rather
  // than falling back to printing a raw member id. Wrong in the safe direction — an old phone shows
  // one row too many, instead of a row nobody can identify.
  member:    (memberId, name, fields = {}) =>
    ({ type: T.MEMBER, payload: p({ memberId, name, ...fields }) }),
  // `from` is the duplicate id, `into` the one to keep. Every event authored by `from` — past or
  // future — is read as `into` on replay, so a person split across ids becomes one history.
  mergeMember: (from, into) =>
    ({ type: T.MEMBER_MERGE, payload: p({ from, into }) }),
  // Flag data in or out of analysis without deleting it — test rooms, a streak-gaming member, a
  // fixture. `excluded:false` puts it back. Latest write wins per target. Analytics honours it;
  // the board and history do not, so a person is still tracked, just not mined.
  exclude: (target = {}, excluded = true) =>
    ({ type: T.EXCLUDE, payload: p({ memberId: target.memberId || null, habitId: target.habitId || null, excluded, reason: target.reason || null }) }),
  habit:     (habitId, fields) => ({ type: T.HABIT_DEF, payload: p({ habitId, ...fields }) }),
  deleteHabit: (habitId) => ({ type: T.HABIT_DELETE, payload: p({ habitId }) }),

  /**
   * One observation. `day` is a day KEY (see dayKey()), not a date — the two differ whenever
   * dayStartHour is not midnight, which is most of the time.
   */
  // `reading` is the counter the value was worked out from, where there is one — a vape's puff
  // counter, which never resets. The VALUE is still the day's puffs; the reading is kept so the
  // next entry can be worked out from this one. See meterEntry in habits.js.
  // `window` is { start, end } in epoch ms — when the thing measured actually ran, for a night's
  // sleep. Carried for the history to show; nothing is judged on it.
  log: (habitId, memberId, day, value, source, externalId = null, reading = null, window = null, entryMethod = null, title = null) =>
    ({ type: T.LOG, payload: p({ habitId, memberId, day, value: Number(value) || 0, source, externalId,
      ...(Number.isFinite(reading) ? { reading } : {}),
      ...(entryMethod ? { entryMethod } : {}),
      ...(title ? { title } : {}),
      ...(window && Number.isFinite(window.start) && Number.isFinite(window.end) && window.end > window.start
        ? { start: window.start, end: window.end } : {}) }) }),

  /**
   * Bind a member's device to a source for one habit.
   *
   * This has to be per member, not per habit: in a group with two Samsung phones and one older
   * one, the same "Steps" habit is fed by Health Connect for two people and typed in by the
   * third — and the difference decides whether a silent day reads as NO_DATA or as a real miss.
   */
  bind: (memberId, habitId, source) =>
    ({ type: T.BINDING, payload: p({ memberId, habitId, source }) }),

  /**
   * One member's own goal for a shared habit.
   *
   * The group agrees on WHAT it is tracking; each person sets their own number. Ten thousand steps
   * is a stretch for one of them and a slow morning for another, and scoring both against the same
   * figure measures fitness rather than effort — which is not what anybody joined for.
   *
   * `active: false` means they are not doing this one at all, which is different from failing it.
   */
  /**
   * One member's version of a habit: their number, whether they are in, when to nudge them, and
   * how much of it the group gets to see.
   *
   * The reminder lives HERE rather than on the habit for the same reason the target does. A habit
   * definition is the group's — every device replays it and every device gets the same answer — so
   * a reminder stored on it was one alarm clock shared by everybody: set yours for 06:00 and you
   * set Thabo's, silently, on his phone, and whoever edited last won.
   *
   * Undefined means "leave what was there", which is what lets setGoals write a target without
   * clearing a reminder somebody set on the other screen.
   */
  goal: (memberId, habitId, { target, active = true, remindAt, remindDays, visibility } = {}) =>
    ({ type: T.GOAL, payload: p({
      memberId, habitId, target, active, remindAt, remindDays, visibility,
    }) }),

  /**
   * Travel mode or a planned rest. `habitId` null exempts every habit.
   *
   * [exemptId] gives the period an identity so it can be ENDED without deleting anything, in a log
   * that only ever appends. A second event carrying the same id may move `to` earlier — cutting a
   * trip short, or cancelling one outright by ending it before it starts — and may do nothing
   * else. `from` is fixed at creation, which is what keeps "you cannot excuse a day that has
   * already happened" true through the one operation that would otherwise reopen it.
   */
  exempt: (memberId, from, to, reason = "travel", habitId = null, exemptId = null) =>
    ({ type: T.EXEMPT, payload: p({ memberId, habitId, from, to, reason, exemptId }) }),

  /**
   * Take back a number you typed, for one habit on one day.
   *
   * ---- Why it is an event and not a delete ----
   *
   * The log only appends, and every device derives everything by replaying it. There is nothing to
   * delete: the row is on three phones and a server. So withdrawal is a thing that HAPPENED, in
   * the same way ending a trip early is — see `exempt`, which ends a period by writing a second
   * event rather than by removing the first.
   *
   * That also keeps the history honest. "Sam logged 3 puffs and took it back" is what occurred,
   * and a log that could forget the first half would be a log you could quietly launder.
   *
   * ---- Why it names a source ----
   *
   * Because the point is to reveal what is UNDERNEATH. A manual number overrules every sensor for
   * its day, deliberately — typing one in is how you overrule a watch that over-counted. The cost
   * is that it overrules for ever, including after the watch catches up and is right again.
   * Clearing the manual entry alone puts the sensor's own reading back in charge, rather than
   * blanking the day.
   *
   * ---- What an older build does with it ----
   *
   * Skips it, via isKnown, and goes on showing the withdrawn number. That is a real divergence and
   * it is the better of the two available ones: the alternative shape — a LOG carrying a marker —
   * reads on an old build as a logged ZERO, which is a number nobody entered, and on a ceiling it
   * is a perfect day nobody had. A stale reading is at least a state that once existed.
   */
  clearLog: (habitId, memberId, day, source = SOURCE.MANUAL, eventId = null) =>
    ({ type: T.LOG_CLEAR, payload: p({ habitId, memberId, day, source, ...(eventId ? { eventId } : {}) }) }),
  // [eventId] narrows the withdrawal to the one entry that event wrote ("remove the 5 at 14:40").
  // A build from before it existed reads the same type without the field and withdraws the whole
  // day's typed entries instead: the lenient side, and only until that phone loads the new page.

  /** Which program a member follows. One per member; the latest wins. `null` to follow none. */
  program: (memberId, programId) =>
    ({ type: T.PROGRAM, payload: p({ memberId, programId }) }),

  /**
   * A cheer, from [memberId] to [to], for one thing on one [day]: `about` is a habitId, or "week"
   * for the week as a whole. Social only: nothing here is scored, ranked or counted towards a level.
   * The sender rides in memberId so a merged identity folds the same way every other event does.
   * An older build does not know the type and skips it, which only means it shows no cheer.
   */
  cheer: (memberId, to, day, about = "week") =>
    ({ type: T.CHEER, payload: p({ memberId, to, day, about }) }),

  /**
   * A nudge, from [memberId] to [to], about what is still open for them on [day]. It reaches their
   * phone on its next sync and is shown on their Today while those habits are still waiting. One
   * per pair per day: the reducer keeps the first and ignores the rest, so it cannot become nagging.
   */
  nudge: (memberId, to, day, habitIds = []) =>
    ({ type: T.NUDGE, payload: p({ memberId, to, day, habitIds }) }),

  /**
   * One finished workout.
   *
   * `exercises` is `[{ id, sets: [n, n, n] }]` — the number done in each set, reps or seconds as
   * the exercise defines. Rope days carry `rounds`, `work` and `rest` as well, since what was done
   * there is a count of intervals at a length rather than a count of reps.
   *
   * Keyed in replay on member + day + session, latest wins, so finishing the same session twice in
   * a day corrects rather than duplicates. The Workouts habit sees it through a separate LOG event
   * written alongside — see store.finishWorkout — because "a workout happened" is the habit's
   * business and "what the sets were" is this event's.
   */
  workout: (memberId, programId, sessionId, day, fields = {}) =>
    ({ type: T.WORKOUT, payload: p({ memberId, programId, sessionId, day, ...fields }) }),
  // What a watch said while one session ran, read out of Health Connect by the phone afterwards
  // and laid over the workout by sessionId + day. `fields`: kcal, hrAvg, hrMax, hrMin, samples,
  // exercises: [{ id, kcal, hrAvg, hrMax }], source. Latest wins: the phone re-reads a workout
  // for two days as the watch's data trickles in, and each read replaces the last.
  vitals: (memberId, sessionId, day, fields = {}) =>
    ({ type: T.VITALS, payload: p({ memberId, sessionId, day, ...fields }) }),
};

/** Is this a habit event this build understands? Used by replay() to skip the rest. */
export function isKnown(type, payload) {
  if (!Object.values(T).includes(type)) return false;
  const v = Number(payload && payload.v) || 1;
  return v <= SCHEMA_VERSION;
}

const _isStr = (x) => typeof x === "string" && x.length > 0;
const _isDay = (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);

/**
 * Is this event well-formed enough to replay safely?
 *
 * The write boundary (store.commit) refuses to write one that fails, and replay skips one that
 * slips in anyway — the defence against a "poison event" injected straight at the API, malformed
 * but the right type, that would otherwise throw mid-replay and freeze every device in the room.
 * Deliberately lenient: it checks only the fields a reducer dereferences, so no event that is
 * valid today is rejected. Unknown-but-known-type shapes pass; isKnown gates the type and version.
 */
export function validate(type, payload) {
  const p = payload || {};
  switch (type) {
    case T.LOG:          return _isStr(p.habitId) && _isStr(p.memberId) && _isDay(p.day); // value is coerced by the reducer; mirror its guard exactly, no stricter
    case T.LOG_CLEAR:    return _isStr(p.habitId) && _isStr(p.memberId) && _isDay(p.day) && (p.eventId == null || _isStr(p.eventId));
    case T.HABIT_DEF:    return _isStr(p.habitId);
    case T.HABIT_DELETE: return _isStr(p.habitId);
    case T.MEMBER:       return _isStr(p.memberId);
    case T.MEMBER_MERGE: return _isStr(p.from) && _isStr(p.into);
    case T.EXCLUDE:      return _isStr(p.memberId) || _isStr(p.habitId);
    case T.GOAL:         return _isStr(p.memberId) && _isStr(p.habitId);
    case T.BINDING:      return _isStr(p.memberId) && _isStr(p.habitId);
    case T.PROGRAM:      return _isStr(p.memberId);
    case T.WORKOUT:      return _isStr(p.memberId) && _isDay(p.day);
    case T.VITALS:       return _isStr(p.memberId) && _isDay(p.day);
    case T.EXEMPT:       return _isStr(p.memberId) && _isDay(p.from) && _isDay(p.to);
    case T.CHEER:        return _isStr(p.memberId) && _isStr(p.to) && _isDay(p.day) && (p.about == null || _isStr(p.about));
    case T.NUDGE:        return _isStr(p.memberId) && _isStr(p.to) && _isDay(p.day) && (p.habitIds == null || Array.isArray(p.habitIds));
    case T.META:         return true;
    default:             return true;
  }
}
