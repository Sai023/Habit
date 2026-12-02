// awardsv2.js — what the v2 Awards case, the medals and the two moments say. Pure, so tested.
//
// Six materials, each a visible step up (see ui/medal.js for how they are struck): slate, bronze,
// silver, gold, diamond, prism. The four streak medals use bronze to diamond — the metals the app
// already named them by. Level crests use all six, two titles to a material and Legend on prism.
// A habit's own four badges use the same four metals as the streak medals but never their names:
// "Gold" means fifty days of everything, and must not also mean sixty days of steps.

import { TIERS, HABIT_TIERS } from "./milestones.js";
import { TITLES, LEVEL_MAX, titleFor } from "./levels.js";
import { METRIC, PERIOD } from "./schema.js";
import { categoryFor, CATEGORY } from "./score.js";
import { daysBetween, periodStart } from "./habits.js";
import { runText, shortDate, sinceMonth } from "./me.js";

/** The four streak tiers' materials, in TIERS order. */
export const STREAK_MATERIALS = ["bronze", "silver", "gold", "diamond"];

/** Crest material from a level: changes at 20, 40, 60, 80, and prism at the top. */
export const CRESTS = [[1, "slate"], [20, "bronze"], [40, "silver"], [60, "gold"], [80, "diamond"], [LEVEL_MAX, "prism"]];

export function crestFor(level) {
  let mat = CRESTS[0][1];
  for (const [at, m] of CRESTS) if (level >= at) mat = m;
  return mat;
}

const MATERIAL_NAME = { slate: "Slate", bronze: "Bronze", silver: "Silver", gold: "Gold", diamond: "Diamond", prism: "Prism" };
export const materialName = (m) => MATERIAL_NAME[m] || m;

/** Which picture a habit's medals carry. By what it measures; by category when that says nothing. */
export function emblemFor(habit) {
  switch (habit && habit.metric) {
    case METRIC.STEPS: case METRIC.ACTIVE_CALORIES: return "steps";
    case METRIC.SESSIONS: return "workouts";
    case METRIC.SLEEP: return "sleep";
    case METRIC.PUFFS: return "vape";
    case METRIC.SCREEN_MINUTES: case METRIC.APP_OPENS: return "phone";
    case METRIC.AMOUNT: return "savings";
    default: break;
  }
  const c = categoryFor(habit);
  if (c === CATEGORY.FITNESS) return "steps";
  if (c === CATEGORY.MONEY) return "savings";
  if (c === CATEGORY.DISCIPLINE) return "check";
  return "check";
}

/**
 * The hero at the top of the case: the streak medal held right now, and what the next one asks.
 * A medal is held while the run is alive (milestones.js), so with no run there is a socket, and
 * the words say what was won before rather than pretending nothing was.
 */
export function heroAward(major, streak) {
  const run = streak || 0;
  let held = -1;
  TIERS.forEach((t, i) => { if (run >= t.at) held = i; });
  const next = TIERS[held + 1] || null;
  const progress = next
    ? { frac: Math.min(1, run / next.at), text: next.name + " at " + next.at + " days · " + (next.at - run) + " to go" }
    : null;
  if (held >= 0) {
    const t = TIERS[held];
    return {
      material: STREAK_MATERIALS[held], days: run, title: t.name,
      sub: run + (run === 1 ? " day" : " days") + " with every habit on goal",
      progress,
    };
  }
  const best = [...major].reverse().find((t) => t.times > 0);
  return {
    material: null, days: null,
    title: best ? "Not holding one" : "No medal yet",
    sub: best
      ? "You have won " + best.name + " before. A new run starts the ladder again."
      : run ? run + (run === 1 ? " day" : " days") + " with every habit on goal so far" : "Every habit on goal, seven days running, wins Bronze",
    progress,
  };
}

/** "won", "won ×2", "31 / 50", "locked". */
function cellState(times, isNext, have, at) {
  if (isNext) return have + " / " + at;
  if (times > 1) return "won ×" + times;
  if (times === 1) return "won";
  return "locked";
}

