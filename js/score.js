// score.js — one number out of a hundred, from habits that are not comparable.
//
// The problem this solves is that a step count, three workouts a week, a screen-time ceiling and a
// monthly savings target are four different kinds of thing measured on four different clocks, and
// the previous answer — every habit contributes its own completion ratio, weighted by a number the
// user picked — quietly made the leaderboard a contest in choosing favourable weights.
//
// ---- The shape ----
//
//   habit    → a score in [0, BONUS_CAP], on its own terms
//   category → the mean of its habits' scores, capped
//   day      → the four category weights, RENORMALISED over the categories in play, capped at 1
//
// Three properties hold by construction and are pinned by tests, because each of them is a hole
// somebody would otherwise find:
//
//   • A day is worth exactly 100, whatever mix of categories a person happens to be running. The
//     weights renormalise over what is actually being judged rather than over all four.
//   • Resting, or a sensor going quiet, is NEUTRAL. It removes a category from the day rather than
//     scoring it zero — and, just as importantly, never RAISES anybody's score. The naive version
//     of "shift the weight to their other habits" pays you for taking a rest day and pays you
//     again for a broken watch.
//   • Tracking more never lowers your ceiling. Each category is scored on its own before the
//     weights combine, so adding a second fitness habit splits Core Fitness rather than diluting
//     the whole day.
//
// ---- Why the weights are not settable ----
//
// They were, from 0.5x to 10x, per habit, by whoever created it. In a group of three that is not a
// preference, it is a dial on your own scoreline: put 10x on the easiest thing you do and the rest
// of the board is arguing about the remainder. Categories are the group's priorities and they live
// here, in code, the same for everyone.

import {
  valueForPeriod, targetFor, rawPeriodStatus, walk, progressFor, periodsBetween,
  periodKey, periodStart, periodEnd, isoDayOfWeek, daysInPeriod, addDays, bonusForfeited,
  HIT, MISS, NO_DATA, EXEMPT,
} from "./habits.js";
import { METRIC, PERIOD, AT_MOST } from "./schema.js";

export const CATEGORY = {
  FITNESS: "fitness",
  DISCIPLINE: "discipline",
  REST: "rest",
  MONEY: "money",
};

/** The group's priorities, in code because they are the group's and not one member's. */
export const CATEGORY_WEIGHT = {
  [CATEGORY.FITNESS]: 40,
  [CATEGORY.DISCIPLINE]: 30,
  [CATEGORY.REST]: 15,
  [CATEGORY.MONEY]: 15,
};

export const CATEGORY_LABEL = {
  [CATEGORY.FITNESS]: "Core fitness",
  [CATEGORY.DISCIPLINE]: "Discipline",
  [CATEGORY.REST]: "Rest & recovery",
  // The label only. CATEGORY.MONEY stays "money" because that string is written into habit_def
  // rows in the shared log — renaming the KEY would orphan every habit already filed under it.
  [CATEGORY.MONEY]: "Savings",
};

/** The same, short enough to sit in a chip beside a percentage on a phone. */
export const CATEGORY_SHORT = {
  [CATEGORY.FITNESS]: "Fitness",
  [CATEGORY.DISCIPLINE]: "Discipline",
  [CATEGORY.REST]: "Rest",
  [CATEGORY.MONEY]: "Savings",
};

export const CATEGORY_ICON = {
  [CATEGORY.FITNESS]: "🏋",
  [CATEGORY.DISCIPLINE]: "📵",
  [CATEGORY.REST]: "🛌",
  [CATEGORY.MONEY]: "💰",
};

export const CATEGORY_ORDER = [
  CATEGORY.FITNESS, CATEGORY.DISCIPLINE, CATEGORY.REST, CATEGORY.MONEY,
];

/**
 * How far above target a habit can carry.
 *
 * Overachieving is meant to buy a buffer, not a licence. Fifteen per cent is enough that a strong
 * week of steps can absorb one weak sleep inside Core Fitness, and small enough that no single
 * enormous day can carry a whole category — which is what "capped so a single massive day cannot
 * break the leaderboard" has to mean if it means anything.
 *
 * The cap is applied at the CATEGORY, deliberately, and again at the day. Overachieving on steps
 * can rescue a soft workout inside Core Fitness; it cannot paper over a blown Discipline. If the
 * buffer crossed categories the four weights would be decorative — one runaway metric would be
 * able to buy the whole board.
 */
export const BONUS_CAP = 1.15;

/**
 * Where overachievement can earn bonus POINTS, as opposed to merely buying buffer inside its own
 * category.
 *
 * Rest & recovery is deliberately absent. The others are things you can decide to do more of —
 * walk further, spend less, hold the ceiling — and paying for that is the point. Sleeping fifteen
 * per cent past your target is not an achievement to reward; on most nights it is a lie-in, and on
 * the rest it is a number a watch happened to report. Paying for it would make the easiest way up
 * the board "set a low sleep goal", which is the exploit the fixed category weights exist to close.
 */
export const BONUS_CATEGORIES = new Set([CATEGORY.FITNESS, CATEGORY.DISCIPLINE, CATEGORY.MONEY]);

