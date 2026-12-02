// scoringsheet.js — how the game works, on one screen. What it says is scoringv2.js (tested); this draws it.
//
// ---- Why this exists ----
//
// Reported as: "there are lots of numbers, 29 of 47 is not easily understandable, it comes across
// convoluted." Every one of those numbers is correct. What was missing was one place that says the whole
// rule once, so the numbers stop being separate puzzles.
//
// ---- The thing that actually confuses people ----
//
// 47. Core fitness is worth 40, and the screen says "of 47", and nothing on it is wrong. A category with
// nothing to count hands its points to the others, so on a day when Savings has not closed, the rest share
// its 15. That rule is good (it is what stops somebody running two categories being scored out of 55) and
// it is invisible, because all anybody sees is a weight that moved.
//
// So this screen explains the rule AND shows what it did to the reader's own day, with their real numbers.
// An abstract rule plus today's actual arithmetic is the difference between reading an explanation and
// recognising one.
//
// ---- How it looks, and how long it is ----
//
// On the new screens the hundred is drawn the way the dial draws it: a segment for each of the reader's
// habits, in the habit's own colour, in the dial's order, so the page that explains the dial looks like
// the dial. (It was four category colours, which Today is not drawn in.) Under it, each category with its
// usual share and the habits that share it. The current screens keep their category bar, which is what
// their own dial is drawn in.
//
// Short, because the complaint was that there is too much to take in, and then it grew to 520 words. Rules
// only, nothing about why; and nothing about grace tokens or taper beyond the one line that costs a bonus.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import {
  dayScore, CATEGORY_WEIGHT, CATEGORY_LABEL, CATEGORY_ICON, CATEGORY_ORDER, BONUS_CAP,
} from "../score.js";
import { TAPER_MISS_LIMIT } from "../habits.js";
import { dayView } from "../dayview.js";
import { hueClass } from "../habitcolour.js";
import { scoringWords, todayLine, legendRows, barParts, barLabel, seasonStartDay } from "../scoringv2.js";

/** The most a day can earn beyond its hundred, in XP. */
const BONUS_MAX = Math.round((BONUS_CAP - 1) * 100);

export function openScoringSheet(host, { state, me, today, onDone, v2 = false }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: v2 ? "v2" : null });

  const words = scoringWords({
    weights: CATEGORY_WEIGHT,
    bonusMax: BONUS_MAX,
    taperLimit: TAPER_MISS_LIMIT,
    every: seasonStartDay(state && state.meta && state.meta.seasonRules),
  });

  // Their own day, so the example is theirs. Falls back to the plain rule if there is nothing to score
  // yet: a worked example with no numbers in it is worse than no worked example.
  const scored = (() => {
    try { return dayScore(state, me, today); } catch { return null; }
  })();
  const live = ((scored && scored.categories) || []).filter((c) => c.eligible && c.share > 0);
  const liveCategories = new Set(live.map((c) => c.category));
  // The one that visibly grew, which is the number that prompted all this.
  const grown = live.find((c) => Math.round(c.share) > CATEGORY_WEIGHT[c.category]);
  // Every category not being counted today: one with no habit of theirs is not in the day's result at
  // all, so it has to be found by what is missing from it.
  const notCounted = live.length ? CATEGORY_ORDER.filter((c) => !liveCategories.has(c)).map((c) => CATEGORY_LABEL[c]) : [];
  const line = todayLine({
    notCounted,
    grown: grown ? { label: CATEGORY_LABEL[grown.category], now: Math.round(grown.share), usual: CATEGORY_WEIGHT[grown.category] } : null,
  });

  const sections = (draw) => words.sections.map(draw);

  sheet.paint(v2 ? newScreens() : currentScreens());

  /** The new screens: the dial's own slices, the habits under their categories, the numbers, the rules. */
  function newScreens() {
    const view = (() => {
      try { return dayView(state, me, today); } catch { return null; }
    })();
    const shape = { order: CATEGORY_ORDER, labels: CATEGORY_LABEL, weights: CATEGORY_WEIGHT };
    const parts = barParts(view && view.segments, shape);
    const rows = legendRows(view && view.rows, shape);
    const lead = line ? line.indexOf(": ") + 2 : 0;

    return el("div.form.scoring.v2g.v2-scoring",
      layerHeader({ title: words.title, onClose: () => sheet.close(), grabber: false }),

      el("h2.v2-scoring-claim", words.claim),
      el("p.v2-scoring-note", words.note),
      el("div.v2-scoring-bar", { role: "img", "aria-label": barLabel(parts) },
        parts.map((p) => el("i.v2-scoring-seg" + (p.hue ? "." + hueClass(p.hue) : ""), { style: "flex:" + p.weight }))),

      el("div.v2-scoring-cats", rows.map((r) => el("div.v2-scoring-cat",
        el("div.v2-scoring-cat-head", el("span", r.label), el("b", String(r.weight))),
        el("div.v2-scoring-habits", r.habits.length
          ? r.habits.map((h) => el("span.v2-scoring-habit", el("i.v2-dot." + hueClass(h.hue), { "aria-hidden": "true" }), h.name))
          : el("span", "Nothing tracked"))))),

      // Their own day, which is the whole point of doing this here rather than in a help article.
      line ? el("p.v2-scoring-today", el("b", line.slice(0, lead)), line.slice(lead)) : null,

      sections((s) => [
        el("div.v2-sec-head", { role: "heading", "aria-level": "2" }, el("b", s.heading)),
        s.bullets ? el("ul.v2-rules", s.bullets.map((b) => el("li", b))) : el("p.v2-scoring-text", s.text),
      ]),

      el("button.tap", { onclick: () => sheet.close() }, words.button),
    );
  }

  /** The current screens: the category bar their own dial is drawn in, and the same words. */
  function currentScreens() {
    return el("div.form.scoring",
      el("div.sheet-head", el("span.sheet-title", words.title)),

      el("h2.sec-title", words.claim),
      el("p.scoring-line", words.note),
      el("div.scoring-split", CATEGORY_ORDER.map((c) => el("i.scoring-seg.seg-" + c, {
        style: "flex:" + CATEGORY_WEIGHT[c],
        title: CATEGORY_LABEL[c] + " " + CATEGORY_WEIGHT[c],
      }))),
      el("div.scoring-keys", CATEGORY_ORDER.map((c) => el("span.scoring-key",
        el("i.scoring-dot.seg-" + c),
        CATEGORY_ICON[c] + " " + CATEGORY_LABEL[c],
        el("b", " " + CATEGORY_WEIGHT[c]),
      ))),
      line ? el("p.scoring-now", el("b", line.slice(0, line.indexOf(": ") + 2)), line.slice(line.indexOf(": ") + 2)) : null,

      sections((s) => [
        el("h2.sec-title", s.heading),
        ...(s.bullets ? s.bullets : [s.text]).map((text) => el("p.scoring-line", text)),
      ]),

      el("button.tap", { onclick: () => sheet.close() }, words.button),
    );
  }
}
