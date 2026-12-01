// ui/me.js — Me (v2), drawn. Layer 0: how am I doing over the long run?
//
// One focal point, the level: your crest, the title, and how far the next level is at your pace.
// Then three numbers, the weekly line, your awards, and the runs still going. Each opens its own
// layer (the level, Your week, the Locked apps habit, the case, a habit). Everything it says comes
// from me.js and awardsv2.js (tested); this only draws.

import { el } from "../dom.js";
import { lifetime } from "../levels.js";
import { onGoalStreak } from "../summary.js";
import { awards } from "../awards.js";
import { factsAbout } from "../facts.js";
import { METRIC } from "../schema.js";
import { leaderboard } from "../score.js";
import { boardStart } from "../season.js";
import {
  sinceLine, recentPace, levelHead, weekTile, streakTile, phoneTile, perfectTile,
  weeklyPoints, weekChart, runsGoing, noticeLine,
} from "../me.js";
import { crestFor, heroAward, STREAK_MATERIALS } from "../awardsv2.js";
import { hueClass } from "../habitcolour.js";
import { medal } from "./medal.js";

const NS = "http://www.w3.org/2000/svg";

function icon(kind, size = 20) {
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, String(v));
  }
  const shapes = {
    chevron: [["polyline", { points: "9 18 15 12 9 6" }]],
    back: [["polyline", { points: "15 18 9 12 15 6" }]],
    gear: [["circle", { cx: 12, cy: 12, r: 3 }], ["path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" }]],
    menu: [["line", { x1: 4, y1: 7, x2: 20, y2: 7 }], ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }], ["line", { x1: 4, y1: 17, x2: 20, y2: 17 }]],
  }[kind] || [];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}

function s(tag, attrs = {}, text = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, String(v));
  if (text != null) node.textContent = text;
  return node;
}

/** Each part is computed on its own: one that fails costs its block, never the screen. */
function safe(fn, fallback = null) {
  try { return fn(); } catch (err) { console.warn("[me]", err); return fallback; }
}

export function meV2(ctx) {
  const { state, me, today } = ctx;
  const life = lifetime(state, me, today);
  const name = (state.members.get(me) || {}).name || "You";
  const head = levelHead(life, safe(() => recentPace(state, me, today), null));
  const streak = safe(() => onGoalStreak(state, me, today), 0);
  const tiles = [
    safe(() => weekTile(state, me, today)),
    streakTile(streak),
    safe(() => phoneTile(state, me, today)) || perfectTile(life),
  ].filter(Boolean);
  const phoneHabit = [...state.habits.values()].find((h) => h.metric === METRIC.SCREEN_MINUTES);
  const notice = safe(() => noticeLine(factsAbout(state, me, today)));
  const weeks = safe(() => weeklyPoints(state, me, today, { weeks: 12, since: life.since }), []);
  const runs = safe(() => runsGoing(state, me, today), []);
  const won = safe(() => awards(state, me, today), { major: [], earned: 0 });

  const myRow = () => {
    const rows = leaderboard(state, [...state.members.keys()], boardStart(state, today), today, today);
    return rows.find((r) => r.memberId === me) || null;
  };
  const tileAction = [
    () => { const r = safe(myRow); if (r && ctx.onWeekRow) ctx.onWeekRow(r); },
    () => ctx.onAwards && ctx.onAwards(),
    () => (phoneHabit && ctx.onHabitDetail ? ctx.onHabitDetail(phoneHabit.habitId) : ctx.onLevel && ctx.onLevel()),
  ];

  return el("div.v2-me",
    el("header.v2-top",
      // Inside Pause, Me is reached from the menu until 7.9 gives it the shell's Insights tab, so
      // it needs its own way back.
      ctx.embedded && ctx.onTab && !ctx.meIsTab
        ? el("button.v2-top-back", { type: "button", onclick: () => ctx.onTab("today"), "aria-label": "Back to Today" }, icon("back", 24))
        : null,
      el("div.v2-top-text",
        el("h1.v2-top-title", "Me"),
        el("p.v2-top-sub", sinceLine(name, life.since, today))),
      // Inside Pause, the gear opens the app's own Settings (7.9): Pause, notifications, group.
      ctx.embedded && ctx.onOpenSettings
        ? el("button.v2-top-menu", { type: "button", onclick: () => ctx.onOpenSettings(), "aria-label": "Settings" }, icon("gear", 20))
        : null,
      el("button.v2-top-menu", { type: "button", onclick: () => ctx.onOpenHabits(), "aria-label": "Menu" }, icon("menu", 22)),
    ),

    // ---- the focal point: the level ----
    el("button.v2-me-level", {
      type: "button", onclick: () => ctx.onLevel && ctx.onLevel(),
      "aria-label": head.title + ". " + head.sub,
    },
      medal(crestFor(life.level), { size: 76, number: life.level }),
      el("span.v2-me-level-text",
        el("b.v2-me-level-title", head.title),
        el("span.v2-me-level-sub", head.sub),
        el("span.v2-me-meter", { "aria-hidden": "true" },
          el("i.v2-me-meter-fill", { style: "width:" + head.pct + "%" }),
          head.tip ? el("i.v2-me-meter-tip", { style: "left:" + head.pct + "%;width:" + head.tip + "%" }) : null)),
    ),

    // ---- three numbers ----
    el("div.v2-kpis", tiles.map((t, i) => el("button.v2-kpi", {
      type: "button", onclick: tileAction[i], "aria-label": t.label + ": " + t.value + ", " + t.sub,
    },
      el("span.v2-kpi-label", t.label),
      // "1h 33m" does not fit a third of a phone at display size; long values step down a size.
      el("b.v2-kpi-value" + (t.value.length > 4 ? ".is-long" : ""), t.value),
      el("span.v2-kpi-sub", t.sub)))),

    notice
      ? el("p.v2-me-notice", el("b", notice.title + ". "), notice.text)
      : null,

    weeklySection(weeks),
    awardsRow(ctx, won.major, won.earned, streak),
    runsSection(ctx, runs),
  );
}

