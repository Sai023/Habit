// race.js — the Board's week as a race, decided as data.
//
// The v2 Board answers three questions at a glance: who is winning, by how much, and can I still
// catch them? A lane per person carries their points and the most they could still reach before the
// week closes, so "still anyone's week" is something you can see rather than be told. And a tap on
// a person compares the two of you habit by habit.
//
// Built on leaderboard() rows, which already rank by rankCompare and carry each habit's hit rate,
// so the race can never order people differently from the board's own ranking. Pure.

import { isoDayOfWeek } from "./habits.js";

/** Days of the ISO week still to come after [today], Monday to Sunday: 0 on a Sunday. */
export function daysAfter(today) {
  return 7 - isoDayOfWeek(today);
}

/**
 * Lanes from leaderboard rows. [daysLeft] is how many whole days are still to be played whose
 * points are not in `points` yet; each is worth [perDay].
 */
export function raceLanes(rows, { daysLeft, perDay = 100 }) {
  const inPlay = Math.max(0, daysLeft || 0) * perDay;
  const sorted = (rows || []).slice().sort((a, b) => (a.rank || 0) - (b.rank || 0));
  const lead = sorted.length ? Math.round(sorted[0].points || 0) : 0;
  const lanes = sorted.map((r, i) => {
    const points = Math.round(r.points || 0);
    return {
      memberId: r.memberId,
      name: r.name,
      rank: i + 1,
      points,
      behind: lead - points,
      reachable: points + inPlay,
      canCatch: points + inPlay >= lead,
    };
  });
  return { inPlay, lead, lanes };
}

/**
 * The Board's headline for [me]: leading, and by how much over whom; or where you stand, how far
 * behind the leader and the next person up, and whether the leader is still catchable.
 */
export function raceHeadline(race, me) {
  const lanes = race.lanes;
  const mine = lanes.find((l) => l.memberId === me);
  if (!mine) return null;
  if (mine.rank === 1) {
    const second = lanes[1];
    return { leading: true, by: second ? mine.points - second.points : 0, chaser: second ? second.name : null, inPlay: race.inPlay };
  }
  const leader = lanes[0];
  const above = lanes[mine.rank - 2];
  return {
    leading: false,
    rank: mine.rank,
    leader: leader.name,
    behindLeader: leader.points - mine.points,
    nextUp: above.name,
    toNext: above.points - mine.points,
    canCatch: mine.canCatch,
    inPlay: race.inPlay,
  };
}

/** Closer than this, two hit rates are the same: neither of you is ahead on that habit. */
export const SAME_RATE = 0.05;

/**
 * You against one other person, habit by habit, from two leaderboard rows: each habit you both
 * track, both hit rates, and where each of you is ahead. Hit rates only, never values, so it shows
 * nothing a person's sharing setting hides.
 */
export function headToHead(mine, theirs) {
  const other = new Map(((theirs && theirs.perHabit) || []).map((h) => [h.habitId, h]));
  const pairs = ((mine && mine.perHabit) || [])
    .filter((h) => other.has(h.habitId))
    .map((h) => {
      const o = other.get(h.habitId);
      return { habitId: h.habitId, name: h.name, mine: h.ratio, theirs: o.ratio, diff: h.ratio - o.ratio };
    });
  return {
    pairs,
    aheadOn: pairs.filter((p) => p.diff > SAME_RATE).map((p) => p.name),
    behindOn: pairs.filter((p) => p.diff < -SAME_RATE).map((p) => p.name),
    gap: Math.round(((mine && mine.points) || 0) - ((theirs && theirs.points) || 0)),
  };
}
