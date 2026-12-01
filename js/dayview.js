// dayview.js — Today, as the v2 screen draws it, decided as data.
//
// Built ON todayModel, never beside it: the cards, their prices and the active-day guard all come
// from today.js and score.js, so the v2 Today cannot disagree with the engine. What this adds is
// the v2 screen's own questions:
//
//   • How much of today is BANKED, and how much is only waiting on a log? The engine already earns
//     nothing for an unlogged hand-kept day (it is a miss until logged), but the current card draws
//     an unlogged vape as "clean", the perfect day, which is what people read. Here it is waiting:
//     banked is the engine's figure, and potential is the engine's figure for the day with what is
//     waiting logged clean. Adding its worth on top is not the same: see below.
//   • Where the over-delivery went. A habit past its goal lifts a short sibling in its category
//     before anything is banked as bonus, so a category's points are more than its habits earned
//     directly. Those lifted points are shown on the habits they lifted, one still waiting on its
//     log included, apart from a habit's own and named. The dial's fill, the score sheet's lines
//     and the headline are the same whole numbers.
//   • What does the day dial draw: one segment per habit, sized by what it is worth, grouped by
//     category so the colours sit together.
//   • What state does each row show, in the v2 list's few words.
//   • What is the one thing to do next.
//
// Pure. The renderer draws; this decides.

import { todayModel } from "./today.js";
import { sourceFor, EXEMPT } from "./habits.js";
import { SOURCE, PERIOD } from "./schema.js";
import { categoryFor, CATEGORY_ORDER, dayScore, apportion } from "./score.js";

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
 * `gainOf` says what logging that one habit adds to the day.
 */
export function nextAction(rows, gainOf = (r) => r.worth) {
  const waiting = (rows || []).filter((r) => r.awaiting && r.worth > 0).sort((a, b) => b.worth - a.worth);
  if (waiting.length) {
    const r = waiting[0];
    return { kind: "log", habitId: r.habitId, name: r.name, gain: gainOf(r) };
  }
  const behind = (rows || []).find((r) => r.status === "behind");
  if (behind) return { kind: "catch-up", habitId: behind.habitId, name: behind.name, need: behind.paceBy - (behind.done || 0) };
  return null;
}

/**
 * Where today's points sit, in the engine's own exact figures: each habit's share of the day, what
 * it earned itself and what a sibling's extra covers.
 *
 * The engine scores a category as one: a habit past its goal covers a short one in the same
 * category before anything is banked as bonus. It does not say which short one, so that is the
 * screen's choice: habits with a number of their own first, then one still waiting on its log,
 * which the engine counts as a miss until then. Returns habitId → { share, own, lift, from }.
 */
export function pointsFrom(scored, rows) {
  const byId = new Map((rows || []).map((r) => [r.habitId, r]));
  const out = new Map();
  for (const category of (scored && scored.categories) || []) {
    const live = category.habits.filter((h) => h.eligible);
    if (!live.length || !(category.share > 0)) continue;
    const each = category.share / live.length;
    const parts = live.map((h) => ({ id: h.habit.habitId, own: each * Math.min(1, h.score), lift: 0 }));
    const from = live.filter((h) => h.score > 1).map((h) => h.habit.name || "a habit");
    let spare = category.points - parts.reduce((s, p) => s + p.own, 0);
    for (const waitingNow of [false, true]) {
      const short = parts.filter((p) => byId.has(p.id) && !!byId.get(p.id).awaiting === waitingNow && each > p.own);
      const gap = short.reduce((s, p) => s + each - p.own, 0);
      if (!(spare > 1e-9) || !(gap > 0)) continue;
      const taken = Math.min(spare, gap);
      for (const p of short) p.lift = (taken * (each - p.own)) / gap;
      spare -= taken;
    }
    for (const p of parts) out.set(p.id, { share: each, own: p.own, lift: p.lift, from: p.lift > 0 ? from : [] });
  }
  return out;
}

