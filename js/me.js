// me.js — everything Me (v2) says, decided here so it can be tested; ui/me.js only draws it.
//
// Me answers "how am I doing over the long run?" — the question Today (this day) and the Board
// (this week) leave open. One focal point: the level. Then three numbers, the weekly line, and the
// runs still going. Nothing here invents a figure: the level is levels.js, the week is the same
// scoreOver the Board ranks on, the streak is the one all-habits streak, the runs are walk().

import { addDays, daysBetween, isoDayOfWeek, isTracking, walk, valueOn } from "./habits.js";
import { scoreOver, dayScore, categoryFor } from "./score.js";
import { habitHues } from "./habitcolour.js";
import { LEVEL_MAX } from "./levels.js";
import { boardStart } from "./season.js";
import { METRIC, PERIOD } from "./schema.js";
import { value as fmtValue } from "./ui/format.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Small counts read as words ("about three days"); larger ones stay digits. */
export function spell(n) {
  return n >= 0 && n <= 10 ? WORDS[n] : n.toLocaleString();
}

const monthOf = (day) => MONTHS[Number(day.slice(5, 7)) - 1];
const shortMonth = (day) => monthOf(day).slice(0, 3);

/** "September", or "September 2025" once it is not this year. */
export function sinceMonth(since, today) {
  return monthOf(since) + (since.slice(0, 4) === today.slice(0, 4) ? "" : " " + since.slice(0, 4));
}

/** "Sam · playing since September" (with the year once it is not this one). */
export function sinceLine(name, since, today) {
  const who = name || "You";
  if (!since) return who;
  if (daysBetween(since, today) < 7) return who + " · joined this week";
  return who + " · playing since " + sinceMonth(since, today);
}

/** "20 Sep": one way of writing a day across Me and its layers. */
export function shortDate(day) {
  return Number(day.slice(8, 10)) + " " + shortMonth(day);
}

/**
 * The average a closed day has been worth lately (score plus bonus, which is what XP is), over the
 * last [days] days that were scored. Null before there is one. It turns "240 to go" into a time.
 */
export function recentPace(state, me, today, days = 14) {
  const memo = new Map();
  let sum = 0;
  let n = 0;
  for (let i = 1; i <= days; i += 1) {
    const d = addDays(today, -i);
    const s = dayScore(state, me, d, today, memo);
    if (!s.scored) continue;
    sum += s.pct + s.bonus;
    n += 1;
  }
  return n ? sum / n : null;
}

/**
 * The level block's words. "Level 17 · Regular", then the distance to the next one, put as days
 * at this person's own recent pace rather than at an invented "good day".
 *
 * `tip` is today's provisional XP as a share of this level — drawn faint on the meter, because a
 * day banks at midnight (see levels.js) and must not look counted before it is.
 */
export function levelHead(life, pace) {
  const title = "Level " + life.level + " · " + life.title;
  if (life.max || life.level >= LEVEL_MAX) {
    return { title, sub: "Legend. The top of the ladder.", pct: 100, tip: 0 };
  }
  let sub = life.need.toLocaleString() + (life.need === 1 ? " point" : " points") + " to Level " + (life.level + 1);
  if (pace > 0) {
    const days = Math.max(1, Math.ceil(life.need / pace));
    sub += days === 1 ? ", about a day at your pace" : ", about " + spell(days) + " days at your pace";
  }
  const span = life.span || 1;
  const tip = Math.max(0, Math.min(1 - life.into / span, (life.today || 0) / span));
  return { title, sub, pct: life.pct, tip: Math.round(tip * 100) };
}

/** Points in a window, the way the Board counts them (score only; bonus is shown apart). */
function pointsOver(state, me, from, to, today) {
  if (to < from) return 0;
  return Math.round(scoreOver(state, me, from, to, addDays, today).points || 0);
}

/**
 * This week's points, and how that compares with last week by the same day.
 *
 * Same-day, not against last week's total: on a Wednesday, a whole last week always looks bigger,
 * and "behind" would be a fact about the calendar rather than about you. On a Monday there is
 * nothing fair to compare yet, so it states last week's total instead.
 */
export function weekTile(state, me, today) {
  const from = boardStart(state, today);
  const value = pointsOver(state, me, from, today, today);
  const lastFrom = addDays(from, -7);
  const lastSame = pointsOver(state, me, lastFrom, addDays(today, -7), today);
  let sub;
  if (isoDayOfWeek(today) === 1) {
    const monday = addDays(today, -7);
    sub = "last week " + pointsOver(state, me, monday, addDays(monday, 6), today);
  } else if (value === lastSame) sub = "same as last week";
  else sub = (value > lastSame ? "↑ " : "↓ ") + Math.abs(value - lastSame) + " on last week";
  return { label: "This week", value: String(value), sub };
}

/** The all-habits streak: the one headline streak (Phase 0 kept it). */
export function streakTile(streak) {
  return { label: "On goal", value: String(streak || 0), sub: streak === 1 ? "day running" : "days running" };
}

/**
 * Screen time a day, this month against last, from the Locked apps habit. Null without one.
 *
 * Calendar months because that is how people remember ("better than October"). Only closed days
 * with a reading count. Early in a month, under three such days, it states last month on its own
 * rather than comparing a weekend with a month.
 */