/**
 * The four streak medals as a ladder: won ones struck (with how often), the one being walked
 * towards with a progress ring, the rest empty sockets. "Next" follows the live run, so a medal won
 * before but not held now is both: it stays struck (it was won, and the case never forgets that)
 * and wears the ring for the run that is earning it again.
 */
export function majorLadder(major, streak) {
  const run = streak || 0;
  const nextIdx = TIERS.findIndex((t) => run < t.at);
  return major.map((t, i) => {
    const isNext = i === nextIdx;
    return {
      at: t.at,
      label: t.at + " days",
      material: t.times > 0 ? STREAK_MATERIALS[i] : null,
      kind: isNext ? "next" : t.times > 0 ? "won" : "locked",
      frac: isNext ? Math.min(1, run / t.at) : null,
      state: cellState(t.times, isNext, run, t.at),
    };
  });
}

/**
 * One habit's row in the case: its name, its run, and four medals in its own emblem — won ones in
 * their metal (bronze to diamond, unnamed), the next as a ringed socket, the rest empty.
 * [h] is a habitAwards entry; [habit] the habit itself, for the emblem.
 */
export function habitRow(h, habit) {
  const tiers = HABIT_TIERS[h.period] || HABIT_TIERS.day;
  const nextIdx = tiers.findIndex((t) => h.streak < t.at);
  return {
    habitId: h.habitId,
    name: h.name,
    emblem: emblemFor(habit || h),
    run: h.streak ? runText(h.streak, h.period) : "no run going",
    cells: h.levels.map((l, i) => {
      const isNext = i === nextIdx;
      return {
        at: l.at,
        material: l.times > 0 ? STREAK_MATERIALS[i] : null,
        kind: isNext ? "next" : l.times > 0 ? "won" : "locked",
        frac: isNext ? Math.min(1, h.streak / l.at) : null,
        times: l.times,
        label: runText(l.at, h.period) + (l.span ? " · " + l.span : ""),
      };
    }),
  };
}

/** The six crests with the levels they arrive at, the one you hold marked. */
export function crestLadder(level) {
  const held = crestFor(level);
  return CRESTS.map(([at, material]) => ({ at, material, reached: level >= at, current: material === held }));
}

/**
 * The level-up moment's words. [level] reached, [from] the last level this device showed.
 *
 * Three kinds of level-up, said differently: a new crest (every twenty), a new title (every ten),
 * or just the next number — which then names the title still ahead and how far.
 */
export function levelMoment(level, from = level - 1) {
  const material = crestFor(level);
  const title = "Level " + level + " · " + titleFor(level);
  if (level >= LEVEL_MAX) {
    return { material, title, line: "Legend. The last title, and the prism crest. There is nothing above this." };
  }
  const nextCrest = CRESTS.find(([at]) => at > level);
  const nextTitle = TITLES.find(([at]) => at > level);
  const crossed = (at) => from < at && level >= at;
  const newCrest = CRESTS.some(([at]) => at > 1 && crossed(at));
  const newTitle = TITLES.some(([at]) => at > 1 && crossed(at));
  if (newCrest) {
    return {
      material, title,
      line: "A new title, and your crest is " + material + " now. "
        + materialName(nextCrest[1]) + " arrives at Level " + nextCrest[0] + ".",
    };
  }
  if (newTitle) {
    return { material, title, line: "A new title. Your crest turns " + nextCrest[1] + " at Level " + nextCrest[0] + "." };
  }
  const away = nextTitle[0] - level;
  return {
    material, title,
    line: nextTitle[1] + " at Level " + nextTitle[0] + ", " + away + (away === 1 ? " level" : " levels") + " away.",
  };
}

