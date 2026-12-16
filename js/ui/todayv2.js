// ui/todayv2.js — the v2 Today, drawn. Layer 0: how is my day going, at a glance.
//
// One focal point (the day dial), one action under it, and a plain row per habit. Everything else
// is one tap down: the dial opens the score sheet, a row opens its habit, Log opens the log sheet.
// Lines above the dial appear only when something is wrong (Pause off, sync stopped) or while a trip
// runs. Thin by design: every decision is dayview.js or todayv2.js, both tested; this only draws.

import { el } from "../dom.js";
import { dayView } from "../dayview.js";
import { dialSegments, arcPath, polar } from "../geometry.js";
import { hueClass } from "../habitcolour.js";
import { lifetime } from "../levels.js";
import { levelMark } from "./levelmark.js";
import { settingsButton } from "./settingsbutton.js";
import { orderHabits, idsOf, moveTo, shift } from "../cardorder.js";
import { loadOrder, startDrag } from "./cardorder.js";
import { travelPeriod, isTracking, rawDayStatus, EXEMPT } from "../habits.js";
import { PAUSE_METRICS, METRIC } from "../schema.js";
import { nudgesForMe } from "../moments.js";
import {
  dayTitle, headerSub, weekStanding, pauseAlert, syncAlert, awayLine, inviteLine, rowFace, primaryAction,
  restLine, dialLabel,
} from "../todayv2.js";

const SVG = "http://www.w3.org/2000/svg";
const LONG_PRESS_MS = 450;

