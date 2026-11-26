// dayview.js — Today, as the v2 screen draws it, decided as data.
//
// Built ON todayModel, never beside it: the cards, their prices and the active-day guard all come
// from today.js and score.js, so the v2 Today cannot disagree with the engine. What this adds is
// the v2 screen's own questions:
//
//   • How much of today is BANKED, and how much is only waiting on a log? The engine already earns
//     nothing for an unlogged hand-kept day (it is a miss until logged), but the current card draws
//     an unlogged vape as "clean", the perfect day, which is what people read. Here it is waiting:
//     banked is the engine's figure, and potential adds what logging it clean would earn.
//   • Where the over-delivery went. A habit past its goal lifts a short sibling in its category
//     before anything is banked as bonus, so a category's points are more than its habits earned
//     directly. Those lifted points are handed to the habits they lifted, so the dial's fill, the
//     sentences and the headline are one number.
//   • What does the day dial draw: one segment per habit, sized by what it is worth, grouped by
//     category so the colours sit together.
//   • What state does each row show, in the v2 list's few words.
//   • What is the one thing to do next.
//
// Pure. The renderer draws; this decides.

import { todayModel } from "./today.js";
import { sourceFor, EXEMPT } from "./habits.js";
import { SOURCE, PERIOD } from "./schema.js";
import { categoryFor, CATEGORY_ORDER } from "./score.js";

/**
 * A daily habit you log yourself, with nothing logged yet today and nothing excusing it: it is
 * waiting on you. A sensor's silence is not this (the sensor may still report), and a weekly or
 * monthly habit is judged across its period, not waited on today.
 */
export function awaitingLog(card, source) {
  return !!card && card.period === PERIOD.DAY && source === SOURCE.MANUAL
    && card.value == null && card.rawStatus !== EXEMPT;
}

/**
 * The few states a v2 row shows: `to-log`, `behind`, `on-track`, `done`, `over`, `rest`.
 *
 * Under the active-day guard, as on the current cards: a build-up still climbing is on track, never
 * a miss, and only something that already happened (a ceiling punched through, a tally over its
 * limit) may read as over while the day runs.
 */
export function rowStatus(card, awaiting) {
  if (!card) return "on-track";
  if (card.state === "exempt") return "rest";
  if (awaiting) return "to-log";
  if (card.layout === "week") {
    if (card.weekMet) return "done";
    return card.paceBy != null && (card.done || 0) < card.paceBy ? "behind" : "on-track";
  }
  if (card.layout === "month") return card.filledPct >= 100 ? "done" : "on-track";
  switch (card.state) {
    case "met":
    case "clean":
      return "done";
    case "over":
      return "over";
    case "logged":
      return card.tone === "bad" ? "over" : "on-track";
    default:
      return "on-track";
  }
}

/**
 * The one thing worth doing next: the biggest habit still waiting on a log, else a weekly habit
 * behind its pace, else nothing. Nothing is a real answer: a day with nothing to do says so.
 */
export function nextAction(rows) {
  const waiting = (rows || []).filter((r) => r.awaiting && r.worth > 0).sort((a, b) => b.worth - a.worth);
  if (waiting.length) {
    const r = waiting[0];
    return { kind: "log", habitId: r.habitId, name: r.name, gain: r.worth };
  }
  const behind = (rows || []).find((r) => r.status === "behind");
  if (behind) return { kind: "catch-up", habitId: behind.habitId, name: behind.name, need: behind.paceBy - (behind.done || 0) };
  return null;
}

/**
 * Share each category's lifted points among the habits in it that fell short, in proportion to how
 * far short each fell and never past its own worth. Returns habitId → points lifted.
 */
export function liftsFrom(attributes, rows) {
  const lift = new Map();
  for (const a of attributes || []) {
    if (!(a.buffer > 0)) continue;
    const short = rows.filter((r) => r.category === a.category && !r.awaiting && r.worth > r.earnedNow);
    const gap = short.reduce((s, r) => s + (r.worth - r.earnedNow), 0);
    if (!(gap > 0)) continue;
    for (const r of short) lift.set(r.habitId, Math.min(r.worth - r.earnedNow, (a.buffer * (r.worth - r.earnedNow)) / gap));
  }
  return lift;
}

/**
 * The whole v2 Today. `banked` is the engine's figure for today; `potential` is what it reaches if
 * everything waiting on a log is logged clean. They are equal on a day with nothing waiting.
 * `segments` feed geometry.dialSegments directly, and their fills add up to `banked`.
 */
export function dayView(state, me, today, now = Date.now()) {
  const model = todayModel(state, me, today, now);

  const base = model.cards.map((card) => {
    const habit = state.habits.get(card.habitId);
    const source = habit ? sourceFor(state, habit, me) : null;
    const awaiting = awaitingLog(card, source);
    const worth = card.xp ? card.xp.worth : 0;
    return {
      ...card,
      category: habit ? categoryFor(habit) : null,
      source,
      awaiting,
      status: rowStatus(card, awaiting),
      worth,
      earnedNow: awaiting ? 0 : (card.xp ? card.xp.earned : 0),
    };
  });

  const lifts = liftsFrom(model.attributes, base);
  const rows = base.map((r) => ({ ...r, lift: lifts.get(r.habitId) || 0 }));

  const waiting = rows.filter((r) => r.awaiting && r.worth > 0);
  const banked = model.hero.dayXp;
  const potential = banked + Math.round(waiting.reduce((s, r) => s + r.worth, 0));

  const rank = (c) => {
    const i = CATEGORY_ORDER.indexOf(c);
    return i < 0 ? CATEGORY_ORDER.length : i;
  };
  const segments = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.worth > 0)
    .sort((a, b) => rank(a.r.category) - rank(b.r.category) || a.i - b.i)
    .map(({ r }) => ({
      key: r.habitId,
      name: r.name,
      category: r.category,
      weight: r.worth,
      fraction: r.worth > 0 ? Math.min(1, (r.earnedNow + r.lift) / r.worth) : 0,
      pending: r.awaiting,
    }));

  return {
    hero: model.hero,
    banked,
    potential,
    waitingOn: waiting.map((r) => ({ habitId: r.habitId, name: r.name, worth: r.worth })),
    next: nextAction(rows),
    segments,
    rows,
  };
}