/** Where a habit sits when nobody has said. */
const METRIC_CATEGORY = {
  [METRIC.STEPS]: CATEGORY.FITNESS,
  [METRIC.ACTIVE_CALORIES]: CATEGORY.FITNESS,
  [METRIC.SESSIONS]: CATEGORY.FITNESS,
  [METRIC.SCREEN_MINUTES]: CATEGORY.DISCIPLINE,
  [METRIC.APP_OPENS]: CATEGORY.DISCIPLINE,
  [METRIC.PUFFS]: CATEGORY.DISCIPLINE,
  [METRIC.SLEEP]: CATEGORY.REST,
  [METRIC.AMOUNT]: CATEGORY.MONEY,
};

/**
 * Which category a habit counts towards.
 *
 * Anything unrecognised lands in Rest & Recovery, which is where reading and meditation go — the
 * quiet things you do for yourself that are not fitness, not a vice you are cutting down, and not
 * money.
 */
export function categoryFor(habit) {
  if (habit && CATEGORY_WEIGHT[habit.category] !== undefined) return habit.category;
  return METRIC_CATEGORY[habit && habit.metric] || CATEGORY.REST;
}

/**
 * How many you are expected to have done by the END of today — as a whole number.
 *
 * Nobody can do 0.43 of a workout. A straight fraction of the target is the right maths and the
 * wrong thing to show somebody: "you are behind by 0.43" is not a sentence anyone can act on,
 * and a pace you cannot picture is a pace you ignore.
 *
 * So it rounds UP to the next whole one. Three a week reads 1, 1, 2, 2, 3, 3, 3 across Monday to
 * Sunday: by tonight you should have done one, by Wednesday night two. That is a number you can
 * answer, and it is also what the card says, because a score computed against one figure and
 * displayed against another is worse than either.
 *
 * `target` is the number THIS person is judged against in this period: targetFor, with their own
 * goal and any taper. The caller has to hand it over, because habit.target is only the group's
 * seed. Reading that here paced a goal of four as three, and re-scored finished weeks whenever
 * the group's number was edited.
 */
export function expectedBy(habit, day, target) {
  const goal = Math.max(0, target || 0);
  if (goal <= 0) return 0;
  const days = habit.period === PERIOD.WEEK
    ? 7
    : daysInPeriod(periodKey(day, habit.period, habit.monthStart), habit.period, habit.monthStart).length;
  const index = habit.period === PERIOD.WEEK
    ? isoDayOfWeek(day)
    : daysInPeriod(periodKey(day, habit.period, habit.monthStart), habit.period, habit.monthStart).indexOf(day) + 1;
  const through = Math.max(1, index) / days;
  return Math.min(goal, Math.ceil(goal * through));
}

/**
 * The first day a ceiling of ZERO is scored as a ceiling.
 *
 * Where a vape taper ends, the limit is none at all. habitScore used to hand a perfect score to any
 * day against a limit of zero, whatever was logged (or not), while the status of the same day said
 * MISS: so puffs cost nothing in XP, on the board or in the all-habits medals, and only the habit's
 * own streak noticed. Days from here on are scored as every other ceiling is.
 *
 * The days before it keep exactly what they showed. Correcting them would take XP back, and could
 * take back a level or a medal already shown, and a level once reached is never lost (levels.js).
 * It is the Monday after the change ships, so it must be after the ship: if the ship slips to this
 * day or past it, move it to the Monday after.
 */
export const ZERO_CEILING_FROM = "2026-12-07";

/**
 * The day from which lifetime XP and the streak medals judge a short week day by day.
 *
 * Both used to remember a short week's score under the week alone, so every day of it wore the pace
 * of the first day their walk reached: usually Monday's, which asks for one. Judging those weeks
 * again, day by day, would take XP back, and could take back a level or a medal already shown — and
 * a level once reached is never lost (levels.js). So the days before this one keep what they showed.
 *
 * It is the Monday after the change ships: a Monday, so that no week is judged two ways, and after
 * the ship, so that nothing banked moves when the update arrives. If the ship slips to this day or
 * past it, move it to the Monday after.
 */
export const DAY_PACE_FROM = "2026-12-07";

/**
 * The day whose pace a walk that BANKS its figures holds `day` to. `walkStart` is the first day
 * that walk visits. From DAY_PACE_FROM on, the answer is `day` itself. Before it, it is the first
 * day of `day`'s week that the walk reaches: the week's Monday, or the day the walk began.
 *
 * Only lifetime XP and the streak medals ask. The board, Today and the current streak judge every
 * day at its own pace, whenever it was.
 */
export function bankedPaceDay(day, walkStart) {
  if (day >= DAY_PACE_FROM) return day;
  const monday = addDays(day, 1 - isoDayOfWeek(day));
  return monday > walkStart ? monday : walkStart;
}

/**
 * One habit, scored on its own terms.
 *
 * Returns `{ eligible, score, value, target, expected }`. An ineligible habit is not a zero — it is
 * a habit that is not being asked about today, and it leaves the day's arithmetic entirely.
 *
 * `paceDay` is the day whose pace a short week is held to: `day` itself, except in the two walks
 * that bank their figures (bankedPaceDay).
 */
