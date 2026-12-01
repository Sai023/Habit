// habits.js — pure functions. Given the group's event log, derive everything the UI shows.
//
// Nothing here touches storage, the network or the DOM, so the whole streak/grace/leaderboard
// model is testable with node built-ins and every device derives byte-identical results from the
// same log. That property is the entire reason this is a function and not a database trigger.
//
// ---- Why not a trigger ----
//
// Events arrive OUT OF ORDER by design: the offline queue drains days late, a watch backfills
// last night's sleep this morning, and (if it is ever built) a Strava webhook can land Tuesday's
// ride on Thursday. A trigger fires in INSERT order, so it would already have burned a grace
// token on a Tuesday that turns out to have been completed. Deriving on read, by walking days in
// CALENDAR order, is correct under any arrival order.
//
// ---- The four states ----
//
//   HIT      the day's value met the target, direction-aware
//   MISS     it did not, and we can tell
//   NO_DATA  an automatic source reported nothing — never breaks a streak, never counts as a hit
//   EXEMPT   a rest day, Travel Mode, or a grace token spent
//
// NO_DATA is the load-bearing one. Without it the friend on the older phone with the harder sync
// path loses their streak to a pipeline outage rather than to anything they did — which is also
// exactly the person the leaderboard would otherwise punish.

import {
  T, AT_LEAST, AT_MOST, AUTOMATIC_SOURCES, VISIBILITY, AGGREGATE, SOURCE, METRIC,
  HEALTH_METRICS, PAUSE_METRICS, isInterventionHabit,
  PERIOD, GRACE_BY_PERIOD, MAX_BACKFILL_DAYS, HABIT_DEFAULTS, isKnown, validate,
  LEGACY_METRIC, LEGACY_NAME,
  SCORED_METRICS, PROVIDER_DAY_METRICS,
} from "./schema.js";

export const HIT = "HIT";
export const MISS = "MISS";
export const NO_DATA = "NO_DATA";
export const EXEMPT = "EXEMPT";

const MAX_WALK_DAYS = 400; // guard: nothing should ever walk further back than this

// ============================================================================
// Calendar helpers — day KEYS, not dates
// ============================================================================

const _fmt = new Map();
function formatter(tz) {
  let f = _fmt.get(tz);
  if (!f) {
    // "en-CA" formats as YYYY-MM-DD, which is exactly what we want a key to look like.
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
    });
    _fmt.set(tz, f);
  }
  return f;
}

/**
 * The day an instant belongs to, in a PINNED timezone, with a configurable day start.
 *
 * Two edge cases this exists to kill:
 *   - 23:30 in Johannesburg is already tomorrow in UTC. A UTC date key silently moves half the
 *     group's evening activity onto the wrong day.
 *   - A puff at 01:00 belongs to yesterday in every human's mental model. dayStartHour (default
 *     04:00) makes the app agree with them.
 *
 * The timezone is a habit setting rather than the device's, so flying somewhere does not stretch
 * or squash a day and hand someone two chances at the same streak.
 */
export function dayKey(ts, tz = "UTC", dayStartHour = 0) {
  const parts = formatter(tz).formatToParts(new Date(ts));
  const get = (type) => parts.find((x) => x.type === type).value;
  const date = get("year") + "-" + get("month") + "-" + get("day");
  const hour = Number(get("hour")) % 24; // some ICU builds emit "24" for midnight
  return hour < dayStartHour ? addDays(date, -1) : date;
}

/** Calendar arithmetic on a day key. Pure string in, pure string out — no timezone involved. */
export function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
  const pad = (x) => String(x).padStart(2, "0");
  return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" + pad(dt.getUTCDate());
}

