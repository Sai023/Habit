// versussheet.js — You vs them. Layer 1, opened from a person's lane on the v2 Board.
//
// A dumbbell per habit you both track: your rate a filled teal dot, theirs a hollow one, joined by a
// line whose length is the gap. One axis, 0 to 100% of each goal met this week. Rates only, never
// values, so nothing anybody's sharing setting hides is shown. Underneath, in words, where each of
// you is ahead; then the way into their week.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { raceBoard, versus } from "../boardv2.js";
import { cheersFor } from "../moments.js";

export function openVersusSheet(host, { state, me, today, memberId, onWeekRow, onCheer = null, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2" });
  const board = raceBoard(state, me, today);
  const mine = board.lanes.find((l) => l.isMe);
  const theirs = board.lanes.find((l) => l.memberId === memberId);
  if (!mine || !theirs) { sheet.close(); return null; }
  const v = versus(mine.row, theirs.row);
  // One cheer for their week, per day: once sent, the button says so rather than offering another.
  const cheered = cheersFor(state, memberId, today, "week").from.includes(me);

  sheet.paint(
    layerHeader({ title: v.title, sub: v.sub, onClose: () => sheet.close(), grabber: false }),
    el("div.v2-db-legend",
      el("span.v2-key", el("i.v2-db-dot.is-me"), "You"),
      el("span.v2-key", el("i.v2-db-dot"), v.them),
      el("span.v2-db-note", "% of each goal met")),
    v.pairs.length
      ? el("div.v2-db", v.pairs.map((p) => {
          const lo = Math.min(p.mine, p.theirs), hi = Math.max(p.mine, p.theirs);
          return el("div.v2-db-row", { "aria-label": p.name + ": you " + p.mine + "%, " + v.them + " " + p.theirs + "%" },
            el("span.v2-db-name", p.name),
            el("span.v2-db-plot",
              el("i.v2-db-line"),
              hi - lo >= 1 ? el("i.v2-db-gap", { style: "left:" + lo + "%;width:" + (hi - lo) + "%" }) : null,
              el("i.v2-db-dot", { style: "left:" + p.theirs + "%" }),
              // Level: your dot shrinks inside their ring, so both are still there to see.
              el("i.v2-db-dot.is-me" + (hi - lo < 1 ? ".is-same" : ""), { style: "left:" + p.mine + "%" })),
          );
        }))
      : el("p.v2-note", "You don’t track any of the same habits, so there is nothing to put side by side."),
    v.pairs.length ? el("div.v2-db-axis", el("span", "0%"), el("span", "100%")) : null,
    el("div.v2-db-sum",
      v.aheadOn.length ? el("div.v2-db-line2", el("span", "You’re ahead on"), el("b", v.aheadOn.join(", "))) : null,
      v.behindOn.length ? el("div.v2-db-line2", el("span", v.them + "’s ahead on"), el("b", v.behindOn.join(", "))) : null,
      !v.aheadOn.length && !v.behindOn.length && v.pairs.length ? el("p.v2-note", "Neck and neck on every habit you share.") : null,
    ),
    el("div.v2-actions-row.v2-db-actions",
      onWeekRow && theirs.played
        ? el("button.v2-quiet", { type: "button", onclick: () => { sheet.close(); onWeekRow(theirs.row); } }, v.them + "’s week")
        : null,
      onCheer
        ? (cheered
            ? el("button.v2-cta.is-block", { type: "button", disabled: true }, "Cheered " + v.them)
            : el("button.v2-cta.is-block", { type: "button", onclick: () => { sheet.close(); onCheer(memberId, today, "week"); } }, "Cheer " + v.them))
        : null,
    ),
  );
  return sheet;
}
