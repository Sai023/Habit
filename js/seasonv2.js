// seasonv2.js — the v2 Season sheet, decided as data.
//
// Opened from the Season chip on the Board: the season being played (its dates, its time left, its
// table), the same people ranked all time, every season the group has run with who won it, and how
// seasons are scheduled. Everything comes off season.js and levels.js, which already derive it from
// the log; this only shapes it for the sheet. Pure and tested.

import { seasonHistory, seasonTally, seasonProgress, seasonSchedule } from "./season.js";
import { lifetime } from "./levels.js";
import { ordinal, seasonLeft } from "./ui/format.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "20 Nov", the same on every phone. */
export function shortDay(day) {
  const [, m, d] = String(day).split("-").map(Number);
  return d + " " + MONTHS[m - 1];
}

/** The sheet's title and line: "Season 4" and "20 Nov – 19 Dec · 3 weeks left". */
export function seasonHead(where) {
  if (!where || !where.index) return { title: "Seasons", sub: "No season is running yet." };
  const span = shortDay(where.start) + " – " + (where.end ? shortDay(where.end) : "no end");
  return { title: "Season " + where.index, sub: where.end ? span + " · " + seasonLeft(where) : span };
}

/** The running season's table: rank, name, weeks won, points, and days played under the name. */
export function seasonTable(state, me, today) {
  const members = [...state.members.keys()];
  const { rows, weeks, days } = seasonTally(state, members, today);
  return {
    days,
    weeks,
    rows: rows.map((r) => ({
      memberId: r.memberId,
      rank: r.rank,
      name: r.memberId === me ? "You" : r.name,
      isMe: r.memberId === me,
      crowns: r.crowns || 0,
      points: r.points,
      sub: r.days + " of " + days + (days === 1 ? " day" : " days") + " played",
    })),
  };
}

/**
 * All time: everyone ranked on the points they have ever banked (the same lifetime total their
 * level is made of), so a season reset never wipes the long game. Ties settle by name, so every
 * phone shows the same order.
 */
export function allTimeTable(state, me, today) {
  const rows = [...state.members.keys()].map((memberId) => {
    const life = lifetime(state, memberId, today);
    const member = state.members.get(memberId) || {};
    return {
      memberId,
      name: memberId === me ? "You" : (member.name || "Someone"),
      isMe: memberId === me,
      points: Math.round(life.banked || 0),
      sub: "Level " + life.level + " · " + life.title,
    };
  });
  rows.sort((a, b) => (b.points - a.points) || String(a.name).localeCompare(String(b.name)));
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/**
 * Every season, newest first, with what became of it: running, next, replaced before it finished,
 * or finished and won by somebody (read off its own table, worked out now from the log).
 */
export function seasonsList(state, me, today) {
  const members = [...state.members.keys()];
  return seasonHistory(state, today).map((s) => {
    let status = s.pending ? "Next" : s.current ? "Running" : s.superseded ? "Replaced" : "Finished";
    if (status === "Finished") {
      const { rows, days } = seasonTally(state, members, today, { from: s.from, to: s.to });
      if (days && rows.length) status = "Won by " + (rows[0].memberId === me ? "you" : rows[0].name);
    }
    return {
      index: s.index,
      title: "Season " + s.index,
      dates: shortDay(s.from) + " – " + (s.to ? shortDay(s.to) : "no end"),
      status,
      current: !!s.current,
    };
  });
}

/** How seasons come round, in one line. */
export function scheduleText(state) {
  const rule = seasonSchedule(state);
  return rule ? "A new season every month from the " + ordinal(rule.every) : "Seasons start by hand";
}

/** Everything the sheet needs, in one call. */
export function seasonSheetModel(state, me, today) {
  return {
    head: seasonHead(seasonProgress(state, today)),
    season: seasonTable(state, me, today),
    allTime: allTimeTable(state, me, today),
    seasons: seasonsList(state, me, today),
    schedule: scheduleText(state),
  };
}