export function phoneTile(state, me, today) {
  const habit = [...state.habits.values()].find((h) =>
    h.metric === METRIC.SCREEN_MINUTES && (h.period || PERIOD.DAY) === PERIOD.DAY && isTracking(state, h, me, today));
  if (!habit) return null;
  const avg = (from, to) => {
    let sum = 0;
    let n = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const v = valueOn(state, habit, me, d);
      if (v == null) continue;
      sum += v;
      n += 1;
    }
    return n ? { avg: sum / n, n } : null;
  };
  const yesterday = addDays(today, -1);
  const monthStart = today.slice(0, 8) + "01";
  const lastStart = addDays(monthStart, -1).slice(0, 8) + "01";
  const prevStart = addDays(lastStart, -1).slice(0, 8) + "01";
  const thisMonth = monthStart <= yesterday ? avg(monthStart, yesterday) : null;
  const lastMonth = avg(lastStart, addDays(monthStart, -1));
  const prevMonth = avg(prevStart, addDays(lastStart, -1));

  const [cur, before, beforeDay] = thisMonth && (thisMonth.n >= 3 || !lastMonth)
    ? [thisMonth, lastMonth, lastStart]
    : [lastMonth, prevMonth, prevStart];
  if (!cur) return null;
  const label = "Phone a day";
  const value = fmtValue(METRIC.SCREEN_MINUTES, cur.avg);
  const curName = cur === thisMonth ? null : shortMonth(lastStart);
  if (!before) return { label, value, sub: curName ? "in " + curName : "this month" };
  const delta = Math.round(cur.avg) - Math.round(before.avg);
  const vs = shortMonth(beforeDay);
  const lead = curName ? curName + " · " : "";
  if (delta === 0) return { label, value, sub: lead + "same as " + vs };
  return { label, value, sub: lead + (delta < 0 ? "↓ " : "↑ ") + fmtValue(METRIC.SCREEN_MINUTES, Math.abs(delta)) + " on " + vs };
}

/** The third tile when there is no screen-time habit: days worth a full hundred. */
export function perfectTile(life) {
  return { label: "100% days", value: String(life.perfectDays || 0), sub: life.since ? "since " + shortMonth(life.since) : "so far" };
}

/**
 * Points per complete week, oldest first, at most [weeks] of them. Whole weeks only, at both ends:
 * the week running now and the week somebody joined part-way through are both left out, because a
 * part-week drawn on a line of whole ones is the one point that always looks like a collapse.
 */
export function weeklyPoints(state, me, today, { weeks = 12, since = null } = {}) {
  const thisMonday = addDays(today, -(isoDayOfWeek(today) - 1));
  const out = [];
  for (let i = weeks; i >= 1; i -= 1) {
    const monday = addDays(thisMonday, -7 * i);
    if (since && monday < since) continue;
    out.push({ monday, points: pointsOver(state, me, monday, addDays(monday, 6), today) });
  }
  return out;
}

/** "Week of 3 Nov". */
export function weekName(monday) {
  return "Week of " + Number(monday.slice(8, 10)) + " " + shortMonth(monday);
}

/**
 * The weekly line, laid out: a zero baseline (the area under it would lie otherwise), a clean top,
 * gridlines at half and full, the end value labelled, first and last week named on the axis.
 * Null under two weeks: one point is not a line.
 */
export function weekChart(list, { width, height, left = 34, pad = 6 }) {
  if (!list || list.length < 2) return null;
  const peak = Math.max(...list.map((w) => w.points), 1);
  const max = niceTop(peak);
  const plotW = width - left - pad * 2;
  const step = plotW / (list.length - 1);
  const y = (v) => Math.round((height - (v / max) * height) * 100) / 100;
  const points = list.map((w, i) => [Math.round((left + pad + i * step) * 100) / 100, y(w.points)]);
  const last = list[list.length - 1];
  return {
    max,
    points,
    ticks: [0, max / 2, max].map((v) => ({ value: v, y: y(v), label: v.toLocaleString() })),
    end: { x: points[points.length - 1][0], y: points[points.length - 1][1], label: String(last.points) },
    xStart: shortMonth(list[0].monday),
    xEnd: "Last week",
    weeks: list.map((w, i) => ({ ...w, x: points[i][0], y: points[i][1], name: weekName(w.monday) })),
  };
}

/** A clean axis top: 1, 2, 2.5 or 5 times a power of ten, at or above n. */
function niceTop(n) {
  const p = Math.pow(10, Math.floor(Math.log10(n)));
  for (const m of [1, 2, 2.5, 5, 10]) if (n <= m * p) return m * p;
  return 10 * p;
}

const UNIT = { day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"] };
/** "76 days", "4 weeks", "1 month". */
export function runText(n, period = "day") {
  const [one, many] = UNIT[period] || UNIT.day;
  return n + " " + (n === 1 ? one : many);
}

/** Every habit's own run still alive, longest first. Off ones (opted out) are not yours to show. */
export function runsGoing(state, me, today) {
  const out = [];
  const hues = habitHues(state);
  for (const habit of state.habits.values()) {
    if (!isTracking(state, habit, me, today)) continue;
    let w = null;
    try { w = walk(state, habit.habitId, me, today); } catch { w = null; }
    if (!w || !(w.streak > 0)) continue;
    out.push({
      habitId: habit.habitId,
      name: habit.name || "Habit",
      category: categoryFor(habit),
      hue: hues.get(habit.habitId),
      run: w.streak,
      text: runText(w.streak, habit.period),
    });
  }
  return out.sort((a, b) => b.run - a.run || a.name.localeCompare(b.name));
}

/**
 * The one coaching line Me keeps: the weekly pattern ("Worth noticing", or else "A day to watch").
 * The per-habit lines live in each habit's layer now. [facts] is factsAbout's list.
 */
export function noticeLine(facts) {
  const list = facts || [];
  const pick = list.find((f) => f.title === "Worth noticing") || list.find((f) => f.title === "A day to watch");
  return pick ? { title: pick.title, text: pick.text } : null;
}
