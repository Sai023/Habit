// explain.js — "why is my score what it is", in sentences rather than percentages.
//
// The v2 score sheet lists each habit with one plain sentence and what it earned out of what it was
// worth. Words come from the row's own state, so a sentence can never disagree with the dial:
// waiting is "not logged yet", a ceiling still under is "stay under to keep it", a week behind its
// pace says the pace. And the numbers are dayView's own whole points, so the lines and their extras
// add up to the day's banked total. That identity is tested.

import { value, dayLabel, joinNames } from "./ui/format.js";

/** "+2 toward Vape urges": what going past its goal adds for short habits. Null when nothing. */
export function extraText(row) {
  return row && row.gives > 0 ? `+${row.gives} toward ${joinNames(row.givesToward)}` : null;
}

/** One habit's sentence, from a dayView row, about its own day. extraText says what it adds. */
export function rowSentence(row) {
  const v = (n) => value(row.metric, n);
  if (row.status === "rest") return "Booked rest today. It doesn't count for or against you.";
  if (row.status === "to-log") return "Not logged yet. If it stays empty, it counts as a miss tonight.";

  switch (row.layout) {
    case "accumulation":
      return row.state === "met"
        ? `${v(row.value)}, past your ${v(row.target)}.`
        : `${v(row.value || 0)} of ${v(row.target)} so far.`;
    case "ceiling":
      return row.over
        ? `${v(row.value)}, over your ${v(row.target)}.`
        : `${v(row.value || 0)} of ${v(row.target)} so far. Stay under to keep it.`;
    case "event":
      if ((row.value || 0) === 0) return "None today.";
      return row.status === "over"
        ? `${v(row.value)}, over your limit of ${v(row.target)}.`
        : `${v(row.value)}, under your limit of ${v(row.target)}.`;
    case "week":
      if (row.weekMet) return `${row.done} of ${row.need}. The week is won.`;
      return `${row.done || 0} of ${row.need} this week.` + (row.paceBy != null ? ` By today the pace is ${row.paceBy}.` : "");
    case "month": {
      const closes = row.monthTo ? ` on ${dayLabel(row.monthTo)}` : "";
      return row.logged
        ? `${v(row.value)} of ${v(row.target)}. Final when the month closes${closes}.`
        : `Nothing logged this month yet. Final when the month closes${closes}.`;
    }
    default:
      return "";
  }
}

/**
 * The whole explanation for a dayView: a line per habit that counts today, the headline sentence,
 * and the bonus, named by the habits that earned it.
 */
export function explainDay(view) {
  const lines = view.rows.filter((r) => r.worth > 0).map((r) => ({
    habitId: r.habitId,
    name: r.name,
    category: r.category,
    status: r.status,
    sentence: rowSentence(r),
    earned: r.points,
    extra: r.gives,
    extraText: extraText(r),
    hue: r.hue,
    worth: r.worth,
  }));
  const bonusFrom = view.rows.filter((r) => !r.awaiting && r.xp && r.xp.bonus > 0).map((r) => r.name);
  const headline = view.banked === view.potential
    ? `${view.banked} of 100 today.`
    : `${view.banked} so far, and up to ${view.potential} if you log the rest.`;
  return { headline, lines, bonus: view.hero.bonus ? view.hero.bonus.banked : 0, bonusFrom };
}
