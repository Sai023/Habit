// awardsv2.js — what the v2 Awards case, the medals and the two moments say. Pure, so tested.
//
// Six materials, each a visible step up (see ui/medal.js for how they are struck): slate, bronze,
// silver, gold, diamond, prism. The four streak medals use bronze to diamond — the metals the app
// already named them by. Level crests use all six, two titles to a material and Legend on prism.
// A habit's own four badges use the same four metals as the streak medals but never their names:
// "Gold" means fifty days of everything, and must not also mean sixty days of steps.

import { TIERS, HABIT_TIERS } from "./milestones.js";
import { TITLES, LEVEL_MAX, titleFor } from "./levels.js";
import { METRIC } from "./schema.js";
import { categoryFor, CATEGORY } from "./score.js";
import { daysBetween } from "./habits.js";
import { runText } from "./me.js";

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