/** Store and return, so a memoised path and an unmemoised one cannot drift. */
function remember(memo, key, value) {
  if (memo) memo.set(key, value);
  return value;
}

export function habitScore(state, habit, memberId, day, today = null, memo = null, loggedClean = false, paceDay = day) {
  const key = periodKey(day, habit.period, habit.monthStart);
  // A what-if answer is never remembered, nor answered from memory.
  if (loggedClean) memo = null;

  // A habit's score is a fact about its PERIOD, not about the day you asked on. Every day of a
  // month returns the same answer for a monthly habit — same key, same target, same value, same
  // status — so walking a streak backwards re-derived one savings figure thirty times, and a
  // weekly one seven.
  //
  // That is most of what a long walk costs: six habits over two hundred days went from 11ms with
  // everything daily to 69ms with a weekly and a monthly in the mix, which is the shape of every
  // real group here.
  //
  // The memo is the caller's and lives for one walk, so it cannot go stale against a changed log —
  // there is no state in which it survives long enough to be wrong. `today` is fixed for the walk,
  // which is the other half of why the key does not need to mention it.
  //
  // One answer is the exception to all this. A week short of its target is judged against a pace,
  // and the pace moves from day to day. For such a week the memo keeps how to answer, never one
  // day's answer: a score stored under the week alone gave every day the pace of whichever day the
  // walk met first.
  const memoKey = memo && habit.habitId + "|" + memberId + "|" + key;
  if (memo && memo.has(memoKey)) {
    const kept = memo.get(memoKey);
    return typeof kept === "function" ? kept(paceDay) : kept;
  }
  const opensOn = periodStart(key, habit.period, habit.monthStart);
  const out = { habitId: habit.habitId, eligible: false, score: 0, value: null, target: 0, expected: null };

  if (!habit.scored) return remember(memo, memoKey, out);

  // A habit cannot be failed on days before it existed.
  //
  // Without this, adding a habit re-scores the entire past: every day back to the beginning gains
  // a category nobody was asked about and nobody logged, so it is a miss, and a person's finished
  // weeks quietly drop. Completed weeks change, crowns move, and a season somebody is halfway
  // through rearranges itself because a friend added a sixth habit on a Tuesday. The board's whole
  // claim is that a finished week is finished.
  //
  // Scored from the period the habit was BORN in rather than from the day, which is the same rule
  // walk() already uses for streaks — a weekly habit created on a Wednesday still owns that week.
  // Only periods that had already ended are skipped.
  if (periodEnd(key, habit.period, habit.monthStart) < habit.createdDay) return remember(memo, memoKey, out);

  // Opting out is not a bail here any more — rawPeriodStatus owns that verdict, so the two screens
  // cannot disagree. It returns EXEMPT for a period you declined (skipped just below), and it
  // deliberately does NOT rescue an at-most breach already on the board on the day you walked out,
  // returning MISS instead — so the board scores that day rather than a redundant isTracking check
  // here quietly dropping it before the status is even asked for.
  const status = rawPeriodStatus(state, habit, memberId, key);
  if (status === EXEMPT) return remember(memo, memoKey, out);

  const target = targetFor(state, habit, memberId, periodEnd(key, habit.period, habit.monthStart), opensOn);
  const value = loggedClean && habit.period === PERIOD.DAY
    ? (habit.direction === AT_MOST ? 0 : target)
    : valueForPeriod(state, habit, memberId, key);
  out.value = value;
  out.target = target;

  // A sensor that said nothing is not a person who did nothing — except where the absence IS the
  // answer. A weekly or monthly commitment is graded against a pace, and a pace race in which not
  // starting means not being scored is not a race at all, so those are always judged.
  //
  // This makes a watch outage cut two ways, and that asymmetry is deliberate. A silent day of STEPS
  // is excused, because nobody can reconstruct a step count by hand. A silent WEEK of workouts is
  // not, because you can always log a workout yourself — the shape of a session is "I went", which
  // is a thing a person knows and can type in. Excusing it would mean a broken watch quietly
  // exempted somebody from the one habit they could most easily have reported.
  // rawPeriodStatus never returns NO_DATA for a paced habit any more (an empty week is a miss,
  // whoever was to report it); the check stays because the property is worth being unable to
  // break by accident.
  const paced = habit.period !== PERIOD.DAY;
  if (status === NO_DATA && !paced) return out;

  out.eligible = true;
  // Before ZERO_CEILING_FROM a limit of zero was a free pass, whatever was logged; those days keep
  // what they showed.
  if (target <= 0 && day < ZERO_CEILING_FROM) { out.score = 1; return out; }

  // Nothing reported on a daily habit somebody undertook to report is a zero, in BOTH directions.
  //
  // The ceiling case is the one that bites and the tests caught it: no entry means nothing spent
  // means "under the limit" means the maximum bonus — so the best possible score for a vape habit
  // would have been to never open the app. The engine has already decided this is a MISS rather
  // than an outage; the scorer has to honour that instead of re-deriving it from a null.
  //
  // Paced habits are exempt from this because absence is already their subject: a week with no
  // workouts yet is behind pace, and a month before payday is still reachable.
  if (!paced && value === null && status === MISS) { out.score = 0; return out; }

  // A floor of zero is met by anything. (A limit of zero is not: it is a ceiling, below.)
  if (target <= 0 && habit.direction !== AT_MOST) { out.score = 1; return out; }

  const got = value === null ? 0 : value;

  if (habit.direction === AT_MOST) {
    // A ceiling. Below is better, and the bottom is where the bonus is.
    //
    //   over the limit   → 0, immediately and without partial credit. The limit is the point.
    //   exactly at it    → 1, a pass
    //   under it         → between 1 and the cap, in proportion to how far under
    //   nothing at all   → the full bonus
    //
    // A limit of zero is the end of a taper, and the same rule: any puff is over it, and none is
    // nothing at all, which the proportion cannot say (it would divide by zero).
    if (got > target) { out.score = 0; return out; }
    out.score = target > 0 ? 1 + (BONUS_CAP - 1) * (1 - got / target) : BONUS_CAP;
    return remember(memo, memoKey, out);
  }

  if (!paced) {
    // A daily floor: steps, sleep, a checkbox. Straight proportion, and over-delivery buys buffer.
    out.score = Math.min(BONUS_CAP, got / target);
    return remember(memo, memoKey, out);
  }

  // Monthly: one number, judged once, and every day of the month wears it.
  //
  // Not a pace. Money is a payday lump, not a daily drip, and a straight line parked it at zero
  // for the three weeks before anybody was paid. Not "unjudged until settled" either, which was
  // this branch's previous answer: it hid the category from the day until the month closed, so a
  // day read as five habits worth a hundred and the sixth looked like it never counted.
  //
  // Instead the month is judged on what has been logged in it, from its first day: nothing yet is
  // 0 of the share, and logging can only add. Because a habit's score is a fact about its PERIOD
  // (the memo key above), the answer is the same for every day of the month — so the moment the
  // amount is logged it colours the days before the log as well as the days after, which is what
  // a once-a-month input means. The month runs with the season (habit.monthStart), so "this
  // month" is the same stretch on the board and on the card.
  //
  // Proportional past the target, like a daily floor: saving the target is a pass, saving fifteen
  // per cent more is the full bonus. "Hit it, hold the maximum" stays a weekly rule, where the
  // maximum is what an early finish is being held AT.
  if (habit.period === PERIOD.MONTH) {
    out.expected = target;
    out.score = Math.min(BONUS_CAP, got / target);
    return remember(memo, memoKey, out);
  }

  // Finished the week early? Hold the maximum for the rest of it. Three workouts done by
  // Wednesday is three workouts, and being asked to keep proving it until Sunday would make an
  // early finish worth less than a late one.
  if (got >= target) { out.score = BONUS_CAP; return out; }

  // Linear pace in whole units, penalised from Monday. Deliberate: the week is a race you can
  // fall behind in, and being told so on Tuesday is the whole point of running one.
  const onPace = (by) => {
    const expected = expectedBy(habit, by, target);
    return { ...out, expected, score: expected <= 0 ? 1 : Math.min(BONUS_CAP, got / expected) };
  };
  remember(memo, memoKey, onPace);
  return onPace(paceDay);
}

