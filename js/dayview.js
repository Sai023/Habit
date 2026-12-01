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
//   • Where the over-delivery went. A habit past its goal covers a short sibling in its category
//     before anything is banked as bonus, so a category's points are more than its habits earned
//     directly. That extra is shown under the habit that earned it, and a short habit shows only its
//     own: an unlogged one stays empty. The dial, the score sheet's lines and their extras are the
//     same whole numbers, and they add up to the headline.
//   • What does the day dial draw: one segment per habit in its own hue, sized by what it is worth,
//     grouped by category.
//   • What state does each row show, in the v2 list's few words.
//   • What is the one thing to do next.
//
// Pure. The renderer draws; this decides.

import { todayModel } from "./today.js";
import { sourceFor, EXEMPT } from "./habits.js";
import { SOURCE, PERIOD } from "./schema.js";
import { categoryFor, CATEGORY_ORDER, dayScore, apportion } from "./score.js";
import { habitHues } from "./habitcolour.js";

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
 * it earned itself, and what its going past its goal adds for short habits in its category.
 *
 * The engine scores a category as one: a habit past its goal covers a short one in the same
 * category before anything is banked as bonus. The screen puts that under the habit that earned it.
 * Where several went past, they share it by how far each went. Returns
 * habitId → { share, own, give, toward }.
 */
export function pointsFrom(scored) {
  const out = new Map();
  for (const category of (scored && scored.categories) || []) {
    const live = category.habits.filter((h) => h.eligible);
    if (!live.length || !(category.share > 0)) continue;
    const each = category.share / live.length;
    const parts = live.map((h) => ({ h, own: each * Math.min(1, h.score), past: each * Math.max(0, h.score - 1) }));
    // What the category earned beyond its habits' own points: spent covering the short ones.
    const covered = category.points - parts.reduce((s, p) => s + p.own, 0);
    const past = parts.reduce((s, p) => s + p.past, 0);
    const toward = parts.filter((p) => p.h.score < 1).map((p) => p.h.habit.name || "a habit");
    for (const p of parts) {
      const give = covered > 1e-9 && past > 0 ? (covered * p.past) / past : 0;
      out.set(p.h.habit.habitId, { share: each, own: p.own, give, toward: give > 0 ? toward : [] });
    }
  }
  return out;
}

const exactly = (n) => Math.round(n * 1e9) / 1e9; // floating-point dust off before rounding

/**
 * The day's points, extras and worths as whole numbers, once, for the dial and the score sheet
 * alike. Every number is the engine's exact figure rounded up or down, and the points and extras
 * together add up to the headline. So a habit with nothing keeps nothing, a full one reads full,
 * and no point moves to another habit to make a total.
 *
 * [parts] are { share, own, give } in exact points. A worth is the share where that is a whole
 * number; where it is not (a category missing from the day), it is the points plus what is
 * missing, rounded the same way.
 */
export function wholePoints(parts, banked) {
  const list = (parts || []).map((p) => ({ share: exactly(p.share), own: exactly(p.own), give: exactly(p.give) }));
  const cells = [...list.map((p) => p.own), ...list.map((p) => p.give)];
  const rounded = apportion(cells, banked, cells.map((n) => Math.ceil(n)));
  const points = rounded.slice(0, list.length);
  const uneven = (p) => !Number.isInteger(p.share);
  const missed = apportion(
    list.filter(uneven).map((p) => exactly(p.share - p.own)),
    100 - list.reduce((s, p, i) => s + (uneven(p) ? points[i] : p.share), 0),
    list.filter(uneven).map((p) => Math.ceil(exactly(p.share - p.own))),
  );
  let k = 0;
  return list.map((p, i) => ({
    points: points[i],
    gives: rounded[list.length + i],
    worth: uneven(p) ? points[i] + missed[k++] : p.share,
  }));
}

/**
 * The whole v2 Today. `banked` is the engine's figure for today; `potential` is what the engine
 * makes of the day with everything waiting on a log logged clean. They are equal on a day with
 * nothing waiting. `segments` feed geometry.dialSegments directly, and their fills and extras add
 * up to `banked`.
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
  const places = pointsFrom(model.scored);
  const counted = base.filter((r) => places.has(r.habitId));
  const whole = wholePoints(counted.map((r) => places.get(r.habitId)), banked);
  const wholeById = new Map(counted.map((r, i) => [r.habitId, whole[i]]));
  const hues = habitHues(state);

  const rows = base.map((r) => {
    const place = places.get(r.habitId) || { own: 0, toward: [] };
    const { points = 0, gives = 0, worth = 0 } = wholeById.get(r.habitId) || {};
    return {
      ...r,
      hue: hues.get(r.habitId),
      status: rowStatus(r, r.awaiting),
      worth,
      points,
      earnedNow: place.own,
      gives,
      givesToward: gives > 0 ? place.toward : [],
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
      hue: r.hue,
      weight: r.worth,
      fraction: r.points / r.worth,
      extra: r.gives,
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