/** A small line icon, built as elements so nothing here touches innerHTML. */
function icon(kind, size = 20) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, String(v));
  }
  const shapes = {
    check: [["polyline", { points: "20 6 9 17 4 12" }]],
    close: [["line", { x1: 6, y1: 6, x2: 18, y2: 18 }], ["line", { x1: 18, y1: 6, x2: 6, y2: 18 }]],
    chevron: [["polyline", { points: "9 18 15 12 9 6" }]],
    alert: [["path", { d: "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }], ["line", { x1: 12, y1: 9, x2: 12, y2: 13 }], ["line", { x1: 12, y1: 17, x2: 12.01, y2: 17 }]],
    grip: [["circle", { cx: 9, cy: 6, r: 1 }], ["circle", { cx: 15, cy: 6, r: 1 }], ["circle", { cx: 9, cy: 12, r: 1 }], ["circle", { cx: 15, cy: 12, r: 1 }], ["circle", { cx: 9, cy: 18, r: 1 }], ["circle", { cx: 15, cy: 18, r: 1 }]],
    up: [["polyline", { points: "18 15 12 9 6 15" }]],
    down: [["polyline", { points: "6 9 12 15 18 9" }]],
  }[kind] || [];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}

/** Whether there is anything for the v2 Today to draw; otherwise the existing empty states stand. */
export function hasTodayV2(ctx) {
  return [...ctx.state.habits.values()].some((h) => isTracking(ctx.state, h, ctx.me));
}

/** The whole v2 Today: header, the lines that only show when needed, the dial, the action, the rows. */
export function todayV2(ctx) {
  const view = dayView(ctx.state, ctx.me, ctx.today, ctx.now);
  const reordering = !!(ctx.reordering && ctx.onReorder);
  const tracksPause = view.rows.some((r) => PAUSE_METRICS.has(r.metric));
  const alert = pauseAlert(ctx.pause, { tracksPause });
  const action = reordering ? null : primaryAction(view, { alert });

  return el("div.v2-today" + (reordering ? ".is-arranging" : ""),
    header(ctx, view, reordering),
    reordering ? null : notices(ctx, view),
    dial(view, ctx, reordering),
    reordering ? null : el("div.v2-act",
      alert ? alertCard(alert, ctx) : null,
      action ? el("button.v2-cta", { type: "button", onclick: () => runAction(action, ctx) }, action.label) : null,
      !alert && !action && restLine(view, view.hero.hoursLeft)
        ? el("p.v2-rest", restLine(view, view.hero.hoursLeft)) : null,
    ),
    rows(ctx, view, { alert, ctaHabitId: action && action.kind === "log" ? action.habitId : null, reordering }),
  );
}

function header(ctx, view, reordering) {
  const { title } = dayTitle(ctx.today);
  if (reordering) {
    return el("header.v2-top",
      el("div.v2-top-text",
        el("h1.v2-top-title", "Arrange Today"),
        el("p.v2-top-sub", "Drag rows into the order you want")),
      el("button.v2-done", { type: "button", onclick: () => ctx.onReorderMode(false) }, "Done"),
    );
  }
  // The week's standing walks the board, which is the same cost the Board tab pays on every paint.
  // Today is painted more often, so a failure here costs the line, never the screen.
  let standing = { rank: null, of: 0 };
  try { standing = weekStanding(ctx.state, ctx.me, ctx.today); } catch { /* no standing line */ }
  const life = ctx.onLevel ? lifetime(ctx.state, ctx.me, ctx.today) : null;
  return el("header.v2-top",
    el("div.v2-top-text",
      el("h1.v2-top-title", title),
      el("p.v2-top-sub", headerSub(ctx.today, { ...standing, streak: view.hero.streak, demo: !!ctx.demo }))),
    life
      ? el("button.v2-top-lvl", {
          type: "button", onclick: () => ctx.onLevel(),
          "aria-label": "Level " + life.level + ", " + life.title,
        }, levelMark(life, 44, { tip: life.span ? (life.today / life.span) * 100 : 0 }))
      : null,
    settingsButton(() => ctx.onOpenHabits()),
  );
}

/** The lines above the dial: a stopped sync, a nudge, a trip. Each only while it is true. */
function notices(ctx, view) {
  const canPull = !!(ctx.manualSync && !ctx.demo);
  const sync = syncAlert(ctx.sync, { syncing: ctx.syncing, canPull });
  const away = travelPeriod(ctx.state, ctx.me, ctx.today);
  const still = away
    ? [...ctx.state.habits.values()]
        .filter((h) => isTracking(ctx.state, h, ctx.me) && rawDayStatus(ctx.state, h, ctx.me, ctx.today, ctx.today) !== EXEMPT)
        .map((h) => h.name)
    : [];
  const trip = awayLine(away, ctx.today, still);
  // Somebody nudged you, while what they nudged you about is still open. See moments.js.
  const nudge = nudgesForMe(ctx.state, ctx.me, ctx.today, (view.waitingOn || []).map((w) => w.habitId));
  // Whether to ask somebody to sign in is app.js's call (account.js decides); this only draws it.
  const invite = ctx.signInInvite ? inviteLine() : null;
  if (!sync && !trip && !nudge && !invite) return null;
  return el("div.v2-notes",
    sync ? el("div.v2-line.is-warn", { role: "status" }, el("i.v2-line-dot"), el("span", el("b", sync.title), "  " + sync.sub)) : null,
    nudge ? el("div.v2-line.is-nudge", { role: "status" }, el("i.v2-line-dot"), el("span", el("b", nudge.title), "  " + nudge.sub)) : null,
    trip ? el("button.v2-line", { type: "button", onclick: () => ctx.onTravel && ctx.onTravel() },
      el("span", el("b", trip.title), "  " + trip.sub), el("span.v2-line-go", icon("chevron", 16))) : null,
    // Two buttons, because they answer differently: the line opens the Google account sheet, where
    // the reasons and the one button are, and the cross puts the question away for a few days.
    invite ? el("div.v2-line.is-nudge.is-invite",
      el("button.v2-invite-main", { type: "button", onclick: () => ctx.signInInvite.onOpen() },
        el("i.v2-line-dot"),
        el("span", el("b", invite.title), "  " + invite.sub),
        el("span.v2-line-go", icon("chevron", 16))),
      el("button.v2-invite-x", { type: "button", "aria-label": "Not now", onclick: () => ctx.signInInvite.onLater() }, icon("close", 16)),
    ) : null,
  );
}

/**
 * The day dial: one arc per habit that counts, in its own colour, its length what the habit is worth
 * today, filled to what it has earned itself. What a habit past its goal adds for a short one is a
 * short arc just inside it, with its "+N". A habit waiting on a log keeps an empty, faded track, so
 * the gap reads as "still to log" rather than "lost". The number in the middle is banked, never
 * hoped: the fills and the inner arcs add up to it.
 */
function dial(view, ctx, faded) {
  const D = 220, R = D / 2, r = R * 0.84;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 " + D + " " + D);
  svg.setAttribute("width", String(D));
  svg.setAttribute("height", String(D));
  svg.setAttribute("aria-hidden", "true");
  const draw = (tag, attrs, text) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (text != null) node.textContent = text;
    svg.append(node);
  };
  for (const s of dialSegments(view.segments)) {
    const hue = hueClass(s.hue);
    draw("path", { d: arcPath(R, R, R, r, s.a0, s.a1), class: "v2-dial-track " + hue + (s.pending ? " is-pending" : "") });
    if (s.fillTo > s.a0 + 1e-6) draw("path", { d: arcPath(R, R, R, r, s.a0, s.fillTo), class: "v2-dial-fill " + hue });
    if (s.extraFrom == null) continue;
    draw("path", { d: arcPath(R, R, r - 3, r - 9, s.extraFrom, s.extraTo), class: "v2-dial-extra " + hue });
    const [x, y] = polar(R, R, r - 18, (s.extraFrom + s.extraTo) / 2);
    draw("text", { x, y, class: "v2-dial-extra-n", "text-anchor": "middle", "dominant-baseline": "central" }, "+" + s.extra);
  }
  const bonus = view.hero.dayBonus > 0 ? "  ·  +" + view.hero.dayBonus + " bonus" : "";
  const face = el("span.v2-dial-face",
    el("span.v2-dial-n", String(view.banked)),
    el("span.v2-dial-of", "of 100 today" + bonus));
  return el("div.v2-dial-wrap" + (faded ? ".is-faded" : ""),
    el("button.v2-dial", {
      type: "button", disabled: faded || !ctx.onScoreSheet, "aria-label": dialLabel(view),
      onclick: () => ctx.onScoreSheet && ctx.onScoreSheet(),
    }, svg, face),
  );
}

/** Pause switched off. A 7.11 app opens Android's switch itself; older ones, their settings. */
function alertCard(alert, ctx) {
  const go = ctx.onPauseOff || (ctx.focusSettings && ctx.onOpenFocus ? ctx.onOpenFocus : ctx.onOpenSettings);
  return el("button.v2-alert", { type: "button", onclick: () => go && go() },
    el("span.v2-alert-ic", icon("alert", 20)),
    el("span.v2-alert-text", el("b", alert.title), el("span", alert.sub)),
    el("span.v2-alert-go", icon("chevron", 18)),
  );
}

/** The one action: log what is waiting, or catch a week up. A workout goes straight to the program. */
function runAction(action, ctx) {
  const habit = ctx.state.habits.get(action.habitId);
  if (!habit) return;
  if (action.kind === "log") return ctx.onLog(habit);
  if (habit.metric === METRIC.SESSIONS && ctx.onWorkout && !ctx.demo) return ctx.onWorkout();
  return ctx.onHabitDetail && ctx.onHabitDetail(habit.habitId);
}

/** The rows, in the person's own order; in arranging mode each wears arrows and a grip. */
function rows(ctx, view, { alert, ctaHabitId, reordering }) {
  const byId = new Map(view.rows.map((r) => [r.habitId, r]));
  const habits = view.rows.map((r) => ctx.state.habits.get(r.habitId)).filter(Boolean);
  const ordered = orderHabits(habits, ctx.order || loadOrder(ctx.me));
  const ids = idsOf(ordered);
  const pauseOff = !!(alert && alert.kind === "pause-off");
  const nodes = [];
  for (const h of ordered) {
    const r = byId.get(h.habitId);
    nodes.push(habitRow(r, h, ctx, { face: rowFace(r, { pauseOff }), isCta: r.habitId === ctaHabitId, reordering }));
  }
  if (reordering) {
    nodes.forEach((node, at) => {
      const id = ids[at];
      const name = byId.get(id).name || "habit";
      node.append(el("span.v2-arrange",
        el("button.v2-step", { type: "button", disabled: at === 0, "aria-label": "Move " + name + " up", onclick: () => ctx.onReorder(shift(ids, id, -1)) }, icon("up", 18)),
        el("button.v2-step", { type: "button", disabled: at === ids.length - 1, "aria-label": "Move " + name + " down", onclick: () => ctx.onReorder(shift(ids, id, 1)) }, icon("down", 18)),
        el("span.v2-grip", {
          role: "button", tabindex: "0", "aria-label": "Drag " + name + " to reorder",
          onpointerdown: (e) => startDrag(e, node, nodes, (to) => ctx.onReorder(moveTo(ids, id, to))),
        }, icon("grip", 20)),
      ));
    });
  }
  return el("div.v2-rows",
    el("div.v2-list", nodes),
    !reordering && ordered.length > 1 && ctx.onReorderMode
      ? el("button.v2-foot", { type: "button", onclick: () => ctx.onReorderMode(true) }, "Arrange rows")
      : null,
  );
}

function habitRow(row, habit, ctx, { face, isCta, reordering }) {
  const main = el("button.v2-row-main", {
    type: "button", disabled: reordering,
    onclick: () => ctx.onHabitDetail && ctx.onHabitDetail(habit.habitId),
    "aria-label": (habit.name || "Habit") + ", " + face.value + (face.target ? " " + face.target : "") + (face.done ? ", done" : "")
      + (face.extra ? ", " + face.extra : ""),
  },
    el("i.v2-dot." + hueClass(row.hue)),
    el("span.v2-row-text",
      el("span.v2-row-name", habit.name || "Habit"),
      face.extra ? el("span.v2-row-extra", face.extra) : null),
    el("span.v2-row-val" + (face.quiet ? ".is-quiet" : "") + (face.warn ? ".is-warn" : ""),
      face.value,
      face.target ? el("span.v2-row-target", " " + face.target) : null),
    face.done ? el("span.v2-row-done", icon("check", 20)) : null,
  );
  if (!reordering && ctx.onReorderMode) longPress(main, () => ctx.onReorderMode(true));
  return el("div.v2-row" + (reordering ? ".is-arranging" : ""), { "data-habit": habit.habitId },
    main,
    face.log && !isCta && !reordering
      ? el("button.v2-row-log", { type: "button", onclick: () => ctx.onLog(habit) }, "Log")
      : null,
  );
}

/**
 * Hold a row to arrange the list. A finger that moves is scrolling, and a finger that lifts early
 * was a tap, so either cancels; only a still hold of LONG_PRESS_MS switches modes.
 */
function longPress(node, fire) {
  let timer = 0;
  let from = null;
  const cancel = () => { clearTimeout(timer); timer = 0; from = null; };
  node.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    from = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = 0;
      try { if (navigator.vibrate) navigator.vibrate(12); } catch { /* no haptics here */ }
      fire();
    }, LONG_PRESS_MS);
  });
  node.addEventListener("pointermove", (e) => {
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) cancel();
  });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) node.addEventListener(t, cancel);
  node.addEventListener("contextmenu", (e) => { if (timer || from) e.preventDefault(); });
}