/**
 * Every category, scored, for one person on one day.
 *
 * A category with nothing being asked of it is not in the result. That is what makes the day add
 * up to a hundred rather than to "a hundred minus whatever you do not happen to track".
 */
export function categoryScores(state, memberId, day, today = null, memo = null, clean = null, paceDay = day) {
  const buckets = new Map();

  for (const habit of state.habits.values()) {
    const scored = habitScore(state, habit, memberId, day, today, memo, !!clean && clean.has(habit.habitId), paceDay);
    const category = categoryFor(habit);
    if (!buckets.has(category)) buckets.set(category, { category, habits: [], score: 0, eligible: false });
    const bucket = buckets.get(category);
    bucket.habits.push({ habit, ...scored });
    if (scored.eligible) bucket.eligible = true;
  }

  for (const bucket of buckets.values()) {
    const live = bucket.habits.filter((h) => h.eligible);
    // Equal shares inside a category. Nobody sets these either: a dial on how much your own
    // easiest habit counts is the same exploit one level down.
    //
    // No cap needed here, and it is worth saying why rather than leaving a reassuring Math.min
    // that never fires. Every habit is already capped at BONUS_CAP, and the mean of numbers that
    // are each at most the cap is at most the cap. What actually stops the bonus crossing between
    // categories is that each category is scored alone and then weighted — a runaway step count
    // lifts Core Fitness to its ceiling and touches nothing else.
    bucket.score = live.length
      ? live.reduce((sum, h) => sum + h.score, 0) / live.length
      : 0;
  }

  return buckets;
}

/**
 * The day, out of 100.
 *
 * The renormalisation is the load-bearing line. Weights are shared out over the categories being
 * JUDGED, so somebody running two categories is measured out of a hundred exactly like somebody
 * running four — and a rest day moves weight around without ever handing out points for resting,
 * because the categories that remain still have to be earned.
 */
