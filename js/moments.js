// moments.js — what the group did, and what you can do about it: Moments on the Board, decided as data.
//
// Two kinds of moment, each with one thing to do:
//   • somebody did something (a log, a goal change), from the activity feed. Cheer it. The count is
//     everybody's cheers for that thing, and yours is marked so the button reads as pressed.
//   • somebody still has something open today (a habit they log by hand, not logged yet). Nudge
//     them. One nudge per pair per day; after that the button says Nudged.
// And on the other end, your Today: who nudged you, while what they nudged you about is still open.
//
// Social only. Nothing here touches a score. Pure and tested; ui/boardv2.js draws the list.

import { value, feedDayLabel } from "./ui/format.js";
import { AGGREGATE, SOURCE } from "./schema.js";
import { activityItems } from "./activity.js";
import { dayView } from "./dayview.js";

const nameOf = (state, id, me) => (id === me ? "You" : ((state.members.get(id) || {}).name || "Someone"));
const lower = (s) => String(s || "").toLowerCase();

function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

/** A goal change, in the fewest words that still say what happened. */
export function goalPhrase(habit, payload) {
  const name = lower(habit && habit.name) || "a habit";
  if (payload.active === false) return "stopped tracking " + name;
  if (payload.target == null) return "changed their " + name + " goal";
  return "set their " + name + " goal to " + value(habit.metric, Number(payload.target));
}

/** A log, as a verb: screen time is "spent" (the phone counted it), a tally "logged" or "resisted". */
export function logPhrase(habit, value_, source) {
  if (!habit) return "logged something";
  if (habit.aggregate === AGGREGATE.SUM) {
    return value_ === 0 ? "resisted an urge" : "logged " + lower(habit.name);
  }
  const name = lower(habit.name);
  if (value_ == null) return "updated " + (name || "a habit");
  return (source === SOURCE.PAUSE ? "spent " : "logged ") + value(habit.metric, value_) + " " + name;
}

/** The cheers for one thing: how many, from whom, and whether one of them is yours. */
export function cheersFor(state, to, day, about) {
  const list = (state.social || []).filter((s) => s.kind === "cheer" && s.to === to && s.day === day && s.about === about);
  return { count: list.length, from: list.map((s) => s.from) };
}

/** Whether [me] has already nudged [to] on [day]. */
export function nudged(state, me, to, day) {
  return (state.social || []).some((s) => s.kind === "nudge" && s.from === me && s.to === to && s.day === day);
}

/**
 * Everyone else's open habits today: the ones they log by hand that are still waiting. "Hasn't
 * logged" says no more than a tick or a cross would, so it respects every sharing setting.
 */
export function openMoments(state, me, today) {
  const out = [];
  for (const [memberId] of state.members) {
    if (memberId === me) continue;
    let waiting = [];
    try { waiting = dayView(state, memberId, today).waitingOn || []; } catch { waiting = []; }
    if (!waiting.length) continue;
    const names = waiting.map((w) => lower(w.name));
    out.push({
      kind: "open",
      key: "open|" + memberId,
      memberId,
      who: nameOf(state, memberId, me),
      text: "hasn’t logged today",
      sub: names.length === 1 ? names[0] + " is still open" : joinNames(names) + " are still open",
      habitIds: waiting.map((w) => w.habitId),
      nudged: nudged(state, me, memberId, today),
    });
  }
  return out;
}

/**
 * The activity feed as moments, each with its cheers. The thing cheered is the log's habit on its
 * day (a goal change is cheered as "goal:<habitId>"), so two cheers on Thabo's steps today are one
 * count, and a cheer on his sleep is another.
 */
export function activityMoments(ctx, limit = 8) {
  const { state, me } = ctx;
  return activityItems(ctx, limit).map((it) => {
    const habit = state.habits.get(it.habitId);
    const about = it.kind === "goal" ? "goal:" + it.habitId : it.habitId;
    const c = cheersFor(state, it.memberId, it.day, about);
    return {
      kind: "activity",
      key: "act|" + it.memberId + "|" + it.day + "|" + about,
      memberId: it.memberId,
      who: nameOf(state, it.memberId, me),
      text: it.kind === "goal" ? goalPhrase(habit, it.payload) : logPhrase(habit, it.value, it.source) + (it.met ? " ✓" : ""),
      sub: feedDayLabel(it.day, ctx.today),
      day: it.day,
      about,
      cheers: c.count,
      cheered: c.from.includes(me),
      canCheer: it.memberId !== me,
    };
  });
}

/** The Board's Moments: who still has something open first (time-sensitive), then what happened. */
export function boardMoments(ctx, { limit = 8 } = {}) {
  return [...openMoments(ctx.state, ctx.me, ctx.today), ...activityMoments(ctx, limit)].slice(0, limit + 4);
}

/**
 * Who nudged you today, for a line on your Today, and only while something they nudged you about
 * is still open: once you have logged it, the nudge has done its job and goes quiet.
 */
export function nudgesForMe(state, me, today, stillOpenIds) {
  const open = new Set(stillOpenIds || []);
  const from = (state.social || [])
    .filter((s) => s.kind === "nudge" && s.to === me && s.day === today)
    .filter((s) => !s.habitIds || !s.habitIds.length || s.habitIds.some((id) => open.has(id)))
    .map((s) => nameOf(state, s.from, me));
  if (!from.length) return null;
  const names = [...new Set(from)];
  return { title: joinNames(names) + " nudged you", sub: "Something you log yourself is still open today." };
}
