// scoresheet.js — the v2 score sheet. Layer 1, opened from the day dial: why the number is what it is.
//
// A meter per habit, in the dial's order and colours. Each bar's LENGTH is what that habit is worth
// today and its fill is what it has earned, so the reader sees at once where the missing points are
// and how big each gap is, which three equal-length bars never could. What a habit past its goal
// adds for a short one sits under its own bar. Under each, one sentence in the row's own words. The
// fills and extras add up to the title.
//
// "How scoring works" stays one tap further down: this sheet is the reader's own day, and the rule
// written out in full is the existing scoring sheet.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { hueClass } from "../habitcolour.js";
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
  const width = (share) => "width:" + (share * 100).toFixed(1) + "%";

  sheet.paint(
    layerHeader({ title: head.title, sub: head.sub, onClose: () => sheet.close(), grabber: false }),
    el("div.v2-meters", meters.map((m) => el("div.v2-meter." + hueClass(m.hue),
      el("div.v2-meter-top",
        el("span.v2-meter-name", m.name),
        m.quiet
          ? el("span.v2-meter-val.is-quiet", m.valueText)
          : el("span.v2-meter-val", el("b", String(m.earned)), el("span", " / " + m.worth))),
      el("div.v2-meter-bar" + (m.pending ? ".is-pending" : ""), { role: "presentation", style: width(m.width) },
        m.fill > 0 ? el("i", { style: width(m.fill) }) : null),
      // The same points to the same scale as the bar above it.
      m.extraText ? el("div.v2-meter-extra",
        el("i", { role: "presentation", style: width(m.width * m.extraWidth) }),
        el("span", m.extraText)) : null,
      m.sentence ? el("p.v2-meter-why", m.sentence) : null,
    ))),
    el("p.v2-note", "Bar length is what each habit is worth today."
      + (meters.some((m) => m.extraText) ? " A +N under a habit is extra for beating its target, counting toward one that’s short." : "")),
    bonus ? el("div.v2-bonus",
      el("div.v2-bonus-top", el("b", "Bonus"), el("b", bonus.amount)),
      el("p.v2-note", bonus.text)) : null,
    habit && onLog
      // The same words as Today's button. "+13" for a habit worth 15, because 2 are already counted
      // under another, read as a mistake.
      ? el("button.v2-cta.is-block", { type: "button", onclick: () => { sheet.close(); onLog(habit); } }, action.label)
      : null,
    onScoring
      ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); onScoring(); } }, "How scoring works")
      : null,
  );
  return sheet;
}