/** Whole days from `a` to `b` (negative when b is earlier). */
export function daysBetween(a, b) {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** ISO weekday: 1 = Monday .. 7 = Sunday. */
export function isoDayOfWeek(day) {
  const [y, m, d] = day.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

// ============================================================================
// Periods — the unit a habit is actually judged over
// ============================================================================
//
// Not every commitment is daily, and forcing one to be makes it a lie: "exercise three times a
// week" is not "exercise 0.43 times a day", and a savings target is one question asked once a
// month. A period key is a day ("2026-03-02"), an ISO week ("2026-W10") or a month ("2026-03"),
// and status, streaks, grace and the board all work in whichever one a habit uses.
//
// Logs are unchanged: they still carry a day, and the period is derived from it. That is
// deliberate — changing a habit from daily to weekly must not orphan its history.

const MS_DAY = 86400000;

function utcOf(day) {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}
function dayOf(ms) {
  const dt = new Date(ms);
  const pad = (x) => String(x).padStart(2, "0");
  return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" + pad(dt.getUTCDate());
}

/**
 * The ISO week a day belongs to, as "YYYY-Www".
 *
 * ISO rather than "the week containing 1 January", because that convention produces a one- or
 * two-day stub week at the turn of the year — a week a weekly target cannot physically be met in,
 * handing everyone a guaranteed miss every new year.
 */
export function isoWeekKey(day) {
  const monday = utcOf(day) - (isoDayOfWeek(day) - 1) * MS_DAY;
  const thursday = monday + 3 * MS_DAY; // the week's Thursday decides which year it belongs to
  const isoYear = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(isoYear, 0, 4);
  const week1Monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * MS_DAY;
  const week = Math.round((monday - week1Monday) / (7 * MS_DAY)) + 1;
  return isoYear + "-W" + String(week).padStart(2, "0");
}

/**
 * Which day of the month a "month" begins on.
 *
 * A monthly habit's month is the season's: when the group runs seasons from the 20th, a savings
 * goal is judged from the 20th to the 19th too, so "this month" means one thing on the board and
 * on the card. Anything that is not a sensible cycle day — including nothing at all — is the 1st,
 * which is every existing caller and every existing test. Capped at 28 like the schedule itself,
 * so no month has to be asked how long February is.
 */
function anchorOf(monthStart) {
  return Number.isInteger(monthStart) && monthStart >= 2 && monthStart <= 28 ? monthStart : 1;
}

/** "YYYY-MM" moved by n months, either way across a year end. */
function shiftMonthKey(key, n) {
  const [y, m] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return Math.floor(total / 12) + "-" + String((((total % 12) + 12) % 12) + 1).padStart(2, "0");
}

/**
 * Which period a day falls in, for a habit on that cadence.
 *
 * A month key is "YYYY-MM" whatever day it starts on: with a start of 20 it names the month that
 * BEGINS on the 20th of YYYY-MM, so the 19th belongs to the key before. The key stays what every
 * reader already parses; only where it starts and ends moves.
 */
export function periodKey(day, period, monthStart = 1) {
  if (period === PERIOD.MONTH) {
    const a = anchorOf(monthStart);
    if (a === 1 || Number(day.slice(8, 10)) >= a) return day.slice(0, 7);
    return shiftMonthKey(day.slice(0, 7), -1);
  }
  if (period === PERIOD.WEEK) return isoWeekKey(day);
  return day;
}

/** The first day of a period. */
export function periodStart(key, period, monthStart = 1) {
  if (period === PERIOD.MONTH) return key + "-" + String(anchorOf(monthStart)).padStart(2, "0");
  if (period === PERIOD.WEEK) {
    const [y, w] = key.split("-W").map(Number);
    const jan4 = Date.UTC(y, 0, 4);
    const week1Monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * MS_DAY;
    return dayOf(week1Monday + (w - 1) * 7 * MS_DAY);
  }
  return key;
}

/** The last day of a period. */
export function periodEnd(key, period, monthStart = 1) {
  if (period === PERIOD.MONTH) {
    const a = anchorOf(monthStart);
    if (a !== 1) return addDays(periodStart(shiftMonthKey(key, 1), period, a), -1);
    const [y, m] = key.split("-").map(Number);
    return dayOf(Date.UTC(y, m, 1) - MS_DAY); // the day before the first of next month
  }
  if (period === PERIOD.WEEK) return addDays(periodStart(key, period), 6);
  return key;
}

/** Every day in a period, in order. */
export function daysInPeriod(key, period, monthStart = 1) {
  if (period === PERIOD.DAY) return [key];
  const out = [];
  const last = periodEnd(key, period, monthStart);
  for (let d = periodStart(key, period, monthStart); daysBetween(d, last) >= 0; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The distinct periods a range of days touches, in order. */
export function periodsBetween(fromDay, toDay, period, monthStart = 1) {
  const out = [];
  let previous = null;
  for (let d = fromDay; daysBetween(d, toDay) >= 0; d = addDays(d, 1)) {
    const key = periodKey(d, period, monthStart);
    if (key !== previous) { out.push(key); previous = key; }
  }
  return out;
}

// ============================================================================
// Event ordering
// ============================================================================

/**
 * When an event was authored, as far as anything here can check.
 *
 * The device says. Every guard in replay that asks "when was this written" — the backfill window,
 * the no-backdating rule on travel, when a goal change starts counting, a habit's birthday — was
 * reading that claim straight, which means a device with a wrong clock could answer differently
 * from every other device in the group and be believed.
 *
 * The server already stamps arrival, and every device receives it: an event cannot have been
 * authored AFTER the server saw it, so `min(claim, arrival)` is a bound that costs nothing to
 * check and is identical on every phone.
 *
 * ---- What this closes, and what it does not ----
 *
 * A clock set FORWARD is closed. It was the more useful lie: it wins every last-write-wins race,
 * it makes "today" a day that has not happened, it moves a goal change onto a day nobody has
 * played yet, and it makes a habit's birthday later so fewer past days are judged.
 *
 * A clock set BACK is not, and cannot be from here. An event claiming to be older than its arrival
 * is exactly what a week offline looks like, and the backfill window is deliberately built to
 * honour that — see the note on T.LOG. Choosing arrival instead would close the lie and take
 * genuine offline logging with it, so the bound only ever clamps DOWN.
 *
 * `orderKey` has always done this for sort order. It is the same question, so it is now the same
 * function — two copies of a rule about trusting clocks is one copy too many.
 */
export function authoredAt(e) {
  const ts = Number(e && e.ts) || 0;
  const serverTs = Number(e && e.serverTs) || 0;
  return serverTs ? Math.min(ts, serverTs) : ts;
}

/**
 * Replay order, clamped the same way.
 *
 * A device whose clock runs FAST would otherwise stamp its writes into the future and win every
 * last-write-wins race, even against someone who acted afterwards having seen the change. A SLOW
 * clock keeps its earlier stamp and loses, which is the safe direction to be wrong in. `seq` then
 * the id break ties, so the order is total and identical on every device. (Same rule as Passport's
 * model.js — deliberately.)
 */
export function orderKey(e) {
  return authoredAt(e);
}

export function sortEvents(list) {
  return (list || []).slice().sort((a, b) => {
    const ka = orderKey(a), kb = orderKey(b);
    if (ka !== kb) return ka - kb;
    const sa = typeof a.seq === "number" ? a.seq : Infinity;
    const sb = typeof b.seq === "number" ? b.seq : Infinity;
    if (sa !== sb) return sa - sb;
    return String(a.eventId || "").localeCompare(String(b.eventId || ""));
  });
}

// ============================================================================
// Replay
// ============================================================================

/** The answers a visibility event may carry. Anything else is a typo and is ignored. */
const VISIBLE = new Set(Object.values(VISIBILITY));

function normalizeHabit(p, createdDay) {
  const h = { ...HABIT_DEFAULTS, ...p, createdDay };
  // A metric this build has retired becomes the one that replaced it. See LEGACY_METRIC.
  if (h.metric && LEGACY_METRIC[h.metric]) h.metric = LEGACY_METRIC[h.metric];
  // And a name it has retired, but only where nobody has typed over it. See LEGACY_NAME.
  const renamed = h.metric && LEGACY_NAME[h.metric] && LEGACY_NAME[h.metric][h.name];
  if (renamed) h.name = renamed;
  h.days = Array.isArray(h.days) && h.days.length ? h.days.map(Number) : HABIT_DEFAULTS.days;
  h.period = Object.values(PERIOD).includes(h.period) ? h.period : PERIOD.DAY;
  h.weight = Number(h.weight) > 0 ? Number(h.weight) : 1;
  // Grace defaults to the cadence rather than to a constant: one token per seven clean MONTHS is
  // unreachable, and one per seven clean days applied to a weekly habit forgives a third of the
  // year. An explicit setting still wins.
  h.grace = { ...(GRACE_BY_PERIOD[h.period] || HABIT_DEFAULTS.grace), ...(p.grace || {}) };
  h.target = Number(h.target) || 0;
  h.dayStartHour = Number.isFinite(Number(h.dayStartHour)) ? Number(h.dayStartHour) : 4;
  // A sensor-counted metric is judged on the day its provider uses: midnight to midnight.
  //
  // Decided HERE, on replay, and not on the form. It was on the form, which meant a habit
  // created before the rule kept its 04:00 day until somebody re-saved it — and nobody did, so
  // Goal Buddy's Saturday still ran from four in the morning while Samsung Health's ran from
  // midnight, and the two numbers for the same day went on disagreeing by exactly the steps
  // taken between midnight and four. A rule about what a day IS has to hold for every habit on
  // every phone the moment the build lands, which only replay can promise. Sleep is not in the
  // set: a night belongs to the morning it ends. See PROVIDER_DAY_METRICS.
  if (PROVIDER_DAY_METRICS.has(h.metric)) h.dayStartHour = 0;
  // Which of the four shares this counts towards. A plain string, kept as given: score.js decides
  // what an unrecognised one means, so replay does not need a table of them.
  h.category = typeof p.category === "string" && p.category ? p.category : (h.category ?? null);
  // The unit of measurement, defaulting to the metric. Explicit so a genuine unit change (glasses
  // to millilitres, counted to metered) is recorded on the definition and dated in `history`,
  // rather than a number silently coming to mean something new. See unitOn and the read-model's
  // per-day unit, which refuses to average or correlate across a change of scale.
  h.unit = (typeof p.unit === "string" && p.unit) ? p.unit : h.metric;
  h.remindAt = Number.isFinite(Number(p.remindAt)) && Number(p.remindAt) >= 0
    ? Math.min(1439, Math.round(Number(p.remindAt)))
    : (p.remindAt === null ? null : (h.remindAt ?? null));
  // Everything counts unless somebody says otherwise.
  //
  // Reduce habits used to opt OUT by default, on the reasoning that being bottom of a quitting
  // metric produces hidden logs rather than quitting. That was right when the board was one pooled
  // ratio and the only thing a habit could do was drag you down it.
  //
  // Categories changed the shape of the argument. Discipline is thirty per cent of the day and it
  // is MADE of reduce habits — screen time and the vape are the only two things in it — so
  // defaulting them off did not protect anybody, it deleted the category. A phone tracking steps,
  // sleep and a vape was being scored on two of the three and never told which.
  //
  // The protection it was reaching for still exists and lives where it belongs: a silent pipeline
  // is shown as "not reported" on the board rather than scored, and a ceiling cannot be failed by
  // a sensor going quiet.
  //
  // ---- Why this is derived and not stored ----
  //
  // It used to default to true and be a checkbox, which meant every habit anybody invented took a
  // share of the day. The four category weights are fixed and split across whatever is eligible,
  // so one person adding a habit of their own re-weighted the day for THEMSELVES against everyone
  // else — two people running the same six habits, scored on different arithmetic, with nothing on
  // screen saying so.
  //
  // A competition needs the same events for everyone, so the list is the group's and lives in the
  // schema. Reading it from the metric rather than from the payload also means the answer is the
  // same on every device and for every event ever written, including the ones recorded while the
  // checkbox still existed.
  h.scored = SCORED_METRICS.has(h.metric);

  // See schema: null means "the days it is scored on", which for a daily habit is `days` and for
  // anything longer is every day.
  h.remindDays = Array.isArray(p.remindDays) && p.remindDays.length
    ? p.remindDays.map(Number)
    : null;
  return h;
}

const logKey = (habitId, memberId, day) => habitId + "|" + memberId + "|" + day;

/**
 * Fold the log into the current picture of the group. Unknown event types and future schema
 * versions are SKIPPED, never thrown on: three sideloaded phones will not all update on the same
 * day, and an old build must degrade quietly rather than corrupt a shared log.
 */
/**
 * Is a log authored on `authoredDay` allowed to describe `p.day`?
 *
 * The two-day rule, and the one exception to it. The rule: a log more than MAX_BACKFILL_DAYS
 * after its day is ignored, so last week's crown is not winnable on Tuesday. The exception: a
 * steps habit somebody keeps BY HAND may be written for any earlier day of the same week. A
 * watch backfills a week on its own when it reconnects; a person without one has only the
 * evening they remember to type it, and a missed evening was a missed day for good — which is
 * a penalty for not owning a watch, not for not walking.
 *
 * Tightly scoped, on purpose: steps only, only where the person's OWN binding is manual (an
 * override typed over a watch keeps the two days), only logs that say they were typed, and never
 * across a Monday — the finished week stays finished. See keptByHandAllWeek for the UI's half.
 */
function withinBackfill(habit, bindings, logs, p, authoredDay) {
  if (daysBetween(p.day, authoredDay) <= MAX_BACKFILL_DAYS) return true;
  if (!habit || p.day > authoredDay) return false;
  return habit.metric === METRIC.STEPS
    && (habit.period || PERIOD.DAY) === PERIOD.DAY
    && (p.source || SOURCE.MANUAL) === SOURCE.MANUAL
    && byHand(habit, bindings.get(p.memberId + "|" + habit.habitId) || habit.source, logs, p.memberId)
    && isoWeekKey(p.day) === isoWeekKey(authoredDay);
}

/**
 * Does this person keep this habit by hand?
 *
 * Bound to manual, plainly. But also bound to a sensor that has never once reported: a Samsung
 * with Health Connect installed binds its owner to it on the goals sheet, and then nothing writes
 * steps into it, and every day of that person's steps is typed. The binding says watch; the
 * record says hand. The record is what is true, and it is also what cannot be arranged — the day
 * a sensor row does arrive, the door closes.
 */
function byHand(habit, bound, logs, memberId) {
  if (bound === SOURCE.MANUAL) return true;
  const prefix = habit.habitId + "|" + memberId + "|";
  for (const [key, entries] of logs) {
    if (!key.startsWith(prefix)) continue;
    if (entries.some((e) => AUTOMATIC_SOURCES.has(e.source))) return false;
  }
  return true;
}

/**
 * The habit whose day is the GROUP's day: the first one that is not judged on a provider's day.
 *
 * The app's "today" — the day a typed number lands on, the day the Today tab shows, the hour
 * the level banks — comes off one habit. It was simply the first habit, and the first habit is
 * Steps, whose day is now midnight to midnight because Samsung Health's is. Taking the group's
 * day from it would have moved every vape entry typed after midnight onto the wrong night. The
 * group's day is the 04:00 one its hand-kept habits use; a sensor's habit keeps its own day for
 * its own reads, and only for those.
 */
export function groupDayHabit(state) {
  const all = [...state.habits.values()];
  return all.find((h) => !PROVIDER_DAY_METRICS.has(h.metric)) || all[0] || null;
}

/**
 * The UI's half of the same rule: may this person enter this habit for earlier days of the week?
 * True only for a steps habit they keep by hand — see byHand. Everything else is today, and two
 * days for the sensors that arrive late.
 */
export function keptByHandAllWeek(state, habit, memberId) {
  return habit.metric === METRIC.STEPS
    && (habit.period || PERIOD.DAY) === PERIOD.DAY
    && byHand(habit, sourceFor(state, habit, memberId), state.logs, memberId);
}

/**
 * The season rule a meta line carries, or null if it carries none.
 *
 * Validated here, once, so nothing downstream has to ask whether a date is a date. A malformed
 * line is dropped rather than obeyed: a season that starts on "yesterday" must not blank the
 * standings. A schedule's day of the month is capped at 28, the last day every month has — the
 * 29th, 30th and 31st would need a rule about February that nobody wants to explain.
 */
function seasonRule(p) {
  const isDay = (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
  const cycle = p.seasonCycle;
  if (cycle && typeof cycle === "object") {
    const every = cycle.day;
    if (isDay(cycle.from) && Number.isInteger(every) && every >= 1 && every <= 28) {
      return { from: cycle.from, every };
    }
    return null;
  }
  if (isDay(p.seasonFrom)) {
    const weeks = p.seasonWeeks;
    return { from: p.seasonFrom, weeks: Number.isInteger(weeks) && weeks > 0 && weeks <= 104 ? weeks : null };
  }
  return null;
}

export function replay(events) {
  const habits = new Map();
  // A deleted habit is retired, not dropped: its last definition is kept here so it can be brought
  // back — under its own id, so its logs reattach — by anyone. See HABIT_DELETE / HABIT_DEF below.
  const retired = new Map();   // habitId -> { def, at, by }
  const members = new Map();
  const logs = new Map();     // "habit|member|day" -> [{ source, value, ts, externalId }]
  const programs = new Map(); // member -> programId
  const workouts = new Map(); // member -> [{ programId, sessionId, day, exercises, rounds, ... }]
  const vitals = new Map();   // "member|session|day" -> { kcal, hrAvg, ... } while its workout has not replayed yet
  const exemptions = [];
  const bindings = new Map();  // "member|habit" -> source
  const goals = new Map();     // "member|habit" -> { target, active }
  // Cheers and nudges, in replay order. Social only: nothing reads these to score anything.
  const social = [];
  const socialSeen = new Set();
  let meta = {};

  // ---- Identity: fold merged member ids onto one canonical id ----
  //
  // A merge is a FACT ("these two ids are the same person"), not an action with a moment, so it is
  // order-independent — union-find over every merge event, applied to every member-keyed event
  // whether it was written before or after the merge. Resolving here, at the one place the loop
  // reads a payload, means logs, goals, streaks, the board and the read-model all unify at once
  // and none of them needs to know identities were ever split. See canonicalMember / aliasesOf.
  const _parent = new Map();
  const _root = (id) => {
    let r = id; const seen = new Set();
    while (_parent.has(r) && !seen.has(r)) { seen.add(r); r = _parent.get(r); }
    return r;
  };
  for (const e of events || []) {
    if (e && e.type === T.MEMBER_MERGE && e.payload && e.payload.from && e.payload.into) {
      const a = _root(e.payload.from), b = _root(e.payload.into);
      if (a !== b) _parent.set(a, b); // fold `from` INTO `into`
    }
  }
  const canon = (id) => (id == null ? id : _root(id));
  const excluded = { members: new Set(), habits: new Set() }; // marked out of analysis, not deleted
  // "habitId|memberId" for every member who has actually ENGAGED with a habit — logged it at
  // least once, or set a goal for it. This is stronger than isTracking (which defaults to "in"
  // for the whole group): a member merely carried along by the group default, who has never
  // touched a manual habit, is not IN it, and their silence must not be scored as a miss. Keyed on
  // canonical member ids (the alias rewrite runs before these cases). See engagedWith.
  const engaged = new Set();
  const aliases = new Map(); // duplicate id -> the id it now reads as
  for (const e of events || []) {
    if (e && e.type === T.MEMBER_MERGE && e.payload) {
      for (const id of [e.payload.from, e.payload.into]) {
        const c = canon(id);
        if (id && c !== id) aliases.set(id, c);
      }
    }
  }

  for (const e of sortEvents(events)) {
    let p = e.payload || {};
    if (!isKnown(e.type, p)) continue;
    if (!validate(e.type, p)) continue; // malformed but right-typed — skip, don't let it throw mid-replay
    if (e.type === T.MEMBER_MERGE) continue; // consumed by the pre-scan above

    // Rewrite an aliased member id to its canonical one, once, for every case below.
    let aliasedMember = false;
    if (p.memberId != null) {
      const c = canon(p.memberId);
      if (c !== p.memberId) { p = { ...p, memberId: c }; aliasedMember = true; }
    }

    switch (e.type) {
      /**
       * A cheer or a nudge. Both ids canonical (a merged identity cheers as one person), never to
       * yourself, and the first of each kind wins: one cheer per sender per thing per day, one nudge
       * per pair per day. Replay order is the same on every phone, so the same one survives on all.
       */
      case T.CHEER:
      case T.NUDGE: {
        const from = p.memberId;
        const to = canon(p.to);
        if (!from || !to || from === to) break;
        const cheer = e.type === T.CHEER;
        const about = cheer ? (typeof p.about === "string" && p.about ? p.about : "week") : null;
        const key = (cheer ? "c|" + about : "n") + "|" + from + "|" + to + "|" + p.day;
        if (socialSeen.has(key)) break;
        socialSeen.add(key);
        social.push({
          kind: cheer ? "cheer" : "nudge",
          from, to, day: p.day, about,
          habitIds: cheer ? null : (Array.isArray(p.habitIds) ? p.habitIds.filter((x) => typeof x === "string") : []),
          ts: authoredAt(e),
        });
        break;
      }

      case T.META: {
        const next = { ...meta, ...p };
        // The trail of season rules, in the order they were written — see season.js for what a
        // rule is and how windows come from it.
        //
        // There is only ever one `seasonFrom`, and starting a season overwrites it, so a group on
        // its third season could not read who won the first two; and between booking a season and
        // the day it began the line was not in force yet — correctly — so the board fell all the
        // way back to the first habit's day and showed an unrelated week labelled "Season over".
        // A trail remembers every window there ever was. Derived here rather than written by the
        // client: it is a fact about the log, and every device produces the same one on replay.
        // Never taken from the payload itself — a client cannot hand replay its own history.
        const rule = seasonRule(p);
        next.seasonRules = rule ? [...(meta.seasonRules || []), rule] : (meta.seasonRules || []);
        meta = next;
        break;
      }

      case T.MEMBER:
        if (!p.memberId) break;
        // Retiring somebody, which is what a duplicate identity needs.
        //
        // One person can end up with two member ids — a rejoin, a reinstall, the wrong code pasted
        // once — and until now nothing could take the second one off the board. It sat at zero per
        // cent for ever, dragged "nobody is the clown this week" out of the engine every week, and
        // would have carried into every future season, because members were append-only.
        //
        // Their logs are left where they are. Nothing reads a non-member's numbers: every board,
        // tally and summary is driven by the member list, so removing the row is enough and
        // rewriting history would be the more dangerous half of the same job.
        // A "removed" line from an ALIAS must not delete the canonical member it folds into —
        // the duplicate may well have been removed before it was merged. Only a member removing
        // their own (canonical) row takes it off the board.
        if (p.removed) { if (!aliasedMember) members.delete(p.memberId); }
        else {
          // The day they joined, kept from the FIRST member line: a rename later must not move
          // it. Lifetime XP counts from here — see levels.js. Across a merge, "first" spans both
          // ids, so the earlier join day wins (events replay in time order, so prev holds it).
          const prev = members.get(p.memberId);
          const tz = (meta && meta.tz) || HABIT_DEFAULTS.tz;
          members.set(p.memberId, {
            memberId: p.memberId,
            // The kept id's own name stands; a folded-in duplicate does not rename the person.
            name: (aliasedMember && prev) ? prev.name : (p.name || p.memberId),
            since: prev && prev.since ? prev.since : dayKey(authoredAt(e), tz, HABIT_DEFAULTS.dayStartHour),
          });
        }
        break;

      case T.EXCLUDE: {
        // An analysis-only marker; latest write wins per target. memberId is already canonical
        // (the alias rewrite ran above), so excluding a person covers all their folded ids.
        if (p.habitId) { if (p.excluded === false) excluded.habits.delete(p.habitId); else excluded.habits.add(p.habitId); }
        if (p.memberId) { if (p.excluded === false) excluded.members.delete(p.memberId); else excluded.members.add(p.memberId); }
        break;
      }

      case T.HABIT_DEF: {
        if (!p.habitId) break;
        // A live habit's previous form, or — when this is bringing back a deleted one — the form it
        // had when it was retired. Restoring through the retired def is what preserves the habit's
        // birthday (and so its taper and streak start) instead of resetting it to the day it came
        // back. An ordinary edit and a restore are therefore the same event, handled identically.
        const prev = habits.get(p.habitId) || (retired.get(p.habitId) && retired.get(p.habitId).def);
        // A habit's birthday is set once, by its first definition. Later edits must not move it,
        // or every taper step and every streak start would shift with a rename.
        const tz = p.tz || (prev && prev.tz) || HABIT_DEFAULTS.tz;
        const startHour = p.dayStartHour != null ? p.dayStartHour
          : (prev ? prev.dayStartHour : HABIT_DEFAULTS.dayStartHour);
        const createdDay = prev ? prev.createdDay : dayKey(authoredAt(e), tz, startHour);
        const next = normalizeHabit({ ...(prev || {}), ...p }, createdDay);
        // The same cheat one level up: the group's target is the fallback for anybody without a
        // goal of their own, and editing it re-scored all of history too. A habit's first
        // definition counts from its birthday; later changes to the number count from the next
        // day, exactly like a personal goal.
        const targets = (prev && prev.targets) ? prev.targets.slice() : [];
        if (!targets.length) {
          targets.push({ from: createdDay, target: next.target });
        } else if (targets[targets.length - 1].target !== next.target) {
          targets.push({ from: addDays(dayKey(authoredAt(e), tz, startHour), 1), target: next.target });
        }
        next.targets = targets;
        // The same effective-dating for what the habit IS, not just its number: name and unit, in
        // the order they changed. The first entry counts from the birthday; a later change counts
        // from the next day, so the old meaning held through the day it changed. This is what lets
        // a unit switch be modelled instead of silently drifting — see unitOn / nameOn.
        const history = (prev && prev.history) ? prev.history.slice() : [];
        const lastH = history[history.length - 1];
        if (!lastH) {
          history.push({ from: createdDay, name: next.name, unit: next.unit });
        } else if (lastH.name !== next.name || lastH.unit !== next.unit) {
          history.push({ from: addDays(dayKey(authoredAt(e), tz, startHour), 1), name: next.name, unit: next.unit });
        }
        next.history = history;
        habits.set(p.habitId, next);
        retired.delete(p.habitId); // live again, so it leaves the retired list
        break;
      }

      case T.HABIT_DELETE: {
        // Retire, do not drop. The definition is kept so the group can bring it back, and the logs
        // never move. A delete syncs to everyone the instant one member taps it, so the whole point
        // of keeping it recoverable is that this cannot be a one-tap way to lose everyone's history.
        const gone = habits.get(p.habitId);
        if (gone) retired.set(p.habitId, { def: gone, at: authoredAt(e), by: e.author || null });
        habits.delete(p.habitId);
        break;
      }

      case T.LOG: {
        if (!p.habitId || !p.memberId || !p.day) break;
        const h = habits.get(p.habitId);
        const tz = (h && h.tz) || HABIT_DEFAULTS.tz;
        const startHour = h ? h.dayStartHour : HABIT_DEFAULTS.dayStartHour;
        // Reject a log authored long after the day it describes. This is what stops history being
        // rewritten — otherwise last week's crown is winnable on Tuesday. It keys off when the
        // OBSERVATION was made, not when it synced, so a week offline still backfills correctly.
        const authoredDay = dayKey(authoredAt(e), tz, startHour);
        if (!withinBackfill(h, bindings, logs, p, authoredDay)) break;

        const k = logKey(p.habitId, p.memberId, p.day);
        if (!logs.has(k)) logs.set(k, []);
        const start = Number(p.start), end = Number(p.end);
        const reading = Number.isFinite(p.reading) ? p.reading : null;
        const src = p.source || SOURCE.MANUAL;
        // Provenance. Stamped at the write boundary where it is known; for older events without it,
        // derived: a reading is a meter, an automatic source is a sensor, anything else was typed.
        const entryMethod = p.entryMethod
          || (reading !== null ? "meter" : (AUTOMATIC_SOURCES.has(src) ? "sensor" : "typed"));
        logs.get(k).push({
          source: src,
          value: Number(p.value) || 0,
          ts: authoredAt(e),
          // Which event wrote it, so one typed entry can be taken back on its own (LOG_CLEAR with
          // an eventId) rather than the whole day's.
          eventId: typeof e.eventId === "string" ? e.eventId : null,
          externalId: p.externalId || null,
          reading,
          entryMethod,
          // The activity's name, when the shell knew it (Health Connect's exercise type for a
          // watch-detected workout). Lets the workout history read "Tennis" rather than "Workout".
          title: typeof p.title === "string" && p.title ? p.title : null,
          // When it ran — a night's sleep, from the watch, the phone's quiet gap, or typed. Only
          // a pair that makes sense is kept; the value stands on its own either way.
          start: Number.isFinite(start) && Number.isFinite(end) && end > start ? start : null,
          end: Number.isFinite(start) && Number.isFinite(end) && end > start ? end : null,
        });
        engaged.add(p.habitId + "|" + p.memberId);
        break;
      }

      /**
       * Take back what this member typed for one habit-day.
       *
       * Filters the entries accumulated SO FAR. Everything is in replay order, so a log written
       * after the withdrawal is simply pushed afterwards and survives — which is what makes
       * "clear it, then enter the right number" work as two ordinary events rather than needing a
       * replace operation of its own.
       *
       * The same backfill guard as T.LOG, and for the same reason: without it, last week's crown
       * is winnable on Tuesday by withdrawing the days that lost it.
       */
      case T.LOG_CLEAR: {
        if (!p.habitId || !p.memberId || !p.day) break;
        const h = habits.get(p.habitId);
        const tz = (h && h.tz) || HABIT_DEFAULTS.tz;
        const startHour = h ? h.dayStartHour : HABIT_DEFAULTS.dayStartHour;
        const authoredDay = dayKey(authoredAt(e), tz, startHour);
        // The same window as the log it withdraws, or a backfilled entry could not be taken back.
        if (!withinBackfill(h, bindings, logs, p, authoredDay)) break;

        const k = logKey(p.habitId, p.memberId, p.day);
        const list = logs.get(k);
        if (!list) break;
        const source = p.source || SOURCE.MANUAL;
        // One entry, when the withdrawal names it: "remove the 5 at 14:40" and keep the rest of the
        // day. A named id that is not a string is malformed and withdraws NOTHING; falling through
        // to the whole-day rule would turn a bad field into a wiped day.
        if (p.eventId != null && (typeof p.eventId !== "string" || !p.eventId)) break;
        const kept = p.eventId
          ? list.filter((x) => !(x.source === source && x.eventId === p.eventId))
          : list.filter((x) => x.source !== source);
        if (kept.length) logs.set(k, kept);
        else logs.delete(k);
        break;
      }

      case T.BINDING:
        if (p.memberId && p.habitId && p.source) bindings.set(p.memberId + "|" + p.habitId, p.source);
        break;

      case T.PROGRAM:
        if (!p.memberId) break;
        if (p.programId) programs.set(p.memberId, String(p.programId));
        else programs.delete(p.memberId);
        break;

      case T.WORKOUT: {
        if (!p.memberId || !p.sessionId || !p.day) break;
        // Same backfill rule as a log. A workout written for last week is the same rewrite of
        // history that a log for last week would be, and the habit it feeds is guarded that way.
        const authoredDay = dayKey(authoredAt(e), HABIT_DEFAULTS.tz, HABIT_DEFAULTS.dayStartHour);
        if (daysBetween(p.day, authoredDay) > MAX_BACKFILL_DAYS) break;

        const list = workouts.get(p.memberId) || [];
        const entry = {
          programId: p.programId || null,
          sessionId: String(p.sessionId),
          day: p.day,
          exercises: Array.isArray(p.exercises)
            ? p.exercises.map((x) => ({
                id: String(x.id),
                sets: Array.isArray(x.sets) ? x.sets.map((n) => Number(n)) : [],
                // When each set was banked, in epoch ms, one per set — or an empty list from a
                // build that did not keep the clock. What lets a watch's heart rate and calories
                // be laid over the workout afterwards: each set owns the time since the one
                // before it. See workout.js spansOf.
                at: Array.isArray(x.at) ? x.at.map((t) => (Number.isFinite(Number(t)) ? Number(t) : null)) : [],
                // When each set's WORK began — the rest before it excluded. From a build that
                // guided the session; absent, a set owns the time since the one before it.
                from: Array.isArray(x.from) ? x.from.map((t) => (Number.isFinite(Number(t)) ? Number(t) : null)) : [],
              }))
            : [],
          // When each rope round's work ended; with `work` that is each round's window.
          roundsAt: Array.isArray(p.roundsAt) ? p.roundsAt.map((t) => (Number.isFinite(Number(t)) ? Number(t) : null)) : [],
          rounds: Number.isFinite(p.rounds) ? p.rounds : null,
          work: Number.isFinite(p.work) ? p.work : null,
          rest: Number.isFinite(p.rest) ? p.rest : null,
          // A class followed along with: how long, and how it felt. See PILATES_WEEKLY.
          minutes: Number.isFinite(p.minutes) ? p.minutes : null,
          effort: typeof p.effort === "string" && p.effort ? p.effort : null,
          // The session's window, epoch ms. Null from a build that did not keep it; the
          // history then says the day and not the hour.
          startedAt: Number.isFinite(Number(p.startedAt)) ? Number(p.startedAt) : null,
          endedAt: Number.isFinite(Number(p.endedAt)) ? Number(p.endedAt) : null,
          ts: authoredAt(e),
        };
        // Latest wins for the same session on the same day — a second Finish is a correction.
        // Vitals that arrived first — the phone read the watch before the sync brought the
        // workout across — are picked up here; a second Finish keeps them.
        const i = list.findIndex((w) => w.day === entry.day && w.sessionId === entry.sessionId);
        entry.vitals = vitals.get(p.memberId + "|" + entry.sessionId + "|" + entry.day)
          || (i >= 0 ? list[i].vitals : null) || null;
        if (i >= 0) list[i] = entry; else list.push(entry);
        workouts.set(p.memberId, list);
        break;
      }

      case T.VITALS: {
        if (!p.memberId || !p.sessionId || !p.day) break;
        // What the watch said, numbers only, each optional. Latest wins per session-day: the
        // phone re-reads for two days as Health Connect fills in, and every read replaces the
        // one before — so a record that arrives out of order cannot roll a fuller one back,
        // because sortEvents already put them in written order.
        const num = (x) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Number(x) : null);
        const v = {
          kcal: num(p.kcal),
          hrAvg: num(p.hrAvg),
          hrMax: num(p.hrMax),
          hrMin: num(p.hrMin),
          samples: num(p.samples) || 0,
          // The heart between sets, and how far it fell in the minute after one. Only a guided
          // session has the rest windows to say either.
          hrRest: num(p.hrRest),
          recovery: num(p.recovery),
          exercises: Array.isArray(p.exercises)
            ? p.exercises.filter((x) => x && x.id).map((x) => ({
                id: String(x.id), kcal: num(x.kcal), hrAvg: num(x.hrAvg), hrMax: num(x.hrMax),
              }))
            : [],
          source: typeof p.source === "string" ? p.source : null,
          at: authoredAt(e),
        };
        vitals.set(p.memberId + "|" + p.sessionId + "|" + p.day, v);
        const list = workouts.get(p.memberId) || [];
        const w = list.find((x) => x.day === p.day && x.sessionId === String(p.sessionId));
        if (w) w.vitals = v;
        break;
      }

      case T.GOAL: {
        if (!p.memberId || !p.habitId) break;
        engaged.add(p.habitId + "|" + p.memberId);
        const key = p.memberId + "|" + p.habitId;
        const list = goals.get(key) || [];
        const h = habits.get(p.habitId);
        const tz = (h && h.tz) || HABIT_DEFAULTS.tz;
        const startHour = h ? h.dayStartHour : HABIT_DEFAULTS.dayStartHour;
        const authored = dayKey(authoredAt(e), tz, startHour);
        const previous = list.length ? list[list.length - 1] : {};
        list.push({
          // WHEN it starts counting, which used to be "always, including every day already
          // behind you". A goal is one number that the whole of a member's history was scored
          // against, latest value wins, so a bad week could be turned into a good one by lowering
          // the number on Sunday night — and `active: false` was better still, because it made
          // every past day EXEMPT and deleted the week outright. Off, then on again, and it was
          // gone. Nothing in the log said it had happened.
          //
          // Setting a goal for the first time is not changing one: it counts from that day, or a
          // joiner's first day would be judged against a number they never chose. Every change
          // after that counts from the next day, so today is always scored against what was
          // already true when it started.
          from: list.length ? addDays(authored, 1) : authored,
          // An edit sends only what changed, so a target left out keeps the old one rather than
          // silently reverting this person to the group's default.
          target: p.target != null ? Number(p.target) : previous.target,
          active: p.active != null ? Boolean(p.active) : (previous.active !== false),
          // Same carry-forward rule as the target, for the same reason: the two screens that
          // write a goal each send only their own half. Setting a target on the goals sheet must
          // not silently switch somebody's reminder off.
          //
          // null is a real answer here and means "no reminder" — hence the undefined check rather
          // than a truthiness one, which would make switching a reminder off impossible.
          //
          // Three states, not two, and the third is why this is not `?? null`. `undefined` means
          // nobody has ever answered — fall back to whatever the habit carries from before
          // reminders were personal. `null` means somebody answered "no reminder", which must beat
          // that fallback or switching one off would silently re-inherit the group's old time.
          remindAt: p.remindAt !== undefined
            ? (p.remindAt === null ? null
              : Math.min(1439, Math.max(0, Math.round(Number(p.remindAt)) || 0)))
            : previous.remindAt,
          remindDays: p.remindDays !== undefined
            ? (Array.isArray(p.remindDays)
              ? p.remindDays.map(Number).filter((d) => d >= 1 && d <= 7).sort()
              : [])
            : previous.remindDays,
          // How much of THIS person's number the group sees. Was on the habit, which made it one
          // answer for everybody: the group agreed to track sleep, and one person deciding they
          // would rather show a tick than a number decided it for all three. Same three states as
          // the reminder — undefined is nobody having answered, and the habit's own setting is the
          // fallback for every row written before this.
          visibility: p.visibility !== undefined
            ? (VISIBLE.has(p.visibility) ? p.visibility : previous.visibility)
            : previous.visibility,
          setOn: authored,
        });
        goals.set(key, list);
        break;
      }

      case T.EXEMPT: {
        if (!p.memberId || !p.from || !p.to) break;
        const eh = habits.get(p.habitId);
        const etz = (eh && eh.tz) || HABIT_DEFAULTS.tz;
        const eStart = eh ? eh.dayStartHour : HABIT_DEFAULTS.dayStartHour;
        const authored = dayKey(authoredAt(e), etz, eStart);

        // Ending one that already exists, by id. The only thing a supersede may do is bring `to`
        // FORWARD — cutting a trip short on the way home, or cancelling one that has not started.
        // Never `from`, never later: those are the two moves that would turn "end my travel" into
        // "excuse the fortnight I just had", which is the whole thing the rule below prevents.
        const prior = p.exemptId
          ? exemptions.find((x) => x.exemptId === p.exemptId && x.memberId === p.memberId)
          : null;
        if (prior) {
          if (daysBetween(p.to, prior.to) > 0) prior.to = p.to;
          break;
        }

        // "I was away last week" is not something that can be decided after the week. Without this
        // an exemption was the cleanest cheat in the app: any run of bad days could simply be
        // excused, after the fact, by the person who had them.
        //
        // Zero days of slack, not the two that logs get, and the asymmetry is deliberate. A late
        // log ADDS a number somebody still has to have earned; a late exemption DELETES the days
        // they did not. One is remembering, the other is choosing which week to be judged on.
        if (daysBetween(p.from, authored) > 0) break;

        exemptions.push({
          exemptId: p.exemptId || null,
          memberId: p.memberId,
          habitId: p.habitId || null,
          from: p.from, to: p.to,
          reason: p.reason || "travel",
        });
        break;
      }

      default:
        break; // unreachable today; here so a new type is inert rather than fatal
    }
  }

  // A monthly habit's month is the season's month. Stamped here, on every replay, from the
  // schedule in force — never written to the log — so every device draws the same boundary and
  // moves it together the day the schedule changes. Nothing scheduled means the calendar month.
  const monthStart = monthStartOf(meta);
  for (const h of habits.values()) {
    if (h.period === PERIOD.MONTH) h.monthStart = monthStart;
  }

  return { meta, habits, retired, members, logs, exemptions, bindings, goals, programs, workouts, aliases, excluded, engaged, social };
}

/**
 * The day of the month the group's month begins on: the season schedule's cycle day, or the 1st
 * when seasons are started by hand or not at all. Read off the LAST scheduled rule, the same one
 * season.js treats as the schedule in force.
 */
export function monthStartOf(meta) {
  const rules = meta && Array.isArray(meta.seasonRules) ? meta.seasonRules : [];
  for (let i = rules.length - 1; i >= 0; i -= 1) {
    const r = rules[i];
    if (r && Number.isInteger(r.every) && r.every >= 1 && r.every <= 28) return r.every;
  }
  return 1;
}

// ============================================================================
// Reading a single day
// ============================================================================

/**
 * The day's value, or null when nothing reported.
 *
 * Within one source, `aggregate: "last"` takes the newest reading (Health Connect re-reports a
 * running daily TOTAL, so summing would multiply it), while `"sum"` adds discrete events (urges,
 * workouts) after de-duplicating on externalId. Across sources we take the MAX: two pipelines
 * describing the same day must not double it, and the fuller record is the honest one.
 */
/**
 * What one source's entries for one day add up to.
 *
 * Extracted because a second reader needed it and copying it would have made the same mistake this
 * codebase keeps making: `sum` de-duplicates on externalId and `last` takes the newest, and a
 * second copy of that would have drifted the first time either changed.
 */
function aggregateEntries(habit, list) {
  if (habit.aggregate !== "sum") {
    return list[list.length - 1].value; // entries are already in replay order
  }
  const seen = new Set();
  let v = 0;
  for (const e of list) {
    if (e.externalId) {
      if (seen.has(e.externalId)) continue;
      seen.add(e.externalId);
    }
    v += e.value;
  }
  return v;
}

/**
 * What this member TYPED IN for this day, or null if they typed nothing.
 *
 * Asked by the log sheet so it can offer to take it back, and so it can say which number it is
 * offering to take back — "Remove the 3 you entered" is a different proposition from "Remove
 * entry", because only one of them tells you what you are about to lose.
 *
 * Deliberately not "the day's value". On an automatic habit those differ exactly when this matters:
 * the day shows what you typed, and underneath it the watch has its own answer waiting.
 */
/**
 * When the day's reading actually ran, if whoever reported it said: { start, end, source }.
 *
 * The same precedence as valueOn — a typed entry wins outright, then the latest automatic one —
 * so the window shown beside a number is the window of the reading that produced it, and not a
 * watch's night under a number somebody corrected by hand.
 */
export function windowOn(state, habit, memberId, day) {
  const entries = state.logs.get(logKey(habit.habitId, memberId, day));
  if (!entries || !entries.length) return null;
  const timed = entries.filter((e) => e.start !== null && e.end !== null);
  if (!timed.length) return null;
  const latest = (list) => list.reduce((a, b) => (b.ts >= a.ts ? b : a));
  const manual = timed.filter((e) => e.source === SOURCE.MANUAL);
  if (manual.length) { const p = latest(manual); return { start: p.start, end: p.end, source: p.source }; }
  // Between sensors, the fuller record — each source's latest reading, the largest of those.
  const bySource = new Map();
  for (const e of timed) bySource.set(e.source, latest([...(bySource.has(e.source) ? [bySource.get(e.source)] : []), e]));
  const pick = [...bySource.values()].reduce((a, b) => (b.value > a.value ? b : a));
  return { start: pick.start, end: pick.end, source: pick.source };
}

/**
 * The last counter reading typed for this habit before `day`, or null.
 *
 * ---- Why a vape is a meter ----
 *
 * A vape's puff counter never resets: it reads 1,002 tonight and 1,104 tomorrow night, and the
 * day's puffs are the difference. Asking for "puffs today" asked people to do that subtraction
 * in their head every evening, against a number they had to remember from the night before. So
 * the sheet asks for the counter, keeps it on the entry, and works the day out from the last one.
 *
 * The VALUE on the log is still the day's puffs. Scoring, the taper, the board and the history all
 * read that and nothing else, so nothing downstream learned a new rule. Only the entry did.
 */
export function lastReading(state, habit, memberId, beforeDay) {
  let best = null;
  const prefix = habit.habitId + "|" + memberId + "|";
  for (const [key, entries] of state.logs) {
    if (!key.startsWith(prefix)) continue;
    const day = key.slice(prefix.length);
    if (day >= beforeDay) continue;
    for (const e of entries) {
      if (e.source !== SOURCE.MANUAL || !Number.isFinite(e.reading)) continue;
      if (!best || day > best.day || (day === best.day && e.ts > best.ts)) best = { day, reading: e.reading, ts: e.ts };
    }
  }
  return best;
}

/**
 * When this member last wrote a number on this habit by hand, on any day — the "updated" stamp a
 * hand-kept habit shows so a stale count is visibly stale. Null when nothing was ever typed.
 *
 * The time the entry was AUTHORED (what the log's ts is), not the day it was about: a Tuesday
 * reading entered on Wednesday morning was updated Wednesday morning. Sensor entries are skipped
 * on purpose — a watch syncing in the background says nothing about whether the person has logged.
 */
export function lastTypedAt(state, habit, memberId) {
  let best = null;
  const prefix = habit.habitId + "|" + memberId + "|";
  for (const [key, entries] of state.logs) {
    if (!key.startsWith(prefix)) continue;
    for (const e of entries) {
      if (e.source !== SOURCE.MANUAL || !Number.isFinite(e.ts) || e.ts <= 0) continue;
      if (best === null || e.ts > best) best = e.ts;
    }
  }
  return best;
}

/**
 * How far past a day's plausible ceiling a directly-typed puff count has to be before it reads as
 * the vape's lifetime counter entered by mistake. Fifteen times the goal, never below the floor for
 * a goal that is tiny or unset. A counter shows hundreds to thousands (a friend logged 3,174); even
 * a wretched day is dozens — so this leaves a bad Tuesday alone and catches the number off the
 * device.
 */
export const COUNTER_SUSPECT_MULT = 15;
export const COUNTER_SUSPECT_FLOOR = 500;

/**
 * Does a directly-typed puff count look like the vape's counter reading, entered by mistake?
 *
 * The meter habit offers two doors: read the counter (thousands, worked into a day by its delta) or
 * type the day's puffs (dozens). Type the counter into the SECOND and it lands as one catastrophic
 * day — and because puffs SUM, re-entering the real number cannot pull it back down, only the undo
 * can. This is the tripwire that stops that before it is saved. A soft check for a confirmation, not
 * a block: [target] is the day's ceiling (0 when unset), and only a number far past any believable
 * day trips it. Caller gates on the habit actually being the puff meter.
 */
export function looksLikeCounterReading(value, target) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return false;
  const t = Number(target) > 0 ? Number(target) : 0;
  return v >= Math.max(COUNTER_SUSPECT_FLOOR, t * COUNTER_SUSPECT_MULT);
}

/**
 * What a counter reading means for a day: the puffs, and over how many days they were smoked.
 *
 * Reading minus the last reading, over the days since it. One day is the ordinary case. More
 * than one — a night the sheet was not opened — spreads the difference evenly across the days
 * in between, because the counter cannot say which of them the puffs belong to and putting them
 * all on the last one would blow a ceiling for a day that may have been fine. Days the engine
 * will no longer accept a log for (MAX_BACKFILL_DAYS) keep their share on paper and lose it in
 * fact; they were already unreported days.
 *
 * The FIRST reading is a baseline and counts nothing: the counter has been running for weeks or
 * months and its number is not today's. From the next evening the difference is the day. On the
 * baseline's own day a second reading is measured against it — 367 in the morning, 400 at night,
 * 33 puffs today — and a second reading BELOW it is the baseline being corrected, which counts
 * nothing again. `sameDay` is that earlier reading from the same day, when there is one.
 *
 * A reading BELOW the last one is a new device. Its count is the puffs since it was started, and
 * the day is charged with that — which is the honest reading of a number that only goes up.
 */
export function meterEntry(reading, last, day, sameDay = null) {
  const r = Math.max(0, Math.round(Number(reading) || 0));
  if (!last || !Number.isFinite(last.reading)) {
    if (sameDay && Number.isFinite(sameDay.reading) && r >= sameDay.reading) {
      return { puffs: r - sameDay.reading, days: 1, reset: false, baseline: false, sinceBaseline: true, perDay: [{ day, value: r - sameDay.reading }] };
    }
    return { puffs: 0, days: 1, reset: false, baseline: true, perDay: [{ day, value: 0 }] };
  }
  const gap = Math.max(1, daysBetween(last.day, day));
  if (r < last.reading) return { puffs: r, days: 1, reset: true, perDay: [{ day, value: r }] };
  const total = r - last.reading;
  const perDay = [];
  let left = total;
  for (let i = gap - 1; i >= 0; i -= 1) {
    const d = addDays(day, -i);
    // The last day gets the remainder, so the shares add up to the difference exactly.
    const share = i === 0 ? left : Math.floor(total / gap);
    left -= share;
    perDay.push({ day: d, value: share });
  }
  return { puffs: total, days: gap, reset: false, perDay };
}

/**
 * What this member typed for one habit-day, entry by entry, oldest first. Each carries the event
 * that wrote it, which is what a single "Remove" withdraws; an entry from before ids were kept has
 * none and can only go with the whole day.
 */
export function typedEntries(state, habit, memberId, day) {
  const entries = state.logs.get(logKey(habit.habitId, memberId, day)) || [];
  return entries
    .filter((e) => e.source === SOURCE.MANUAL)
    .map((e) => ({ eventId: e.eventId || null, value: e.value, ts: e.ts, reading: e.reading, entryMethod: e.entryMethod }))
    .sort((a, b) => a.ts - b.ts);
}

export function manualOn(state, habit, memberId, day) {
  const entries = state.logs.get(logKey(habit.habitId, memberId, day));
  if (!entries || !entries.length) return null;
  const typed = entries.filter((e) => e.source === SOURCE.MANUAL);
  if (!typed.length) return null;
  return aggregateEntries(habit, typed);
}

/** How the day's winning value got here — "typed" | "sensor" | "meter" | null — same precedence
 *  as valueOn (a manual entry wins), so it describes the number the app actually shows. */
export function methodOn(state, habit, memberId, day) {
  const entries = state.logs.get(logKey(habit.habitId, memberId, day));
  if (!entries || !entries.length) return null;
  const manual = entries.filter((e) => e.source === SOURCE.MANUAL);
  const list = manual.length ? manual : entries;
  return list[list.length - 1].entryMethod || null;
}

export function valueOn(state, habit, memberId, day) {
  const entries = state.logs.get(logKey(habit.habitId, memberId, day));
  if (!entries || !entries.length) return null;

  const bySource = new Map();
  for (const e of entries) {
    if (!bySource.has(e.source)) bySource.set(e.source, []);
    bySource.get(e.source).push(e);
  }

  const perSource = new Map();
  for (const [source, list] of bySource) perSource.set(source, aggregateEntries(habit, list));

  // A number somebody typed in WINS outright, rather than joining the max.
  //
  // Max is the right rule between two sensors describing the same day — neither is lying and the
  // fuller record is the honest one. It is the wrong rule against a person: correcting a watch
  // that over-counted would be silently discarded for being smaller, which makes the correction
  // button look broken. If you have explicitly written a number for a day, you are overruling the
  // machine, and that is the whole point of being able to.
  if (perSource.has("manual")) return perSource.get("manual");

  let best = null;
  for (const v of perSource.values()) best = best === null ? v : Math.max(best, v);
  return best;
}

/** The target on a given day, after any taper has stepped it. */
/** The group's target as it stood on a given day, before any taper. */
function baseTargetOn(habit, day) {
  const list = habit.targets;
  if (!list || !list.length) return habit.target;
  let found = list[0].target;
  for (const t of list) {
    if (t.from <= day) found = t.target;
    else break;
  }
  return found;
}

export function targetOn(habit, day) {
  return taperedTarget(habit, day, baseTargetOn(habit, day));
}

/** The unit in force on a given day, from the habit's dated history. Falls back to its metric. */
export function unitOn(habit, day) {
  const h = habit && habit.history;
  if (!h || !h.length) return (habit && (habit.unit || habit.metric)) || null;
  let unit = h[0].unit;
  for (const entry of h) { if (entry.from <= day) unit = entry.unit; else break; }
  return unit;
}

/** The name in force on a given day, from the habit's dated history. Falls back to its name. */
export function nameOn(habit, day) {
  const h = habit && habit.history;
  if (!h || !h.length) return (habit && (habit.name || habit.habitId)) || null;
  let name = h[0].name;
  for (const entry of h) { if (entry.from <= day) name = entry.name; else break; }
  return name;
}

/**
 * The goal this member had in force on a given day, or null before they set one.
 *
 * Entries are appended in replay order and their `from` days only ever move forward, so the last
 * one that has started is the one that counts.
 */
export function goalOn(state, habitId, memberId, day) {
  const list = state.goals.get(memberId + "|" + habitId);
  if (!list || !list.length) return null;
  let found = null;
  for (const g of list) {
    if (g.from <= day) found = g;
    else break;
  }
  return found;
}

/** The goal as most recently SET, whether or not it has started counting yet. */
export function latestGoal(state, habitId, memberId) {
  const list = state.goals.get(memberId + "|" + habitId);
  return list && list.length ? list[list.length - 1] : null;
}

/**
 * The day this member's taper starts counting from.
 *
 * Their own baseline, not the habit's birthday. The two are the same for whoever created the
 * habit and wildly different for anybody who joins later: a vape habit six months old would hand
 * a new member a target already tapered twenty-six steps down on the day they signed up, which is
 * not a quit programme, it is a wall. A taper is a personal schedule and it starts when the person
 * sets their number.
 *
 * The first goal is the baseline by construction — replay gives a member's FIRST goal `from` the
 * day it was authored, and only later edits start the day after. Falling back to the habit's
 * creation keeps every habit that predates personal goals scoring exactly as it did.
 */
function taperStartDay(state, habit, memberId) {
  const list = state && state.goals && state.goals.get(memberId + "|" + habit.habitId);
  if (list && list.length && list[0].from) return list[0].from;
  return habit.createdDay;
}

/**
 * The target after the taper has stepped it, for a schedule that began on [startDay].
 *
 * Two shapes, because they answer different commitments:
 *
 *   amount   subtract a fixed number every period. Right for a habit with a small ceiling, where
 *            a percentage would round to nothing.
 *   percent  subtract a share of the ORIGINAL baseline every period — linear, not compounding.
 *            Eighty puffs at ten per cent is eight a week and reaches zero in ten, which is a quit
 *            programme with a date on it. Compounding would take the same eighty to twenty-eight
 *            after ten weeks and never reach zero at all, which is a reduction plan pretending to
 *            be a quit plan.
 *
 * The reduction is rounded once, at the end, rather than per step: rounding each step and adding
 * them up drifts, and a target that lands on 71 one week and 63 the next for no visible reason is
 * a target nobody trusts.
 */
function taperedTarget(habit, day, base, startDay = habit.createdDay, stepsOverride = null) {
  if (!habit.taper) return base;
  const everyDays = Math.max(1, habit.taper.everyDays || 7);
  const elapsed = Math.max(0, daysBetween(startDay, day));
  const steps = stepsOverride === null ? Math.floor(elapsed / everyDays) : stepsOverride;
  return applyTaperSteps(habit, base, steps);
}

/** The arithmetic alone, once a number of steps has been decided. */
function applyTaperSteps(habit, base, steps) {
  const { amount = 1, percent = 0, floor = 0 } = habit.taper;
  const shift = percent > 0 ? Math.round(base * (percent / 100) * steps) : steps * amount;
  return habit.direction === AT_MOST ? Math.max(floor, base - shift) : base + shift;
}

/**
 * How many days in a taper week may be missed before the next one stops coming down.
 *
 * Three of seven. Below that the schedule marches on and a bad day costs you the day; at three it
 * stops asking more of somebody who is not managing what it already asked.
 */
export const TAPER_MISS_LIMIT = 3;

/** This member's untapered number on a given day: their own goal, else the group's. */
function baselineOn(state, habit, memberId, day) {
  const goal = goalOn(state, habit.habitId, memberId, day);
  return goal && Number.isFinite(goal.target) && goal.target > 0
    ? goal.target
    : baseTargetOn(habit, day);
}

/**
 * Was this day a miss, judged against a target we have ALREADY worked out?
 *
 * A deliberate near-duplicate of the tail of [rawPeriodStatus], and the duplication is the point:
 * that function ends by calling targetFor, and the taper schedule is what targetFor is trying to
 * compute. Going through it would recurse forever. Everything before the comparison — opting out,
 * exemptions, weekday scheduling, and what silence means — is asked here in the same order and
 * answered the same way, because a taper that disagreed with the board about what a miss is would
 * be the worst of both.
 *
 * Grace tokens are deliberately NOT consulted. They are earned by clean running and spent to
 * protect a STREAK, which is a different currency from a quit programme: if somebody genuinely
 * went over on three days, their body had three days over the limit whether or not a token kept a
 * number on a card intact. Consulting them would also mean calling walk(), which calls
 * rawPeriodStatus, which is the recursion again.
 */
function dayIsMissAgainst(state, habit, memberId, day, target) {
  if (!isTracking(state, habit, memberId, day)) return false;   // opted out is not failure
  if (!engagedWith(state, habit, memberId)) return false;       // never in this habit — not their miss
  if (exemptReason(state, habit, memberId, day)) return false;  // travel, or a planned rest
  if (!habit.days.includes(isoDayOfWeek(day))) return false;    // not a day it runs on

  const value = valueOn(state, habit, memberId, day);
  if (value === null) {
    // A quiet sensor is a broken pipeline; a manual habit nobody logged is a real miss. The vape
    // is manual, so this is the branch that matters: the puff count exists whether or not it was
    // entered, and entering it is part of what was agreed to.
    return !AUTOMATIC_SOURCES.has(sourceFor(state, habit, memberId));
  }
  return habit.direction === AT_MOST ? value > target : value < target;
}

/**
 * The taper schedule for one member, worked out week by week.
 *
 * ---- Why this cannot be a formula ----
 *
 * A plain taper is a function of elapsed time and nothing else. Holding it when somebody misses
 * three days makes it depend on their own history, so week five's target can only be known once
 * weeks one to four have been judged — and each of those was judged against a target the same
 * process produced. It is a recurrence, and it has to be walked forwards.
 *
 * It terminates because week N depends only on the weeks BEFORE it, and every one of those is
 * complete relative to the day being asked about. No partial week ever votes on a hold, so the
 * answer for a given day does not change as that day goes on.
 *
 * ---- The cache ----
 *
 * Walking is O(weeks x 7), and targetFor is called for every habit, every day, every member, across
 * a whole season — so the same walk would otherwise be repeated tens of thousands of times. Keyed
 * on the STATE object, which replay produces afresh whenever an event arrives: a backfilled log
 * yields a new state and therefore a new cache, so a stale plan cannot outlive new information.
 */
const TAPER_PLANS = new WeakMap();

function taperPlan(state, habit, memberId, throughWeek) {
  let byMember = TAPER_PLANS.get(state);
  if (!byMember) { byMember = new Map(); TAPER_PLANS.set(state, byMember); }

  const key = habit.habitId + "|" + memberId;
  let plan = byMember.get(key);
  // holdsBefore[n] is how many weeks had been held BEFORE week n began.
  //
  // Per week, not a single running total, and that distinction is the whole correctness of this
  // cache. A total is only right for the furthest week ever asked about: once the walk had reached
  // week fifty, asking again about week three would be handed fifty weeks of holds, the step count
  // would go NEGATIVE, and a ceiling meant to fall to zero would climb instead. It also made the
  // engine answer-order dependent — the same season scored twice on the same log came out
  // differently the second time, because the first pass had warmed the cache.
  //
  // Days are not asked for in order. scoreOver walks a range forwards, categoryOver walks it again,
  // and the season re-walks every week from the start; earlier weeks are revisited constantly.
  if (!plan) { plan = { holdsBefore: [0], held: new Set(), done: -1 }; byMember.set(key, plan); }
  if (plan.done >= throughWeek) return plan;

  const everyDays = Math.max(1, habit.taper.everyDays || 7);
  const startDay = taperStartDay(state, habit, memberId);

  for (let n = plan.done + 1; n <= throughWeek; n += 1) {
    const holds = plan.holdsBefore[n];
    const weekStart = addDays(startDay, n * everyDays);
    // The target in force DURING week n: its own baseline, stepped by however many steps had
    // actually landed by then — which is n, less every week held before it.
    const target = taperedTarget(
      habit, weekStart, baselineOn(state, habit, memberId, weekStart), startDay, n - holds,
    );

    let misses = 0;
    for (let d = 0; d < everyDays; d += 1) {
      if (dayIsMissAgainst(state, habit, memberId, addDays(weekStart, d), target)) misses += 1;
    }
    const triggered = misses >= TAPER_MISS_LIMIT;
    if (triggered) plan.held.add(n + 1); // the week that pays for it
    plan.holdsBefore[n + 1] = holds + (triggered ? 1 : 0);
    plan.done = n;
  }
  return plan;
}

/** How many of this member's taper weeks had been held before [week] began. */
function holdsBeforeWeek(state, habit, memberId, week) {
  if (week <= 0) return 0;
  return taperPlan(state, habit, memberId, week - 1).holdsBefore[week] || 0;
}

/**
 * The first day of the taper week [day] falls in, or null for a habit that does not taper.
 *
 * Exported for the weekly nudge, which has to fire on the day the allowance actually changes —
 * and that day is personal, since the schedule runs from each member's own baseline rather than
 * from a shared Monday.
 */
export function taperWeekStart(state, habit, memberId, day) {
  if (!habit.taper || habit.period !== PERIOD.DAY) return null;
  const everyDays = Math.max(1, habit.taper.everyDays || 7);
  const start = taperStartDay(state, habit, memberId);
  if (day < start) return null;
  return addDays(start, taperWeekOf(state, habit, memberId, day) * everyDays);
}

/** Which taper week a day falls in, counting from this member's baseline. */
function taperWeekOf(state, habit, memberId, day) {
  const everyDays = Math.max(1, habit.taper.everyDays || 7);
  const elapsed = Math.max(0, daysBetween(taperStartDay(state, habit, memberId), day));
  return Math.floor(elapsed / everyDays);
}

/**
 * Is this member's taper holding on this day — and therefore is their bonus forfeit?
 *
 * Exported because the forfeit is CROSS-HABIT. Missing three days of the vape costs the bonus on
 * steps and savings too, and that is what stops a hold from being a reward: without it the cheapest
 * way to keep a comfortable ceiling for ever is to miss three days a week, every week.
 */
export function isTaperHeld(state, habit, memberId, day) {
  if (!habit.taper || habit.period !== PERIOD.DAY) return false;
  const week = taperWeekOf(state, habit, memberId, day);
  if (week <= 0) return false;
  return taperPlan(state, habit, memberId, week - 1).held.has(week);
}

/** Is ANY of this member's tapering habits holding today? Then no bonus is earned at all. */
export function bonusForfeited(state, memberId, day) {
  for (const habit of state.habits.values()) {
    if (isTaperHeld(state, habit, memberId, day)) return true;
  }
  return false;
}

/**
 * This member's own target, falling back to the group's.
 *
 * The group agrees on WHAT it tracks; each person sets their own number. Ten thousand steps is a
 * stretch for one of them and a slow morning for another, and scoring both against one figure
 * measures fitness rather than effort — which is not what anybody joined a habit tracker for.
 * A taper still applies, to whichever number is theirs.
 */
export function targetFor(state, habit, memberId, day, goalDay = day) {
  // Two days, because they answer different questions. `day` is where the taper has got to;
  // `goalDay` is which goal was in force. For a daily habit they are the same. For a weekly one
  // the taper looks at the end of the week and the goal at its start, so a target lowered on
  // Wednesday cannot quietly re-score the Monday and Tuesday of the same week.
  const goal = goalOn(state, habit.habitId, memberId, goalDay);
  const fallback = baseTargetOn(habit, goalDay);
  const base = goal && Number.isFinite(goal.target) && goal.target > 0 ? goal.target : fallback;
  if (!habit.taper) return base;

  const startDay = taperStartDay(state, habit, memberId);
  // Only daily habits can hold: "three days of seven" says nothing about a monthly commitment.
  if (habit.period !== PERIOD.DAY) return taperedTarget(habit, day, base, startDay);

  // Weeks held by earlier misses are weeks whose step never landed.
  const week = taperWeekOf(state, habit, memberId, day);
  return taperedTarget(habit, day, base, startDay, week - holdsBeforeWeek(state, habit, memberId, week));
}

/**
 * Is this member doing this habit at all?
 *
 * Opting out is not the same as failing, and has to be sayable: a group can track five things
 * without everyone signing up for all five. An untracked habit is EXEMPT for that person and
 * leaves their board score untouched, rather than dragging it to zero.
 */
/** The id a member id now reads as, following any merges. The identity every reader should key on. */
export function canonicalMember(state, memberId) {
  return (state && state.aliases && state.aliases.get(memberId)) || memberId;
}

/** The duplicate ids that have been folded into this canonical member (empty if none). */
export function aliasesOf(state, memberId) {
  if (!state || !state.aliases) return [];
  return [...state.aliases.entries()].filter(([, into]) => into === memberId).map(([from]) => from);
}

/**
 * Has this member actually engaged with this habit — logged it at least once, or set a goal?
 *
 * The line between "in this habit" and "carried along by the group default". A shared habit is
 * tracked by everyone unless they opt out (isTracking), which is right for SCORING a participant.
 * But a manual habit's "no entry today is a miss" rule must only bite someone who is actually in
 * it: a person who has never logged the vape and never set a goal for it is not failing a ceiling
 * they never counted. Used by rawPeriodStatus and the taper so a non-participant is never dinged.
 */
export function engagedWith(state, habit, memberId) {
  if (!state || !state.engaged || !habit) return true; // pre-engagement states: assume in, as before
  return state.engaged.has(habit.habitId + "|" + canonicalMember(state, memberId));
}

/** Is this member or habit marked out of analysis? (The board and history ignore this flag.) */
export function isExcluded(state, { memberId = null, habitId = null } = {}) {
  const ex = state && state.excluded;
  if (!ex) return false;
  if (memberId && ex.members.has(canonicalMember(state, memberId))) return true;
  if (habitId && ex.habits.has(habitId)) return true;
  return false;
}

export function isTracking(state, habit, memberId, day = null) {
  // With no day, the question is "am I signed up for this", and the answer is whatever they last
  // said — the screens that ask are showing intent. Scoring passes a day, because there the
  // question is what was true THEN, and opting out on Sunday must not excuse the Tuesday.
  const goal = day == null
    ? latestGoal(state, habit.habitId, memberId)
    : goalOn(state, habit.habitId, memberId, day);
  return !goal || goal.active !== false;
}

/**
 * Which source feeds this habit for this member — their own binding, else the habit's default.
 *
 * The whole NO_DATA rule hangs off this answer, so it is deliberately a lookup rather than a
 * habit field: the group shares one "Steps" habit, but only some of them have a watch reporting
 * into it.
 */
export function sourceFor(state, habit, memberId) {
  const bound = state.bindings.get(memberId + "|" + habit.habitId) || habit.source;

  // A binding that names a sensor which cannot read this metric is not a promise about where the
  // number comes from — it is a leftover, and the engine must not act on it. Earlier builds bound
  // every habit on a phone to one source, so a vape-puff habit on a Galaxy with Health Connect
  // ended up bound to a watch that has never heard of vaping. Those bindings are in the shared log
  // for good; what stops mattering is whether they are believed.
  //
  // It matters because of what a binding decides: an automatic source going quiet is NO_DATA and
  // costs nothing, so a habit wrongly marked automatic can never be missed. Somebody who never
  // logs a puff would show a clean record forever.
  if (bound === SOURCE.HEALTH_CONNECT && !HEALTH_METRICS.has(habit.metric)) return SOURCE.MANUAL;
  if (bound === SOURCE.PAUSE
      && !PAUSE_METRICS.has(habit.metric)
      && !isInterventionHabit(habit)) return SOURCE.MANUAL;
  return bound;
}

/**
 * The stretch of days this member has booked off that today falls in, or is still coming.
 *
 * Only whole-group ones — a per-habit exemption is a different thing and has no UI. Returns the
 * one that is running now if there is one, otherwise the next one booked, so a screen can say
 * "you are away" or "you are away from Friday" without asking two questions.
 *
 * Ended periods disappear on their own: ending sets `to` before the day being asked about, so
 * nothing here has to know that ending is a thing that can happen.
 */
export function travelPeriod(state, memberId, today) {
  let current = null;
  let next = null;
  for (const x of state.exemptions) {
    if (x.memberId !== memberId || x.habitId) continue;
    if (daysBetween(x.from, x.to) < 0) continue;          // ended, or cancelled before it began
    if (daysBetween(x.from, today) >= 0 && daysBetween(today, x.to) >= 0) {
      if (!current || daysBetween(current.to, x.to) > 0) current = x;
    } else if (daysBetween(today, x.from) > 0) {
      if (!next || daysBetween(x.from, next.from) > 0) next = x;
    }
  }
  return current || next;
}

function exemptReason(state, habit, memberId, day) {
  for (const x of state.exemptions) {
    if (x.memberId !== memberId) continue;
    if (x.habitId && x.habitId !== habit.habitId) continue;
    if (daysBetween(x.from, day) >= 0 && daysBetween(day, x.to) >= 0) return x.reason;
  }
  return null;
}

/**
 * The value for a whole period, or null when nothing was reported in it.
 *
 * A daily habit is simply its day. Longer ones combine their days the way a day combines its
 * sources: `sum` adds them up (three gym sessions across a week), `last` takes the most recent
 * reading (a savings balance, which is a running total already — adding the weekly reports of it
 * together would claim you saved four times what you did).
 */
export function valueForPeriod(state, habit, memberId, key) {
  if (habit.period === PERIOD.DAY) return valueOn(state, habit, memberId, key);
  let total = null;
  for (const day of daysInPeriod(key, habit.period, habit.monthStart)) {
    const value = valueOn(state, habit, memberId, day);
    if (value === null) continue;
    total = habit.aggregate === AGGREGATE.SUM ? (total || 0) + value : value;
  }
  return total;
}

/**
 * A period's status BEFORE grace tokens are considered. Tokens need the running walk (you can only
 * spend what you had banked by then), so they are applied in walk() rather than here.
 *
 * Order matters: an explicit exemption beats a rest day, a rest day beats any measurement, and a
 * missing measurement means different things depending on who was supposed to take it.
 */
export function rawPeriodStatus(state, habit, memberId, key) {
  // Asked as of the period's START. A week you began committed to is a week you are judged on,
  // whatever you decided about it on the Saturday.
  const opensOn = periodStart(key, habit.period, habit.monthStart);
  // Not signed up for this one. Different from failing it, and normally costs nothing — but the
  // "normally" is load-bearing, and handled below rather than here so a rest day still wins over it.
  const optedOut = !isTracking(state, habit, memberId, opensOn);

  const days = daysInPeriod(key, habit.period, habit.monthStart);
  // A period is exempt only when EVERY day in it is. Three days away does not excuse a whole week
  // of a weekly goal — you had four other days to do it in. This beats an opt-out, too: a booked
  // rest day is exempt whether or not you are signed up, so it is asked first.
  if (days.every((d) => exemptReason(state, habit, memberId, d))) return EXEMPT;
  // Weekday scheduling is a daily-habit idea. "Mon/Wed/Fri" says nothing about a monthly target.
  if (habit.period === PERIOD.DAY && !habit.days.includes(isoDayOfWeek(key))) return EXEMPT;

  if (optedOut) {
    // Opting out excuses the period — EXCEPT it must not RESCUE a ceiling you had already blown on
    // the very day you opted out. A member's first goal counts from the day it was authored (the
    // joiner concession, so a newcomer who declines a habit is free from day one), and that
    // concession was the loophole: go nine puffs over a cap of five at 6pm, decline the habit at
    // 8pm, and the day flipped from miss to exempt — the breach un-happened. So on the ONE period
    // the opt-out took effect in, an at-most breach that was already recorded still stands. Every
    // LATER period is plainly exempt (a genuine decline stays free, and stale sensor data on a day
    // you are no longer signed up for never becomes a miss), and a clean or empty transition period
    // is exempt too — only a real, logged breach on the day you walked out is kept.
    const goal = goalOn(state, habit.habitId, memberId, opensOn);
    if (habit.direction === AT_MOST && goal && goal.from === opensOn) {
      const v = valueForPeriod(state, habit, memberId, key);
      if (v !== null) {
        const t = targetFor(state, habit, memberId, periodEnd(key, habit.period, habit.monthStart), opensOn);
        if (v > t) return MISS;
      }
    }
    return EXEMPT;
  }

  const value = valueForPeriod(state, habit, memberId, key);
  if (value === null) {
    // An AUTOMATIC source that said nothing means the pipeline was silent — which is not the same
    // as the user failing, and must not be scored as one.
    //
    // A MANUAL habit with no entry is a real miss, in both directions, and the ceilings are not the
    // exception they briefly looked like. The argument for excusing them was that no observation of
    // a quiet day separates "I had none" from "I forgot to say so" — which is true of a ceiling
    // nobody counts, and false of every ceiling this app actually has. The vape keeps the puff
    // count; the number exists whether or not it is entered. So silence is not an unknowable day,
    // it is an unreported one, and reporting is part of what was agreed to.
    //
    // The cost of the other reading was worse than it looked: a habit you can score full marks on
    // by never opening the app is not a habit. This is also why the daily reminder exists.
    //
    // And a WEEKLY or monthly habit is never excused by a silent sensor. The scorer has always
    // charged for its pace either way ("you can always log a workout yourself" — habitScore), but
    // this returned NO_DATA for it, so the history said "1 week with nothing from the sensor,
    // that does not count against you" about a week the board had already scored as a miss. One
    // answer: a paced period with nothing in it is a miss, whoever was supposed to report it.
    if (habit.period !== PERIOD.DAY) return MISS;
    return AUTOMATIC_SOURCES.has(sourceFor(state, habit, memberId)) ? NO_DATA : MISS;
  }
  const target = targetFor(state, habit, memberId, periodEnd(key, habit.period, habit.monthStart), opensOn);
  const met = habit.direction === AT_MOST ? value <= target : value >= target;
  return met ? HIT : MISS;
}

/**
 * How far through a period someone is, from 0 to 1.
 *
 * The board needs this for the period still running. A month-long savings goal would otherwise
 * contribute nothing to this week's standings until the month closed — which is both useless and
 * discouraging, since the whole point of showing up on the board is seeing the effort land.
 */
export function progressFor(state, habit, memberId, key) {
  const target = targetFor(state, habit, memberId, periodEnd(key, habit.period, habit.monthStart));
  const value = valueForPeriod(state, habit, memberId, key);
  if (target <= 0) return 1;
  if (habit.direction === AT_MOST) {
    // Nothing logged against a ceiling means nothing spent, which is a perfect score so far.
    if (value === null) return 1;
    return value <= target ? 1 : Math.max(0, 1 - (value - target) / target);
  }
  if (value === null) return 0;
  return Math.min(1, value / target);
}

/** Daily convenience wrapper, and what most of the UI actually asks for. */
export function rawDayStatus(state, habit, memberId, day) {
  return rawPeriodStatus(state, habit, memberId, periodKey(day, habit.period, habit.monthStart));
}

// ============================================================================
// The walk — streaks, grace tokens, per-day final status
// ============================================================================

/**
 * Walk a member's days in calendar order, banking and spending grace tokens as it goes.
 *
 * Tokens are earned by clean running (default: one per 7 consecutive HIT days) and capped
 * (default: 2). Uncapped, you would bank 52 a year and the streak would stop meaning anything.
 * A banked token is spent AUTOMATICALLY on a miss — this app's premise is friction elimination,
 * so nobody should have to remember to save their own streak.
 *
 * `through` defaults to YESTERDAY. Today is deliberately not judged as a miss while it is still
 * running, which is the difference between a streak that survives the morning and one that resets
 * at 00:01. Today is folded back in below only when it is ALREADY won — a hit cannot later become
 * a miss, so counting it early is safe, and it lets the number tick up the moment you earn it.
 */
export function walk(state, habitId, memberId, today, through = null) {
  const habit = state.habits.get(habitId);
  if (!habit) return null;

  const endDay = through || today;
  let startDay = habit.createdDay;
  if (daysBetween(startDay, endDay) > MAX_WALK_DAYS) startDay = addDays(endDay, -MAX_WALK_DAYS);

  const currentKey = periodKey(today, habit.period, habit.monthStart);
  const statuses = new Map();
  const spent = [];
  let tokens = 0, cleanRun = 0, length = 0;
  // The first period of the run standing now. It is what tells one run from another: a streak that
  // stands still through days with nothing recorded is the same run, and one that broke and was
  // built up to the same number again is not. Notices are keyed on it.
  let runStart = null;
  let todayStatus = null;
  const { earnEvery, cap } = habit.grace;

  for (const key of periodsBetween(startDay, endDay, habit.period, habit.monthStart)) {
    const raw = rawPeriodStatus(state, habit, memberId, key);

    // The period still running is never a miss — it has not finished yet. This is the difference
    // between a streak that survives the morning and one that resets at 00:01, and it matters far
    // more once periods can be a month long: a savings goal must not read as failed on the 2nd.
    if (key === currentKey) {
      todayStatus = raw;
      statuses.set(key, raw);
      if (raw === HIT || raw === EXEMPT) { if (length === 0) runStart = key; length += 1; } // counts the moment it is won
      continue;
    }

    let status = raw;
    if (status === MISS && tokens > 0) {
      tokens -= 1;
      spent.push(key);
      status = EXEMPT;
    }

    if (status === HIT) { if (length === 0) runStart = key; length += 1; cleanRun += 1; }
    else if (status === EXEMPT) { if (length === 0) runStart = key; length += 1; }  // preserved, but earns no progress
    else if (status === NO_DATA) { /* preserved, earns no progress */ }
    else { length = 0; cleanRun = 0; runStart = null; }                             // a miss with nothing banked

    if (earnEvery > 0 && cleanRun >= earnEvery) {
      cleanRun = 0;
      tokens = Math.min(tokens + 1, cap);
    }
    statuses.set(key, status);
  }

  return { habit, statuses, streak: length, runStart: length > 0 ? runStart : null, tokens, spent, todayStatus, currentKey };
}

/** Convenience: just the streak length for a member's habit. */
export function streak(state, habitId, memberId, today) {
  const w = walk(state, habitId, memberId, today);
  return w ? w.streak : 0;
}

// ============================================================================
// Two habits, side by side
// ============================================================================

/**
 * Days needed on BOTH sides before a comparison is worth showing.
 *
 * The number exists because the interesting version of this feature is also the dishonest one. Two
 * days against one will happily produce "you walk 40% more when you stay off your phone", and it
 * will be noise, and somebody will believe it. Four is not statistical significance either — this
 * is three friends over a month, not a study — but it is enough that the claim survives one unusual
 * Saturday, and the card says "on the days you did" rather than anything causal.
 */
export const MIN_COMPARE_DAYS = 4;

/**
 * How one habit's numbers actually looked on days another was met, versus days it was not.
 *
 * The whole reason screen time became a synced habit rather than a private Pause statistic: once
 * both sides are in the same log, the question "do I move more on the days I stay off my phone"
 * is a pure replay away, with nothing crossing the bridge to ask it. If this had to reach into
 * Kotlin for one half, it would be a second engine deciding what a good day was.
 *
 * What is deliberately excluded, and why each one matters:
 *
 *   - Non-daily habits. Pairing a weekly total with a single day is a category error; asked of a
 *     weekly habit this returns null rather than a number that looks fine.
 *   - NO_DATA and EXEMPT days on the gate. A day the pipeline was silent is not a day you failed,
 *     and counting it as one is exactly the mistake the four-state model exists to prevent.
 *   - Days the value habit reported nothing. Treating that silence as a zero would drag the
 *     average of whichever side the outage happened to land on, and outages are not random —
 *     a phone that is off all day reports neither steps nor screen time.
 *
 * Returns null when the comparison cannot honestly be made, so a caller cannot render half of one.
 */
export function compareDays(state, gateHabitId, valueHabitId, memberId, fromDay, toDay) {
  const gate = state.habits.get(gateHabitId);
  const subject = state.habits.get(valueHabitId);
  if (!gate || !subject || gate === subject) return null;
  if (gate.period !== "day" || subject.period !== "day") return null;

  const met = { days: 0, total: 0, average: null };
  const missed = { days: 0, total: 0, average: null };

  for (let day = fromDay; day <= toDay; day = addDays(day, 1)) {
    const status = rawDayStatus(state, gate, memberId, day);
    if (status !== HIT && status !== MISS) continue;
    const value = valueOn(state, subject, memberId, day);
    if (value === null) continue;
    const side = status === HIT ? met : missed;
    side.days += 1;
    side.total += value;
  }

  if (met.days < MIN_COMPARE_DAYS || missed.days < MIN_COMPARE_DAYS) return null;
  met.average = met.total / met.days;
  missed.average = missed.total / missed.days;

  // Signed against the SUBJECT's own direction rather than against the arithmetic, so a positive
  // delta always means "better on the days you held the line". For a reduce habit fewer is better,
  // and reporting a drop as a negative would invert the only sentence the card ever says.
  const raw = met.average - missed.average;
  return {
    met, missed,
    delta: subject.direction === AT_MOST ? -raw : raw,
    // Meaningless when nothing happened on the days it did not go well, and a division by zero
    // besides. Null is honest; Infinity renders.
    ratio: missed.average === 0 ? null : met.average / missed.average,
  };
}

/**
 * The one comparison the Today screen's "Worth noticing" card shows — chosen, not just computed.
 *
 * The gate is a screen-time habit, because that is the half of the story a person controls in the
 * moment ("the days I stayed off my phone" is an action; "the days I walked a lot" is an outcome).
 * Every other daily habit they track is compared against it, and the one with the MOST evidence
 * wins, so the card does not flip between habits every time a single day lands. Returns
 * { gate, subject, r, weight } or null — null when there is no screen gate or nothing clears
 * compareDays's floor, which is the card simply not appearing.
 *
 * Pulled out of the render layer so the choice can be tested: it used to be an inline loop in the
 * card, and "which insight surfaces" is exactly the kind of decision that drifts unseen.
 */
export function bestDailyInsight(state, memberId, fromDay, toDay) {
  const daily = [...state.habits.values()].filter(
    (h) => (h.period || "day") === "day" && isTracking(state, h, memberId),
  );
  const gate = daily.find((h) => PAUSE_METRICS.has(h.metric));
  if (!gate) return null;
  let best = null;
  for (const subject of daily) {
    if (subject.habitId === gate.habitId) continue;
    const r = compareDays(state, gate.habitId, subject.habitId, memberId, fromDay, toDay);
    if (!r) continue;
    // Most evidence wins, so the card holds steady instead of chasing the latest day.
    const weight = r.met.days + r.missed.days;
    if (!best || weight > best.weight) best = { gate, subject, r, weight };
  }
  return best;
}

/**
 * How much of ONE PERSON's number the group may see.
 *
 * Whose setting applies is the question worth being explicit about: it is the setting belonging to
 * the person the number is ABOUT, never the person looking. Reading the viewer's would mean two
 * people opening the same board saw different amounts of somebody else's data, which is not a
 * privacy control, it is a rendering bug with a lock icon on it.
 *
 * Falls back to the habit's own setting, which is where this lived until it became personal, and
 * has to: every habit in the log carries one and dropping to a default would silently re-publish
 * numbers somebody had hidden. undefined means nobody has answered; an explicit answer wins.
 */
export function visibilityFor(state, habit, memberId) {
  const goal = latestGoal(state, habit.habitId, memberId);
  if (goal && goal.visibility !== undefined) return goal.visibility;
  return habit.visibility;
}

/**
 * What the group may see of a member's number.
 *
 * [visibility] overrides the habit's own, and is how a caller passes the answer visibilityFor gave
 * it. Defaulted rather than required so the pure shape stays testable on a habit alone.
 */
export function publicValue(habit, value, visibility = habit.visibility, target = null) {
  if (visibility === VISIBILITY.PRIVATE) return null;
  if (visibility === VISIBILITY.PROGRESS) {
    if (value === null) return null;
    // THEIR target, when the caller knows it. habit.target is the group's seed — the number a new
    // joiner inherits — so measuring somebody's progress against it reports a person on a 6 000
    // step goal as 60% for a day they cleared. "How close you got" has to mean close to the thing
    // they were actually asked for.
    const t = target || habit.target || 1;
    const pct = habit.direction === AT_MOST
      ? Math.max(0, Math.min(100, Math.round((1 - value / t) * 100)))
      : Math.max(0, Math.min(100, Math.round((value / t) * 100)));
    return { pct };
  }
  return { value };
}
