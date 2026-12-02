// scoringv2.js — what "How scoring works" says, and how it lays out your day. Pure, so tested.
//
// ---- Why it was rewritten ----
//
// The first version answered one complaint ("29 of 47 is not easily understandable") and every sentence
// in it was true. But it kept growing: seven sections and 520 words, the hundred said five times, and the
// reasons behind each rule (why Rest & recovery earns no bonus, why the bonus sits beside the total)
// written for the people who built the game rather than for the person playing it. Read on a phone it was
// a wall of dim grey, with a bar in four category colours while the dial it explains is drawn in a colour
// per habit.
//
// The rules have not changed. What a player needs of each is one or two short sentences, so that is what
// is here; the reasons stay in score.js, where they live.
//
// ---- What a rule is allowed to cost ----
//
// Words. test/scoringv2.test.mjs holds the page to a budget, so a new rule has to make room by being short
// rather than by being added to a wall. The numbers come from score.js and are passed in, so changing a
// weight changes the page.

import { ordinal } from "./ui/format.js";

/** Joins names the way a person would say them: "A, B and C". */
export function nameList(names) {
  if (names.length <= 1) return names[0] || "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

/**
 * When seasons run on a schedule, the day of the month the latest rule starts them on, else null.
 * [rules] is state.meta.seasonRules.
 */
export function seasonStartDay(rules) {
  const list = Array.isArray(rules) ? rules : [];
  return [...list].reverse().map((r) => r && r.every).find((d) => Number.isInteger(d) && d >= 2) || null;
}

/** "once a month (the 20th to the 19th)", or "once a calendar month" when seasons are not on a schedule. */
export function monthPhrase(every) {
  if (!Number.isInteger(every) || every < 2) return "once a calendar month";
  return "once a month (the " + ordinal(every) + " to the " + ordinal(every - 1) + ")";
}

/**
 * Every word on the page that does not depend on the reader's own habits.
 *
 * [weights] are score.js's shares by category ({ discipline, money, ... }); [bonusMax] is the most a day
 * can earn beyond its hundred, in XP; [taperLimit] is the missed days in a week that hold a taper;
 * [every] is seasonStartDay's answer.
 */
export function scoringWords({ weights, bonusMax, taperLimit, every = null, day = 100, weekDays = 7 }) {
  return {
    title: "How scoring works",
    claim: "Every day is worth " + day + " XP",
    note: "XP means experience points. Your habits share the " + day + ".",
    sections: [
      {
        id: "share", heading: "Habits split their category",
        bullets: [
          "Two habits in Discipline get " + weights.discipline / 2 + " XP each. Adding a habit never adds XP.",
          // What the score sheet shows beside every habit, and what the page was first written to explain.
          "A habit reading “10 / 20” has earned 10 of the 20 XP it is worth today.",
        ],
      },
      {
        id: "empty", heading: "A category with nothing to count",
        text: "No habits in it, or it is away today? Its share goes to the others, so the day is still out of " + day + ".",
      },
      {
        id: "savings", heading: "Savings counts the whole month",
        text: "Savings is worked out " + monthPhrase(every) + ". Log what you saved and the whole month scores on it, "
          + "even the days before you logged. Until then, those days sit at 0 of " + weights.money + ".",
      },
      {
        id: "bonus", heading: "Beat a goal, earn a bonus",
        bullets: [
          "Up to +" + bonusMax + " XP a day, shown beside your total and never inside it.",
          "It stays in its category: a big Steps day can’t cover a missed Locked apps day.",
          "Rest & recovery earns no bonus.",
          // Only with a taper switched on: without one, a missed day costs that day and nothing more.
          "With a taper on, " + taperLimit + " missed days in a week hold the taper for a week, and no bonus is earned meanwhile.",
        ],
      },
      {
        id: "off", heading: "Days off do not count",
        text: "Rest days, travel and days a sensor sent nothing are left out, never counted as misses.",
      },
      {
        id: "season", heading: "Weeks and seasons",
        text: "A full week is " + day * weekDays + " XP. A season adds up every day you play; a day you skip adds nothing. "
          + "On the board, “85 a day” is your average.",
      },
    ],
    button: "Got it",
  };
}

/**
 * What the rule did to the reader's own day, which is what turns a rule into recognition; null when it
 * did nothing. [notCounted] are the labels of the categories not being counted today (no habit in them,
 * or away); [grown] is the one that is worth more than usual, { label, now, usual }, or null.
 */
export function todayLine({ notCounted, grown = null }) {
  if (!notCounted || !notCounted.length) return null;
  const verb = notCounted.length === 1 ? "isn’t" : "aren’t";
  const result = grown ? grown.label + " is worth " + grown.now + " instead of " + grown.usual + "." : "the rest carry the 100.";
  return "Today: " + nameList(notCounted) + " " + verb + " counted, so " + result;
}

/**
 * The reader's habits under the category each belongs to, in the dial's order, with each category's
 * usual share. A category with no habit of theirs is still listed, with none.
 * [rows] are dayView's rows: { habitId, name, hue, category }.
 */
export function legendRows(rows, { order, labels, weights }) {
  const byCategory = new Map(order.map((c) => [c, []]));
  for (const r of rows || []) {
    if (r && byCategory.has(r.category)) byCategory.get(r.category).push({ habitId: r.habitId, name: r.name, hue: r.hue });
  }
  return order.map((category) => ({ category, label: labels[category], weight: weights[category], habits: byCategory.get(category) }));
}

/**
 * The bar, as parts: the dial's own slices when the reader has any (a hue each, sized by what each is
 * worth), else the usual category shares with no hue, so a group with nothing tracked still sees the shape.
 * [segments] are dayView's: { key, name, hue, weight }.
 */
export function barParts(segments, { order, labels, weights }) {
  const live = (segments || []).filter((s) => s && s.weight > 0);
  if (live.length) return live.map((s) => ({ key: s.key, name: s.name, hue: s.hue, weight: s.weight }));
  return order.map((c) => ({ key: c, name: labels[c], hue: null, weight: weights[c] }));
}

/** What a screen reader says for the bar: the same parts, in words. */
export function barLabel(parts, day = 100) {
  return "Your " + day + " XP: " + parts.map((p) => p.name + " " + p.weight).join(", ");
}