const AWARD_WORDS = {
  7: ["Seven days with every habit on goal.", "That is the hard part done."],
  20: ["Twenty days with every habit on goal.", "Three weeks where nothing slipped. That is not luck any more."],
  50: ["Fifty days with every habit on goal.", "Fifty. Whatever you are doing, keep doing it."],
  100: ["One hundred days with every habit on goal.", "Every habit, every day, for over three months."],
};

/** The award moment's words for a streak tier. */
export function awardMoment(tier) {
  const i = TIERS.findIndex((t) => t.at === tier.at);
  const [head, more] = AWARD_WORDS[tier.at] || [tier.earned + " with every habit on goal.", ""];
  return { material: STREAK_MATERIALS[Math.max(0, i)], days: tier.at, title: tier.name, head, more };
}

/**
 * The streak medal to celebrate this morning, if any: crossed on a closed day (yesterday or the
 * day before — a day banks at midnight, so a medal never fires and then un-happens at 11pm), and
 * not shown on this device before. [seen] holds "at|day" keys. Highest tier first.
 */
export function dueAward(major, today, seen = new Set()) {
  for (const t of [...major].reverse()) {
    if (!t.last || !(t.last < today)) continue;
    if (daysBetween(t.last, today) > 2) continue;
    if (seen.has(t.at + "|" + t.last)) continue;
    return t;
  }
  return null;
}

export const awardKey = (t) => t.at + "|" + t.last;

// ============================================================================
// The popup for a medal
// ============================================================================
//
// Tapping a medal in the case opens a layer. For one you have won it says what it was, when it was won,
// and where the run stands now; for one you have not it says what it takes and how far the run has come.
// Built here, pure, so what it says is tested and the layer only draws it.
//
// What it must not say. A habit's own medals use the streak medals' four metals but never their names
// (see the top of this file), so the popup for one is called by how long it took ("Two months"), not by
// a metal. A habit's medals are never announced to the group, and the popup must not imply they were.
// And a streak medal that is not held now must not be described as if it were: the case keeps every
// medal ever won, and the words say which one the run is holding.

const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "14 Oct", or "14 Oct 2025" when it was not this year. */
export function whenText(day, today) {
  return shortDate(day) + (day.slice(0, 4) === today.slice(0, 4) ? "" : " " + day.slice(0, 4));
}

/**
 * When a habit's run reached a number, in its own cadence: the day, the week it fell in, or the month.
 * [key] is the period as `walk` keys it (a day, an ISO week, a month); [monthStart] is the habit's own
 * month anchor (Savings runs the 20th to the 19th).
 */
export function periodWhen(key, period, monthStart, today) {
  if (period === PERIOD.WEEK) return "week of " + whenText(periodStart(key, period, monthStart), today);
  if (period === PERIOD.MONTH) return sinceMonth(periodStart(key, period, monthStart), today);
  return whenText(key, today);
}

/** The times a medal was won as one value: one or two named, then a count and the latest. Null for none. */
export function wonText(list) {
  if (!list || !list.length) return null;
  if (list.length === 1) return capital(list[0]);
  if (list.length === 2) return capital(list[0] + " and " + list[1]);
  return list.length + " times, latest " + list[list.length - 1];
}

/**
 * When a habit's medal was won, as one value in its own cadence. A weekly habit says the noun once
 * ("Weeks of 12 Oct and 23 Nov", not "Week of 12 Oct and week of 23 Nov"); the rest list their days or months.
 */
export function habitWon(keys, period, monthStart, today) {
  if (!keys || !keys.length) return null;
  if (period !== PERIOD.WEEK) return wonText(keys.map((k) => periodWhen(k, period, monthStart, today)));
  const starts = keys.map((k) => whenText(periodStart(k, period, monthStart), today));
  if (starts.length === 1) return "Week of " + starts[0];
  if (starts.length === 2) return "Weeks of " + starts[0] + " and " + starts[1];
  return starts.length + " times, latest week of " + starts[starts.length - 1];
}

/** The highest streak medal the run has reached, or null. [major] is ascending, as majorAwards returns it. */
export function heldTier(major, streak) {
  const run = streak || 0;
  let held = null;
  for (const t of major || []) if (run >= t.at) held = t;
  return held;
}

