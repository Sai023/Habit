// seasonv2sheet.js — the Season sheet. Layer 1, opened from the Season chip on the v2 Board.
//
// The season being played and the long game, side by side behind one toggle; every season the group
// has run, with who won it; and how seasons come round, with the way to change that. A past season's
// full table is the existing Seasons sheet, one tap from its row. Decided in seasonv2.js (tested).

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { seasonSheetModel } from "../seasonv2.js";

export function openSeasonV2Sheet(host, { state, me, today, onSeasons, onSchedule, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2" });
  const m = seasonSheetModel(state, me, today);
  let view = "season";

  function table() {
    if (view === "season" && !m.season.days) {
      return el("p.v2-note", "Nothing to tally yet: the season's first day has to close. This week's race is still on the Board.");
    }
    const rows = view === "season" ? m.season.rows : m.allTime;
    return el("div.v2-table", rows.map((r) => el("div.v2-trow" + (r.isMe ? ".is-me" : ""),
      el("span.v2-trow-rank", String(r.rank)),
      el("span.v2-trow-main",
        el("span.v2-trow-name", r.name, view === "season" && r.crowns ? el("span.v2-trow-crowns", { title: r.crowns + (r.crowns === 1 ? " week won" : " weeks won") }, "\u{1F451} " + r.crowns) : null),
        el("span.v2-trow-sub", r.sub)),
      el("b.v2-trow-pts", r.points.toLocaleString()),
    )));
  }

  function paint() {
    sheet.paint(
      layerHeader({ title: m.head.title, sub: m.head.sub, onClose: () => sheet.close(), grabber: false }),
      el("div.log-mode.v2-seg", { role: "tablist", "aria-label": "Standings" },
        el("button.log-mode-btn" + (view === "season" ? ".on" : ""), { type: "button", role: "tab", "aria-selected": view === "season" ? "true" : "false", onclick: () => { view = "season"; paint(); } }, "This season"),
        el("button.log-mode-btn" + (view === "all" ? ".on" : ""), { type: "button", role: "tab", "aria-selected": view === "all" ? "true" : "false", onclick: () => { view = "all"; paint(); } }, "All time"),
      ),
      table(),
      el("p.v2-note", view === "season"
        ? "Points decide the season. A crown is a whole week won, and breaks a tie."
        : "Every point ever banked, the same total your level is made of. A new season never resets it."),

      m.seasons.length ? el("div.v2-sec-head.v2-seasons-head", el("b", "Seasons")) : null,
      m.seasons.length
        ? el("div.v2-seasons", m.seasons.map((s) => el("button.v2-season" + (s.current ? ".is-current" : ""), {
            type: "button", onclick: () => { if (onSeasons) { sheet.close(); onSeasons(); } },
            "aria-label": s.title + ", " + s.dates + ", " + s.status,
          },
            el("span.v2-season-main", el("b", s.title), el("span", s.dates)),
            el("span.v2-season-status", s.status),
          )))
        : null,

      el("div.v2-schedule",
        el("span", m.schedule),
        onSchedule ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); onSchedule(); } }, "Change") : null),
    );
  }

  paint();
  return sheet;
}
