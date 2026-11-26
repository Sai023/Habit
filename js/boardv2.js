// boardv2.js — the v2 Board, decided as data.
//
// Layer 0 answers one question: who is winning this week, and can it still change? Each person is a
// lane: the points they have, and a faint reach to what they could still have by Sunday night, with
// one mark at the leader's points across every lane. Whether somebody can still catch the leader is
// read straight off the picture (does their reach pass the mark?), and the headline says it in words.
//
// Tapping a person opens You vs them: each habit you both track, both rates, as a dumbbell. Rates,
// never values, so nothing a person's sharing setting hides is shown.
//
// Pure and tested; ui/boardv2.js only draws. Ranking is score.js's leaderboard, unchanged: this is
// the picture of the same board, not a second opinion about it.

import { leaderboard, dayScore } from "./score.js";
import { boardStart } from "./season.js";
import { addDays, daysBetween, isoDayOfWeek } from "./habits.js";
import { ordinal } from "./ui/format.js";
import { headToHead } from "./race.js";

/** The ISO week number of a day key (weeks start Monday; week 1 holds the year's first Thursday). */
export function isoWeek(day) {
  const [y, m, d] = String(day).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}

/** "Week 48 · ends Sunday", or "ends tonight" on the Sunday. Short: it shares a row with the season chip. */
export function boardSub(today) {
  return "Week " + isoWeek(today) + " · " + (isoDayOfWeek(today) === 7 ? "ends tonight" : "ends Sunday");
}

/**
 * The week as lanes. The scale is a perfect week in this board's window (100 a day from the week's
 * start, or the season's if it began mid-week, to Sunday), so a full lane means a perfect week.
 *
 * "Still possible" is each person's own: what is left of today for them (100 less what today has
 * already earned them) plus 100 for every day after today, capped at the scale. A flat "300 in play
 * for everyone" would tell the person who has banked 90 today the same as the one who has banked 10.
 */
export function raceBoard(state, me, today, { rows = null } = {}) {
  const members = [...state.members.keys()];
  const from = boardStart(state, today);
  const ranked = rows || leaderboard(state, members, from, today, today);
  const after = 7 - isoDayOfWeek(today);
  const sunday = addDays(today, after);
  const scale = 100 * Math.max(1, daysBetween(from, sunday) + 1);

  const lanes = ranked.map((r) => {
    let todayPts = 0;
    try { todayPts = Math.round(dayScore(state, r.memberId, today, today).pct || 0); } catch { todayPts = 0; }
    const points = Math.round(r.points || 0);
    const possible = Math.min(scale, points + Math.max(0, 100 - todayPts) + 100 * after);
    return {
      memberId: r.memberId,
      name: r.name,
      isMe: r.memberId === me,
      rank: r.rank,
      points,
      bonus: Math.round(r.bonusPoints || 0),
      possible,
      played: r.pct != null,
      row: r,
    };
  });
  const lead = lanes.length ? lanes[0].points : 0;
  for (const l of lanes) {
    l.fill = Math.min(1, l.points / scale);
    l.reach = Math.min(1, l.possible / scale);
    l.canCatch = l.possible >= lead;
  }
  return { scale, lead, leadAt: Math.min(1, lead / scale), lanes, daysLeft: after + 1 };
}

/**
 * The headline and the line under it. Leading, by how much and whether anyone can still pass you;
 * behind, by how much and whether first is still within reach; level; or the week not yet begun.
 */
export function raceTitle(board, me) {
  const lanes = board.lanes;
  const mine = lanes.find((l) => l.memberId === me);
  const days = board.daysLeft <= 1 ? "Last day" : board.daysLeft + " days left";
  if (!mine) return { title: "This week", sub: days };
  const more = mine.possible - mine.points;
  const still = days + " · up to " + more + " more for you";
  if (lanes.length < 2) return { title: "Your week", sub: still };
  if (lanes.every((l) => l.points === 0)) return { title: "Everyone starts level", sub: still };

  if (mine.rank === 1) {
    const second = lanes[1];
    const by = mine.points - second.points;
    const title = by === 0 ? "Level with " + second.name : "You lead by " + by;
    const threat = lanes.slice(1).some((l) => l.possible > mine.points);
    return { title, sub: days + " · " + (threat ? second.name + " can still pass you" : "nobody can pass you this week") };
  }
  const leader = lanes[0];
  const behind = leader.points - mine.points;
  const title = behind === 0
    ? "Level with " + leader.name
    : "You’re " + ordinal(mine.rank) + ", " + behind + " behind " + leader.name;
  return { title, sub: days + " · " + (mine.canCatch ? "first is still within reach" : "first is out of reach this week") };
}

/**
 * A status line for the reader's own lane, only when something is wrong: goals this week where the
 * phone sent nothing, which earned nothing. The fix is one tap away (the existing sync help).
 */
export function silentNote(board) {
  const mine = board.lanes.find((l) => l.isMe);
  const n = mine && mine.row ? mine.row.noData || 0 : 0;
  if (!(n > 0)) return null;
  return { title: "Nothing came through from your phone", sub: "on " + n + (n === 1 ? " goal" : " goals") + " this week, so those earned nothing." };
}

/** The week sheet's line: "Week 48 · 315 so far · 79 a day", with bonus when there is some. */
export function weekSub(row, today) {
  const parts = ["Week " + isoWeek(today)];
  if (row.pct == null) parts.push("nothing scored yet");
  else {
    parts.push(Math.round(row.points || 0) + " so far" + (row.bonusPoints ? " +" + Math.round(row.bonusPoints) : ""));
    parts.push(row.pct + " a day");
  }
  return parts.join(" · ");
}

/**
 * You against one other person: each habit you both track, as two rates on a 0–100 line, with
 * where each of you is ahead said in words underneath. Rates are clamped at 100: past the goal is
 * bonus, which this compares nowhere.
 */
export function versus(mineRow, theirRow) {
  const h = headToHead(mineRow, theirRow);
  const pct = (x) => Math.max(0, Math.min(100, Math.round((x || 0) * 100)));
  const name = (theirRow && theirRow.name) || "them";
  const gap = h.gap;
  return {
    title: "You vs " + name,
    sub: "This week · " + (gap > 0 ? "you lead by " + gap : gap < 0 ? "you’re " + -gap + " behind" : "level on points"),
    pairs: h.pairs.map((p) => ({ habitId: p.habitId, name: p.name, mine: pct(p.mine), theirs: pct(p.theirs) })),
    aheadOn: h.aheadOn,
    behindOn: h.behindOn,
    them: name,
  };
}