export function dayScore(state, memberId, day, today = null, memo = null, clean = null, paceDay = day) {
  // `clean`, a Set of habit ids, scores those daily habits as if logged clean on this day: nothing
  // against a limit, the target for a goal to reach. It is how Today can say what a log would make it.
  // `paceDay` is for the walks that bank their figures to pass: see bankedPaceDay.
  const buckets = categoryScores(state, memberId, day, today, memo, clean, paceDay);
  const live = [...buckets.values()].filter((b) => b.eligible);
  const total = live.reduce((sum, b) => sum + CATEGORY_WEIGHT[b.category], 0);

  const categories = CATEGORY_ORDER
    .filter((c) => buckets.has(c))
    .map((c) => {
      const bucket = buckets.get(c);
      const share = bucket.eligible && total > 0 ? (CATEGORY_WEIGHT[c] / total) * 100 : 0;
      return {
        category: c,
        eligible: bucket.eligible,
        score: bucket.score,
        share,
        // Capped at its share: the buffer works INSIDE a category, lifting a weak habit with a
        // strong sibling, and cannot spill out of one. Uncapped, a runaway step count would quietly
        // pay for a blown screen-time day and the four weights would be decorative — which is the
        // thing the categories exist to prevent.
        points: share * Math.min(1, bucket.score),
        // What the cap on the line above threw away, kept as a SEPARATE currency.
        //
        // The day still tops out at a hundred and always will — that invariant is what makes the
        // percentage mean anything. But the effort above the line is real, and discarding it left
        // somebody who had been perfect for a fortnight with no way to gain ground on somebody
        // ahead of them. So it is banked here instead of inflating the percentage: a second,
        // smaller number that answers "how much more than asked did you do".
        bonus: bucket.eligible && BONUS_CATEGORIES.has(c)
          ? share * (Math.min(BONUS_CAP, bucket.score) - Math.min(1, bucket.score))
          : 0,
        habits: bucket.habits,
      };
    });

  const raw = categories.reduce((sum, c) => sum + c.points, 0);
  const rawBonus = categories.reduce((sum, c) => sum + c.bonus, 0);

  // A week whose taper is being held earns no bonus AT ALL, on any habit.
  //
  // This is the price of the hold, and it is what stops holding from being a reward. Missing three
  // days of the vape pauses the ceiling coming down, which is easier than not missing them — so
  // without a cost the strongest play would be to miss three days a week for ever and keep the
  // opening allowance. The forfeit reaches across every category deliberately: a penalty confined
  // to the habit you were already failing is no penalty at all.
  const forfeited = total > 0 && bonusForfeited(state, memberId, day);
  const earnedBonus = total > 0 ? Math.round(rawBonus) : 0;

  return {
    day,
    // Capped at 100: the buffer is insurance against a shortfall somewhere else, not a way past
    // the ceiling. Uncapped, a day of nothing but overachievement would be worth more than a
    // perfect one, and "out of 100" would stop meaning anything.
    pct: total > 0 ? Math.round(Math.min(100, raw)) : null,
    // Never more than fifteen, and not by a clamp: the shares of the categories in play sum to a
    // hundred, each can exceed its ceiling by at most fifteen per cent, so the most this can reach
    // is fifteen — and less than that for anybody whose day is partly Rest, which earns none.
    bonus: forfeited ? 0 : earnedBonus,
    // Kept rather than discarded, so the forfeit can be EXPLAINED. A penalty nobody can see is
    // indistinguishable from a bug, and "you would have earned 12 this week" is the sentence that
    // turns it back into a reason to log tomorrow.
    bonusForfeited: forfeited,
    bonusWithheld: forfeited ? earnedBonus : 0,
    scored: total > 0,
    categories,
  };
}

/**
 * The same, averaged over a range — which is what a leaderboard is.
 *
 * Days nobody was asked about are skipped rather than counted as zero, so a week away does not
 * read as a week of failure. `days` says how many actually counted, because an average over two
 * days and an average over seven are not the same claim.
 */
export function scoreOver(state, memberId, from, to, addDaysFn, today = null) {
  const daily = [];
  for (let d = from; d <= to; d = addDaysFn(d, 1)) {
    const score = dayScore(state, memberId, d, today || to);
    if (score.scored) daily.push(score);
  }
  const pct = daily.length
    ? Math.round(daily.reduce((sum, d) => sum + d.pct, 0) / daily.length)
    : null;
  // AVERAGED, exactly like the percentage beside it, and that is the whole reason this is not a
  // sum. A week's pct is a mean of daily hundreds; a summed bonus would run to a hundred and five
  // over seven days and be worth more than the entire base score it was meant to garnish. Averaged,
  // a week reads as pct + bonus out of 115 — fifteen per cent more available for beating targets,
  // which is what the cap was always supposed to mean.
  const bonus = daily.length
    ? Math.round(daily.reduce((sum, d) => sum + d.bonus, 0) / daily.length)
    : 0;
  // What a hold cost over this range, on the same averaged scale as the bonus itself.
  const withheld = daily.length
    ? Math.round(daily.reduce((sum, d) => sum + d.bonusWithheld, 0) / daily.length)
    : 0;
  // The week as a TOTAL, which is what the board ranks on now.
  //
  // A league scores appearances. The average above is fair across unequal exposure — somebody
  // with five days that counted against somebody with seven — and it was chosen for that. What it
  // could not do is reward showing up: two perfect days outranked seven near-perfect ones, and a
  // watch that went quiet was a scoring advantage. Summing closes both, at a cost that is stated
  // rather than hidden: a day that earned nothing, for whatever reason, adds nothing.
  //
  // Each day is worth 100, so a week runs to 700. Bonus is NOT inside it: a day is worth exactly a
  // hundred, and the number everybody reads has to mean the number everybody agreed to. What
  // beating the targets earned is summed alongside as its own running figure — the same currency,
  // kept in a separate column, exactly as the day does with pct and bonus.
  //
  // Kept beside the average rather than replacing it, because "85 a day" is still the honest
  // answer to how the week is going, and "425 so far" is the answer to where you stand.
  const points = daily.reduce((sum, d) => sum + d.pct, 0);
  const bonusPoints = daily.reduce((sum, d) => sum + d.bonus, 0);
  return { pct, bonus, withheld, points, bonusPoints, days: daily.length, daily };
}