const exactly = (n) => Math.round(n * 1e9) / 1e9; // floating-point dust off before rounding

/**
 * The day's points and worths as whole numbers, once, for the dial and the score sheet alike. Every
 * number is the engine's exact figure rounded up or down, and the points add up to the headline. So
 * a habit with nothing keeps nothing, a full one reads full, and no point moves to another habit to
 * make a total.
 *
 * [parts] are { share, earned } in exact points. A worth is the share where that is a whole number;
 * where it is not (a category missing from the day), it is the points plus what is missing, rounded
 * the same way.
 */
export function wholePoints(parts, banked) {
  const list = (parts || []).map((p) => ({ share: exactly(p.share), earned: exactly(p.earned) }));
  const points = apportion(list.map((p) => p.earned), banked, list.map((p) => Math.ceil(p.earned)));
  const uneven = (p) => !Number.isInteger(p.share);
  const missed = apportion(
    list.filter(uneven).map((p) => exactly(p.share - p.earned)),
    100 - banked - list.reduce((s, p, i) => s + (uneven(p) ? 0 : p.share - points[i]), 0),
    list.filter(uneven).map((p) => Math.ceil(exactly(p.share - p.earned))),
  );
  let k = 0;
  return list.map((p, i) => ({ points: points[i], worth: uneven(p) ? points[i] + missed[k++] : p.share }));
}

/**
 * The whole v2 Today. `banked` is the engine's figure for today; `potential` is what the engine
 * makes of the day with everything waiting on a log logged clean. They are equal on a day with
 * nothing waiting. `segments` feed geometry.dialSegments directly, and their fills add up to
 * `banked`.
 */
export function dayView(state, me, today, now = Date.now()) {
  const model = todayModel(state, me, today, now);

  const base = model.cards.map((card) => {
    const habit = state.habits.get(card.habitId);
    const source = habit ? sourceFor(state, habit, me) : null;
    return {
      ...card,
      category: habit ? categoryFor(habit) : null,
      source,
      awaiting: awaitingLog(card, source),
    };
  });

  const banked = model.hero.dayXp;
  const places = pointsFrom(model.scored, base);
  const counted = base.filter((r) => places.has(r.habitId));
  const whole = wholePoints(counted.map((r) => {
    const place = places.get(r.habitId);
    return { share: place.share, earned: place.own + place.lift };
  }), banked);
  const wholeById = new Map(counted.map((r, i) => [r.habitId, whole[i]]));

  const rows = base.map((r) => {
    const place = places.get(r.habitId) || { own: 0, lift: 0, from: [] };
    const { points = 0, worth = 0 } = wholeById.get(r.habitId) || {};
    // The whole points a sibling's extra covers: all of them where the habit earned none itself.
    const lifted = !(place.lift > 1e-9) ? 0 : place.own > 0 ? Math.min(points, Math.round(place.lift)) : points;
    return {
      ...r,
      status: rowStatus(r, r.awaiting),
      worth,
      points,
      earnedNow: place.own,
      lifted,
      liftedFrom: lifted > 0 ? place.from : [],
    };
  });

  const waiting = rows.filter((r) => r.awaiting && r.worth > 0);
  // Asked of the engine, not added up: a sibling's extra may already cover part of a waiting habit
  // (so it is in banked), and a clean log's own extra may cover part of another.
  const reach = (ids) => Math.round(dayScore(state, me, today, today, null, new Set(ids)).pct || 0);
  const potential = waiting.length ? reach(waiting.map((r) => r.habitId)) : banked;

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
      fraction: r.points / r.worth,
      own: (r.points - r.lifted) / r.worth,
      pending: r.awaiting,
    }));

  return {
    hero: model.hero,
    banked,
    potential,
    waitingOn: waiting.map((r) => ({ habitId: r.habitId, name: r.name, worth: r.worth })),
    next: nextAction(rows, (r) => reach([r.habitId]) - banked),
    segments,
    rows,
  };
}