/**
 * What the popup says about a streak medal. [tier] is a majorAwards entry; [streak] the run standing now.
 *
 * One won (or held right now) says what it was, when, and where the run stands. One not won says what it
 * takes and how far the run has come, and only the one the run is walking towards carries the ring, as in
 * the case. A medal held but with no crossing on record (a run older than the walk's horizon) is not given
 * an invented date, and is not called unwon either.
 */
export function streakDetail(tier, { streak = 0, today }) {
  const i = Math.max(0, TIERS.findIndex((t) => t.at === tier.at));
  const run = streak || 0;
  const won = (tier.times || 0) > 0 || (tier.crossings || []).length > 0 || run >= tier.at;
  const base = {
    kind: "streak",
    material: STREAK_MATERIALS[i],
    emblem: "flame",
    plaque: tier.at,
    eyebrow: "Every habit on goal",
    title: tier.name,
    foot: "Streak medals are announced to the group.",
  };
  if (!won) {
    const next = TIERS.find((t) => run < t.at);
    return {
      ...base,
      earned: false,
      frac: next && next.at === tier.at ? run / tier.at : null,
      head: "Win it with " + tier.at + " days of every habit on goal.",
      more: "Every category, every day, in a row.",
      facts: [
        { label: "Won", value: "Not yet" },
        { label: "Right now", value: run > 0 ? run + " of " + tier.at + " · " + (tier.at - run) + " to go" : "No run going" },
      ],
      label: tier.name + " medal, not won yet",
    };
  }
  const [head, more] = AWARD_WORDS[tier.at] || [tier.earned + " with every habit on goal.", ""];
  const now = run >= tier.at ? "Held · day " + run
    : run > 0 ? "Earning it again · " + run + " of " + tier.at
    : "No run going";
  return {
    ...base,
    earned: true,
    frac: null,
    head,
    more,
    facts: [
      { label: "Won", value: wonText((tier.crossings || []).map((d) => whenText(d, today))) || "With your current run" },
      { label: "Right now", value: now },
    ],
    label: tier.name + " medal",
  };
}

/**
 * What the popup says about one of a habit's four medals, won or not. [h] is a habitAwards entry, [index]
 * which of its levels (0..3), [habit] the habit itself, for the picture and its month anchor.
 */
export function habitDetail(h, index, habit, { today }) {
  const level = h.levels[index];
  const unit = runText(level.at, h.period);
  const run = h.streak || 0;
  const won = (level.times || 0) > 0 || (level.crossings || []).length > 0 || run >= level.at;
  const base = {
    kind: "habit",
    material: STREAK_MATERIALS[index],
    emblem: emblemFor(habit || h),
    plaque: null,
    eyebrow: h.name + " · medal " + (index + 1) + " of " + h.levels.length,
    title: capital(level.span) || unit,
    more: "Rest days and travel don’t break a run.",
    foot: "A habit’s own medals are never announced.",
  };
  if (!won) {
    const next = h.levels.findIndex((l) => run < l.at);
    return {
      ...base,
      earned: false,
      frac: next === index ? run / level.at : null,
      head: "Win it with " + unit + " in a row on goal for " + h.name + ".",
      facts: [
        { label: "Won", value: "Not yet" },
        { label: "Current run", value: run ? run + " of " + level.at + " · " + (level.at - run) + " to go" : "None going" },
      ],
      label: h.name + ", " + unit + " medal, not won yet",
    };
  }
  return {
    ...base,
    earned: true,
    frac: null,
    head: unit + " in a row on goal for " + h.name + ".",
    facts: [
      { label: "Won", value: habitWon(level.crossings, h.period, habit && habit.monthStart, today) || "With your current run" },
      { label: "Current run", value: run ? runText(run, h.period) : "None going" },
    ],
    label: h.name + ", " + unit + " medal",
  };
}
