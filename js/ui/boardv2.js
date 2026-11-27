// ui/boardv2.js — the v2 Board, drawn. Layer 0: who is winning this week, and can it still change?
//
// A lane per person: their points solid, what they could still reach by Sunday faint behind it, and
// one mark at the leader's points across every lane, so "can they still catch the leader" is read
// off the picture. Your lane is the one in teal. Tap your lane for your week, anyone else's for You
// vs them. Everything decided here comes from boardv2.js (tested); this only draws.

import { el } from "../dom.js";
import { seasonProgress } from "../season.js";
import { boardSub, raceBoard, raceTitle, silentNote } from "../boardv2.js";
import { boardMoments } from "../moments.js";

const SVG = "http://www.w3.org/2000/svg";

function icon(kind, size = 20) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, String(v));
  }
  const shapes = {
    chevron: [["polyline", { points: "9 18 15 12 9 6" }]],
    menu: [["line", { x1: 4, y1: 7, x2: 20, y2: 7 }], ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }], ["line", { x1: 4, y1: 17, x2: 20, y2: 17 }]],
    alert: [["path", { d: "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }], ["line", { x1: 12, y1: 9, x2: 12, y2: 13 }], ["line", { x1: 12, y1: 17, x2: 12.01, y2: 17 }]],
    flame: [["path", { d: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z" }]],
  }[kind] || [];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}

const pct = (x) => (Math.max(0, Math.min(1, x)) * 100).toFixed(1) + "%";

/**
 * The whole v2 Board. [extras] are the current Board's pieces that have not moved yet, drawn at the
 * foot until their own v2 homes exist: the first-season beacon, the off-board note, the activity.
 */
export function boardV2(ctx, extras = {}) {
  const board = raceBoard(ctx.state, ctx.me, ctx.today);
  const head = raceTitle(board, ctx.me);
  const season = seasonProgress(ctx.state, ctx.today);
  const silent = silentNote(board);
  const mine = board.lanes.find((l) => l.isMe);

  return el("div.v2-board",
    el("header.v2-top",
      el("div.v2-top-text",
        el("h1.v2-top-title", "Board"),
        el("p.v2-top-sub", boardSub(ctx.today))),
      season && (ctx.onSeasonSheet || ctx.onSeasons)
        ? el("button.v2-chip", { type: "button", onclick: () => (ctx.onSeasonSheet || ctx.onSeasons)() },
            season.index ? "Season " + season.index : "Season", icon("chevron", 16))
        : null,
      el("button.v2-top-menu", { type: "button", onclick: () => ctx.onOpenHabits(), "aria-label": "Menu" }, icon("menu", 22)),
    ),

    silent && mine
      ? el("button.v2-alert.v2-board-alert", { type: "button", onclick: () => ctx.onFixSync && ctx.onFixSync(mine.row) },
          el("span.v2-alert-ic", icon("alert", 20)),
          el("span.v2-alert-text", el("b", silent.title), el("span", silent.sub)),
          el("span.v2-alert-go", icon("chevron", 18)))
      : null,

    el("div.v2-race-head",
      el("h2.v2-race-title", head.title),
      el("p.v2-race-sub", head.sub)),

    el("div.v2-lanes", { role: "list" }, board.lanes.map((l) => lane(l, board, ctx))),
    el("div.v2-legend", { "aria-hidden": "true" },
      el("span.v2-key", el("i.v2-key-pts"), "Points"),
      el("span.v2-key", el("i.v2-key-reach"), "Still possible by Sunday"),
      el("span.v2-key", el("i.v2-key-lead"), "Lead")),

    extras.beacon || null,

    el("div.v2-board-links",
      // Season standings live in the Season sheet now (the chip above). Awards opens the v2 case,
      // which also lives on Me.
      ctx.onAwards || ctx.onBoardView
        ? el("button.v2-link", { type: "button", onclick: () => (ctx.onAwards ? ctx.onAwards() : ctx.onBoardView("awards")) }, "Awards")
        : null,
      ctx.onScoring ? el("button.v2-link", { type: "button", onclick: () => ctx.onScoring() }, "How scoring works") : null,
      ctx.onTravel ? el("button.v2-link", { type: "button", onclick: () => ctx.onTravel() }, "Travel mode") : null,
    ),
    extras.offBoard || null,
    moments(ctx),
  );
}

/**
 * Moments: who still has something open today (with Nudge), then what the group did (with Cheer).
 * One action per row, on the right; the words on the left. Decided in moments.js.
 */
function moments(ctx) {
  let list = [];
  try { list = boardMoments(ctx, { limit: 8 }); } catch { list = []; }
  if (!list.length) return null;
  return el("section.v2-moments",
    el("div.v2-sec-head", el("b", "Moments")),
    list.map((m) => el("div.v2-moment",
      el("span.v2-avatar" + (m.memberId === ctx.me ? ".is-me" : ""), String(m.who).charAt(0).toUpperCase()),
      el("span.v2-moment-text",
        el("span.v2-moment-line", el("b", m.who), " " + m.text),
        el("span.v2-moment-sub", m.sub)),
      m.kind === "open"
        ? el("button.v2-pill.is-outline" + (m.nudged ? ".is-done" : ""), {
            type: "button", disabled: m.nudged || !ctx.onNudge,
            onclick: () => ctx.onNudge && ctx.onNudge(m.memberId, m.habitIds),
            "aria-label": m.nudged ? "You nudged " + m.who + " today" : "Nudge " + m.who,
          }, m.nudged ? "Nudged" : "Nudge")
        // Your own moment cannot be cheered by you: no button, just the count once somebody has.
        : !m.canCheer
          ? (m.cheers ? el("span.v2-pill.is-count", { "aria-label": m.cheers + (m.cheers === 1 ? " cheer" : " cheers") }, icon("flame", 16), String(m.cheers)) : null)
          : el("button.v2-pill" + (m.cheered ? ".is-on" : ""), {
              type: "button", disabled: m.cheered || !ctx.onCheer,
              onclick: () => ctx.onCheer && ctx.onCheer(m.memberId, m.day, m.about),
              "aria-label": (m.cheers ? m.cheers + (m.cheers === 1 ? " cheer" : " cheers") : "No cheers yet")
                + (m.cheered ? ", one of them yours" : ". Cheer " + m.who),
            }, icon("flame", 16), m.cheers ? String(m.cheers) : null),
    )),
  );
}

/**
 * One person's lane. Their points solid; the reach faint, from zero to what they could still have
 * by Sunday; the leader's mark as a thin vertical line. Yours in teal, everyone else's neutral, so
 * the eye finds you first and the rest read as context.
 */
function lane(l, board, ctx) {
  const name = l.isMe ? "You" : (l.name || "Someone");
  const open = () => {
    if (l.isMe) { if (ctx.onWeekRow && l.played) ctx.onWeekRow(l.row); }
    else if (ctx.onVersus) ctx.onVersus(l.memberId);
  };
  return el("button.v2-lane" + (l.isMe ? ".is-me" : ""), {
    type: "button", role: "listitem", onclick: open,
    "aria-label": name + ", " + l.points + " points, could reach " + l.possible + " by Sunday"
      + (l.isMe ? ". Your week." : ". You against " + name + "."),
  },
    el("span.v2-avatar" + (l.isMe ? ".is-me" : ""), String(name).trim().charAt(0).toUpperCase() || "?"),
    el("span.v2-lane-body",
      el("span.v2-lane-top",
        el("span.v2-lane-name", name),
        el("span.v2-lane-pts", String(l.points), l.bonus > 0 ? el("span.v2-lane-bonus", " +" + l.bonus) : null)),
      el("span.v2-track",
        el("i.v2-track-reach", { style: "width:" + pct(l.reach) }),
        el("i.v2-track-fill", { style: "width:" + pct(l.fill) }),
        board.lead > 0 ? el("i.v2-track-lead", { style: "left:" + pct(board.leadAt) }) : null),
    ),
  );
}