/**
 * The same week, with its lowest day left out.
 *
 * ---- What this is for ----
 *
 * Asked as "why isn't every day worth 100 points, so one bad day of non-tracking hurts less". The
 * arithmetic answer is that a sum and an average are the same number — six hundreds and a zero is
 * 600/700 and 85.7%, and calling it points does not dilute anything. But the question behind it is
 * real: one bad day costs a seventh of the week, and the fix for that is not a different unit, it
 * is not counting the day.
 *
 * So this computes it, and the app shows it as a comparison rather than applying it. What dropping
 * the worst day does to a week depends entirely on the SHAPE of that week, which a weekly average
 * hides: 85% might be seven days at 85, where dropping the worst changes nothing, or six at a
 * hundred and one at zero, where it changes everything. Nobody can answer it in the abstract,
 * including me, which is why it is drawn from real days rather than argued about.
 *
 * ---- Why it takes `daily` rather than re-deriving ----
 *
 * scoreOver already has the per-day scores in hand and throws them away. Walking the week a second
 * time to recover them would double the board's cost for a panel that is only a question.
 *
 * Returns null below two days: dropping the only day that counted leaves nothing to average, and
 * a week that is one day long has no worst day to speak of.
 */
export function withoutWorstDay(daily) {
  if (!daily || daily.length < 2) return null;
  let worst = 0;
  for (let i = 1; i < daily.length; i += 1) {
    if (daily[i].pct < daily[worst].pct) worst = i;
  }
  const kept = daily.filter((_, i) => i !== worst);
  return {
    pct: Math.round(kept.reduce((sum, d) => sum + d.pct, 0) / kept.length),
    dropped: { day: daily[worst].day, pct: daily[worst].pct },
    days: kept.length,
  };
}

/**
 * The same range, but for one category only — what the board's filter shows.
 *
 * Scored on the category's own terms rather than as a share of the day, because "how am I doing on
 * fitness" is a different question from "how much of my day did fitness earn me".
 */
export function categoryOver(state, memberId, from, to, category, addDaysFn) {
  let sum = 0;
  let days = 0;
  let points = 0, bonus = 0, offered = 0;
  for (let d = from; d <= to; d = addDaysFn(d, 1)) {
    // Through dayScore rather than the raw bucket, so the XP is the capped, renormalised figure
    // the day actually paid this category — the same number the Today hero shows as "31 of 47".
    const c = dayScore(state, memberId, d, to).categories.find((x) => x.category === category);
    if (!c || !c.eligible) continue;
    sum += Math.min(1, c.score);
    days += 1;
    points += c.points;
    bonus += c.bonus || 0;
    offered += c.share;
  }
  return {
    pct: days ? Math.round((sum / days) * 100) : null,
    days,
    // The category's XP this week, the bonus it earned, and the most it could have paid — so a
    // filtered row can say "260 of 282" the way the overall row says "581 of 700".
    points: Math.round(points),
    bonus: Math.round(bonus),
    offered: Math.round(offered),
  };
}

// ============================================================================
// Leaderboard
// ============================================================================

/**
 * Completion across every SCORED habit, for the window [from, to].
 *
 * ---- Where the number comes from ----
 *
 * Not from here. Ranking is the category engine's job — every day is worth exactly a hundred,
 * shared across Core Fitness, Discipline, Rest and Money, renormalised over whichever of those a
 * person is actually running that day. This function assembles the bookkeeping around it: days
 * hit, grace tokens spent, best streak, and how many days a sensor said nothing.
 *
 * It used to do the scoring too, by reducing each habit to its own completion ratio and combining
 * those with a per-habit weight the user could set from 0.5x to 10x. The first half of that was
 * right and survives inside the categories; the second half was a dial on your own scoreline in a
 * group of three, and is gone.
 *
 * Two further rules keep the crown and the clown fair rather than an accident of hardware:
 *
 *   - EXEMPT and NO_DATA periods leave the denominator entirely. You are measured on the periods
 *     you were actually asked to show up for, and where we could tell whether you did.
 *   - The period still RUNNING contributes partial progress rather than a verdict. Without it a
 *     monthly goal would contribute nothing to this week's board until the month closed, which is
 *     both useless and discouraging.
 */