/** "Weekly points": a line with a faint area, the end labelled, a tap on any week reads it out. */
function weeklySection(weeks) {
  const W = 350;
  const H = 120;
  const chart = weekChart(weeks, { width: W, height: H });
  if (!chart) {
    return el("section.v2-me-sec",
      el("div.v2-sec-head", el("b", "Weekly points")),
      el("p.v2-me-empty", "Your line starts after your first full week."));
  }
  const readout = el("span.v2-me-readout");
  const svg = s("svg", { viewBox: "0 0 " + W + " " + (H + 24), class: "v2-me-chart", role: "img",
    "aria-label": "Weekly points, " + chart.weeks.length + " weeks, last week " + chart.end.label });
  for (const t of chart.ticks) {
    svg.append(s("line", { x1: 34, x2: W, y1: t.y, y2: t.y, class: t.value === 0 ? "v2-me-base" : "v2-me-grid" }));
    svg.append(s("text", { x: 28, y: t.y, "text-anchor": "end", "dominant-baseline": "central", class: "v2-me-tick" }, t.label));
  }
  const line = chart.points.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" ");
  const first = chart.points[0];
  const last = chart.points[chart.points.length - 1];
  svg.append(s("path", { d: line + " L " + last[0] + " " + H + " L " + first[0] + " " + H + " Z", class: "v2-me-area" }));
  svg.append(s("path", { d: line, class: "v2-me-line" }));
  const pick = s("circle", { r: 5, cx: chart.end.x, cy: chart.end.y, class: "v2-me-dot" });
  svg.append(pick);
  const endLabel = s("text", { x: chart.end.x - 10, y: chart.end.y - 14, "text-anchor": "end", class: "v2-me-end" }, chart.end.label);
  svg.append(endLabel);
  svg.append(s("text", { x: first[0], y: H + 18, class: "v2-me-tick" }, chart.xStart));
  svg.append(s("text", { x: W, y: H + 18, "text-anchor": "end", class: "v2-me-tick" }, chart.xEnd));

  const show = (w) => {
    pick.setAttribute("cx", String(w.x));
    pick.setAttribute("cy", String(w.y));
    readout.textContent = w.name + " · " + w.points;
  };
  // Hit targets: a full-height column per week, wider than the mark.
  const step = chart.weeks.length > 1 ? chart.weeks[1].x - chart.weeks[0].x : W;
  for (const w of chart.weeks) {
    const hit = s("rect", { x: w.x - step / 2, y: 0, width: step, height: H + 24, class: "v2-me-hit" });
    hit.addEventListener("pointerdown", () => show(w));
    hit.addEventListener("pointerenter", () => show(w));
    svg.append(hit);
  }
  show(chart.weeks[chart.weeks.length - 1]);

  return el("section.v2-me-sec",
    el("div.v2-sec-head", el("b", "Weekly points"), el("span", "Last " + chart.weeks.length + " weeks")),
    readout,
    svg);
}

/** Awards: the four streak medals in a strip, the held one struck, and the way into the case. */
function awardsRow(ctx, major, won, streak) {
  if (!major.length) return null;
  const hero = heroAward(major, streak);
  return el("section.v2-me-sec",
    el("div.v2-sec-head", el("b", "Awards")),
    el("button.v2-me-awards", { type: "button", onclick: () => ctx.onAwards && ctx.onAwards() },
      el("span.v2-me-awards-strip", major.map((t, i) => medal(t.times > 0 ? STREAK_MATERIALS[i] : null, { size: 34 }))),
      el("span.v2-me-awards-text",
        el("b", (hero.material ? hero.title + " held · " : "") + (won ? won + " won" : "None won yet")),
        el("span", hero.progress ? hero.progress.text : "Every streak medal won")),
      el("span.v2-me-go", icon("chevron", 18))),
  );
}

/** The runs still going, longest first, one row per habit in its own colour. */
function runsSection(ctx, runs) {
  return el("section.v2-me-sec",
    el("div.v2-sec-head", el("b", "Runs going")),
    runs.length
      ? el("div.v2-me-runs", runs.map((r) => el("button.v2-me-run." + hueClass(r.hue), {
          type: "button", onclick: () => ctx.onHabitDetail && ctx.onHabitDetail(r.habitId),
        },
          el("i.v2-me-run-dot", { "aria-hidden": "true" }),
          el("span.v2-me-run-name", r.name),
          el("b.v2-me-run-len", r.text))))
      : el("p.v2-me-empty", "No runs going yet. One day on goal starts one."),
  );
}
