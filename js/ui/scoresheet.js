// scoresheet.js — the v2 score sheet. Layer 1, opened from the day dial: why the number is what it is.
//
// A meter per habit, in the dial's order. Each bar's LENGTH is what that habit is worth today and
// its fill is what it has earned, so the reader sees at once where the missing points are and how
// big each gap is, which three equal-length bars never could. Under each bar, one sentence in the
// row's own words. The whole points per line add up to the title (explain.js apportions them).
//
// "How scoring works" stays one tap further down: this sheet is the reader's own day, and the rule
// written out in full is the existing scoring sheet.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { dayView } from "../dayview.js";
import { explainDay } from "../explain.js";
import { scoreMeters, scoreHeadline, bonusNote, primaryAction } from "../todayv2.js";

export function openScoreSheet(host, { state, me, today, now = Date.now(), onLog, onScoring, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2" });
  const view = dayView(state, me, today, now);
  const ex = explainDay(view);
  const meters = scoreMeters(view, ex);
  const head = scoreHeadline(view);
  const bonus = bonusNote(ex, view.hero);
  const action = primaryAction(view);
  const habit = action && action.kind === "log" ? state.habits.get(action.habitId) : null;
  const gain = habit ? view.next.gain : 0;
  const piece = (spec, share) => (share > 1e-9 ? el(spec, { style: "width:" + (share * 100).toFixed(1) + "%" }) : null);
  const anyLifted = meters.some((m) => m.fill > m.own + 1e-9);

  sheet.paint(
    layerHeader({ title: head.title, sub: head.sub, onClose: () => sheet.close(), grabber: false }),
    el("div.v2-meters", meters.map((m) => el("div.v2-meter",
      el("div.v2-meter-top",
        el("span.v2-meter-name", m.name),
        m.quiet
          ? el("span.v2-meter-val.is-quiet", m.valueText)
          : el("span.v2-meter-val", el("b", String(m.earned)), el("span", " / " + m.worth))),
      el("div.v2-meter-bar.c-" + (m.category || "none") + (m.pending ? ".is-pending" : ""), {
        role: "presentation", style: "width:" + (m.width * 100).toFixed(1) + "%",
      }, piece("i", m.own), piece("i.is-lifted", m.fill - m.own)),
      m.sentence ? el("p.v2-meter-why", m.sentence) : null,
    ))),
    el("p.v2-note", "Bar length is what each habit is worth today."
      + (anyLifted ? " A paler fill is another habit's extra." : "")),
    bonus ? el("div.v2-bonus",
      el("div.v2-bonus-top", el("b", "Bonus"), el("b", bonus.amount)),
      el("p.v2-note", bonus.text)) : null,
    habit && onLog
      ? el("button.v2-cta.is-block", { type: "button", onclick: () => { sheet.close(); onLog(habit); } },
          "Log " + String(habit.name || "habit").toLowerCase() + (gain > 0 ? "  ·  +" + gain : ""))
      : null,
    onScoring
      ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); onScoring(); } }, "How scoring works")
      : null,
  );
  return sheet;
}