/**
 * How the board settles a dead heat, once two rows are level on the numbers that are scored: the
 * longer on-goal streak first, then the name, so the order is identical on every device.
 *
 * Exported because THREE views rank people — the overall board, the category filter, and the "what
 * if" preview — and each broke ties its own way, so the same standings could read differently
 * depending where you looked. One tie-break, used by all of them.
 */
export function tieBreak(a, b) {
  if ((a.streak || 0) !== (b.streak || 0)) return (b.streak || 0) - (a.streak || 0);
  return (a.name || "").localeCompare(b.name || "");
}

/**
 * The board's ranking, in one place: most points, then the higher average, then [tieBreak]. A
 * member with no measurable period (pct null) sorts last, on their name among themselves.
 *
 * THE comparator — leaderboard() ranks with it and so does the category-filtered board, so a
 * filtered view can never order two tied people differently from the overall one (it used to,
 * because it re-sorted inline on points-then-pct alone and dropped the streak and name tie-breaks).
 */
export function rankCompare(a, b) {
  if (a.pct === null && b.pct === null) return (a.name || "").localeCompare(b.name || "");
  if (a.pct === null) return 1;
  if (b.pct === null) return -1;
  if (a.points !== b.points) return b.points - a.points;
  if (a.pct !== b.pct) return b.pct - a.pct;
  return tieBreak(a, b);
}

export function leaderboard(state, memberIds, from, to, today = to, addDaysFn = null) {
  const scored = [...state.habits.values()].filter((h) => h.scored);

  const rows = memberIds.map((memberId) => {
    let hits = 0, eligible = 0, noData = 0, spentTokens = 0, bestStreak = 0, streakHabit = null;
    const perHabit = [];

    for (const habit of scored) {
      const w = walk(state, habit.habitId, memberId, today, to);
      if (!w) continue;
      // The longest run going, and WHICH habit it is on — "🔥 9" beside a name read as nine
      // days of everything, and it was nine days of sleep.
      if (w.streak > bestStreak) { bestStreak = w.streak; streakHabit = habit.name; }

      const keys = periodsBetween(from, to, habit.period, habit.monthStart);
      const spent = w.spent.filter((k) => keys.includes(k)).length;
      spentTokens += spent;

      let scoreSum = 0, judged = 0, hHits = 0, hEligible = 0, hQuiet = 0, open = null;
      for (const key of keys) {
        const status = w.statuses.get(key);
        if (status === undefined || status === EXEMPT) continue; // before it existed, or excused
        if (status === NO_DATA) {
          // Silence is only silence once the period has CLOSED. A sensor that has said nothing
          // about the day still being played is early, not quiet — counting it had the board
          // saying "Steps silent 1 day" at seven in the morning, before the phone had synced
          // once, and telling the reader "nothing came through from your phone — those earned
          // nothing" about a week that was two days old. The open period falls through and is
          // scored on its progress so far, which is what it is.
          //
          // And a WEEKLY or monthly habit with nothing logged is behind pace, not unreported:
          // the scorer judges it either way (see habitScore, "paced habits are always judged"),
          // so a closed empty week is a miss here too, or the row would excuse what the total
          // has already charged for.
          if (key !== w.currentKey) {
            if (habit.period === PERIOD.DAY) { noData += 1; hQuiet += 1; continue; }
            eligible += 1;
            hEligible += 1;
            judged += 1;
            continue;
          }
        }

        if (key === w.currentKey) {
          const p = progressFor(state, habit, memberId, key);
          scoreSum += p;
          open = p;
        } else {
          scoreSum += status === HIT ? 1 : 0;
          if (status === HIT) { hits += 1; hHits += 1; }
          eligible += 1;
          hEligible += 1;
        }
        judged += 1;
      }

      if (judged > 0 || hQuiet > 0) {
        // The per-habit bookkeeping the "your week" sheet itemises: how many of this habit's
        // periods were met, how many went unreported, the period still open, the run, the
        // tokens. It is NOT what ranks anybody — see below — it is what "13 of 22 goals met"
        // was adding up without saying so.
        perHabit.push({
          habitId: habit.habitId, name: habit.name, icon: habit.icon, period: habit.period,
          ratio: judged ? scoreSum / judged : 0,
          hits: hHits, eligible: hEligible, quiet: hQuiet, open, streak: w.streak, spent,
        });
      }
    }

    const member = state.members.get(memberId);
    // The score itself comes from the category engine, which is the only thing that decides what a
    // day is worth. Everything above this line is the per-habit BOOKKEEPING the board displays —
    // days hit, tokens spent, streaks, and which sensors went quiet.
    const earned = scoreOver(state, memberId, from, to, addDaysFn || addDays, today);
    return {
      memberId,
      name: (member && member.name) || memberId,
      hits, eligible, noData, spentTokens, perHabit,
      streak: bestStreak,
      streakHabit,
      // Already computed by scoreOver and otherwise discarded. Carried so a caller asking a
      // what-if about this week does not have to walk it again.
      daily: earned.daily,
      pct: earned.pct,
      points: earned.points,
      bonusPoints: earned.bonusPoints,
      bonus: earned.bonus,
      bonusWithheld: earned.withheld,
      scoredDays: earned.days,
    };
  });

  // Rank on POINTS — the week's running total. Someone with no measurable days ranks last but is
  // never crowned.
  //
  // It ranked on the average, with days completed as a tie-break, and the tie-break only ever
  // fired on an exact tie: two perfect days at 100% beat seven days at 99%, because 100 is not 99.
  // A total settles that without a tie-break at all — 200 does not beat 693 — which is the
  // actuarial reason for it. The league reason is simpler: a league scores appearances.
  //
  // Then the average, then streak, then name — the full chain, and its single definition, live in
  // rankCompare so every view that ranks people agrees to the letter.
  const ranked = rows.slice().sort(rankCompare);
  ranked.forEach((r, i) => { r.rank = i + 1; });

  const measurable = ranked.filter((r) => r.pct !== null);
  const crown = measurable.length > 0 ? measurable[0] : null;

  // ---- There is no clown any more ----
  //
  // The bottom row wore a 🤡, and a fairness rule around it grew to some size: never for a field of
  // one, never when the bottom row had a silent sensor, never promoted upward to somebody who did
  // better. All of it correct, and all of it in service of telling one person, every day, with an
  // emoji, that they were last.
  //
  // Upward comparison motivates while the gap looks closeable and predicts dropout once it does
  // not — and the person it lands on is the one the group can least afford to lose. The board is
  // ranked; last place is visible without a costume. The crown stays, because being told you are
  // winning has no such cost.
  for (const r of ranked) {
    r.crown = !!crown && r.memberId === crown.memberId;
  }

  return ranked;
}

// ---------------------------------------------------------------------------
// Pricing the day's cards — so what the Today screen shows adds up to its own total
// ---------------------------------------------------------------------------

/** n whole numbers summing to `total`, as equal as whole numbers allow, the larger ones first. */
export function splitWhole(total, n) {
  if (n <= 0) return [];
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Real numbers rounded to whole ones that still sum to `total` — largest remainder.
 *
 * Rounding each category on its own put "47 of 47", "20 of 35" and "17 of 18" under a headline of
 * 83: three numbers that sum to 84, and "15 to go" and "1 to go" under "17 away". The card exists
 * to show a total broken into parts, and parts that do not add up to the total are the one thing
 * it must never show. So the whole parts are taken first, and what is left of the total goes one
 * each to the biggest fractional claims (ties by position, so the answer is the same on every
 * phone) — and the rounded headline is the sum of the rounded parts by construction.
 *
 * `caps` bounds each part from above: a category's points can never round past its share, or a
 * full category would read "47 of 46". A part that has hit its cap passes its turn; a total that
 * the floors already exceed is trimmed from the smallest fractional claims.
 */
export function apportion(values, total, caps = null) {
  const n = values.length;
  if (!n) return [];
  const cap = (i) => (caps && Number.isFinite(caps[i]) ? caps[i] : Infinity);
  const whole = values.map((v, i) => Math.min(cap(i), Math.max(0, Math.floor(v))));
  let left = Math.max(0, Math.round(total)) - whole.reduce((sum, w) => sum + w, 0);

  const byClaim = values
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);

  while (left > 0) {
    let moved = false;
    for (const { i } of byClaim) {
      if (left <= 0) break;
      if (whole[i] < cap(i)) { whole[i] += 1; left -= 1; moved = true; }
    }
    if (!moved) break;
  }
  while (left < 0) {
    let moved = false;
    for (const { i } of [...byClaim].reverse()) {
      if (left >= 0) break;
      if (whole[i] > 0) { whole[i] -= 1; left += 1; moved = true; }
    }
    if (!moved) break;
  }
  return whole;
}

/**
 * What each habit's card on Today is worth, and what it earned — priced off the SAME dayScore the
 * hero shows, so the cards can never total something other than the line above them.
 *
 * The share of the day a category is worth is split across its live habits by largest remainder:
 * 47 over two habits is not 24 + 24 = 48 under a heading that says 47. The rounded share divides
 * evenly and the leftover points go one each to the biggest fractional claims — here, simply in
 * order, which is enough for the sum to close. This is the invariant the whole screen exists to
 * protect ("numbers that add up"), and it was computed inline in the card, untested; a test now
 * pins that the prices sum to the category share.
 *
 * Returns a Map habitId → { worth, earned, bonus }.
 */
export function priceHabits(scored) {
  const out = new Map();
  for (const c of (scored && scored.categories) || []) {
    const live = c.habits.filter((h) => h.eligible);
    if (!live.length || !(c.share > 0)) continue;
    const worths = splitWhole(Math.round(c.share), live.length);
    live.forEach((h, i) => {
      const worth = worths[i];
      const score = Number.isFinite(h.score) ? h.score : 0;
      out.set(h.habit.habitId, {
        worth,
        earned: worth * Math.min(1, score),
        bonus: BONUS_CATEGORIES.has(c.category) ? worth * Math.max(0, Math.min(BONUS_CAP, score) - 1) : 0,
      });
    });
  }
  return out;
}
