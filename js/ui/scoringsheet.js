// scoringsheet.js — how the game works, on one screen.
//
// ---- Why this exists ----
//
// Reported as: "there are lots of numbers, 29 of 47 is not easily understandable, it comes across
// convoluted." Every one of those numbers is correct and most of them are explained somewhere —
// in a note under the thing, in a comment in the source, in a sentence that appears only when a
// particular condition is met. What was missing is the one place that says the whole rule once,
// so the numbers stop being separate puzzles.
//
// ---- The thing that actually confuses people ----
//
// 47. Core fitness is worth 40, and the screen says "of 47", and nothing on it is wrong. A
// category with nothing to judge hands its points to the others, so on a day when Savings has not
// closed, the remaining three share its 15. That rule is good — it is what stops somebody running
// two categories being scored out of 55 — and it is invisible, because all anybody sees is a
// weight that moved.
//
// So this screen explains the rule AND shows what it did to the reader's own day, with their real
// numbers. An abstract rule plus today's actual arithmetic is the difference between reading an
// explanation and recognising one.
//
// ---- Why it is short ----
//
// Because the complaint was that there is too much to take in. Six answers, in the order somebody
// actually asks them, and nothing about grace tokens or taper — those have their own screens and
// putting them here would recreate the problem in a new place.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import {
  dayScore, CATEGORY_WEIGHT, CATEGORY_LABEL, CATEGORY_ICON, CATEGORY_ORDER, BONUS_CAP,
} from "../score.js";
import { TAPER_MISS_LIMIT } from "../habits.js";
import { XP, XP_LONG, ordinal } from "./format.js";

/** Joins names the way a person would say them. */
function nameList(names) {
  if (names.length <= 1) return names[0] || "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

/** "— from the 20th to the 19th —", or "by the calendar month" when seasons are not on a schedule. */
function monthSpan(state) {
  const rules = state && state.meta && Array.isArray(state.meta.seasonRules) ? state.meta.seasonRules : [];
  const every = [...rules].reverse().map((r) => r && r.every).find((d) => Number.isInteger(d) && d >= 2);
  if (!every) return "by the calendar month";
  return "\u2014 from the " + ordinal(every) + " to the " + ordinal(every - 1) + " \u2014";
}

export function openScoringSheet(host, { state, me, today, onDone, v2 = false }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: v2 ? "v2" : null });

  // Their own day, so the example is theirs. Falls back to the plain rule if there is nothing to
  // score yet — a worked example with no numbers in it is worse than no worked example.
  const scored = (() => {
    try { return dayScore(state, me, today); } catch { return null; }
  })();
  const cats = (scored && scored.categories) || [];
  const quiet = cats.filter((c) => !c.eligible || c.share <= 0);
  const live = cats.filter((c) => c.eligible && c.share > 0);
  // The one that visibly grew, which is the number that prompted all this.
  const grown = live.find((c) => Math.round(c.share) > CATEGORY_WEIGHT[c.category]);

  const total = CATEGORY_ORDER.reduce((sum, c) => sum + CATEGORY_WEIGHT[c], 0);

  sheet.paint(
    el("div.form.scoring" + (v2 ? ".v2g" : ""),
      v2
        ? layerHeader({ title: "How scoring works", sub: "Six answers, in the order people ask them", onClose: () => sheet.close(), grabber: false })
        : el("div.sheet-head", el("span.sheet-title", "How scoring works")),

      // ---- 1. the anchor -------------------------------------------------
      el("h2.sec-title", "A day is worth 100 " + XP),
      el("p.scoring-line",
        XP + " is " + XP_LONG + ". Every day is worth a hundred of them, for everybody. What "
        + "changes is how those hundred are split."),

      el("div.scoring-split", CATEGORY_ORDER.map((c) => el("i.scoring-seg.seg-" + c, {
        style: "flex:" + CATEGORY_WEIGHT[c],
        title: CATEGORY_LABEL[c] + " " + CATEGORY_WEIGHT[c],
      }))),
      el("div.scoring-keys", CATEGORY_ORDER.map((c) => el("span.scoring-key",
        el("i.scoring-dot.seg-" + c),
        (v2 ? "" : CATEGORY_ICON[c] + " ") + CATEGORY_LABEL[c],
        el("b", " " + CATEGORY_WEIGHT[c]),
      ))),

      // ---- 2. inside a category ------------------------------------------
      el("h2.sec-title", "Habits share their category"),
      el("p.scoring-line",
        "Two habits in Discipline means each is worth half of "
        + CATEGORY_WEIGHT.discipline + ". Three means a third each. "
        + "Adding a habit does not add " + XP + " — it splits what is already there."),

      // ---- 3. the 47 -----------------------------------------------------
      el("h2.sec-title", "Savings is one number, judged once, worn all month"),
      el("p.scoring-line",
        "Savings runs with the season " + monthSpan(state) + " and is not a pace. Log what you "
        + "saved and every day of that month scores on it \u2014 the days before you logged as well as "
        + "the days after. Until you log, those days sit at 0 of " + CATEGORY_WEIGHT.money + "."),

      el("h2.sec-title", "A category with nothing to judge hands its " + XP + " over"),
      el("p.scoring-line",
        "A category nobody is tracking, or one that is away today, is not scored out of. Its share "
        + "is spread among the rest \u2014 so the day is still worth exactly a hundred, and a category "
        + "can be worth more than its usual number."),

      // Their own day, which is the whole point of doing this here rather than in a help article.
      quiet.length && quiet.length < cats.length
        ? el("p.scoring-now",
            el("b", "Today: "),
            nameList(quiet.map((c) => CATEGORY_LABEL[c.category]))
            + (quiet.length === 1 ? " is not being judged" : " are not being judged")
            + (grown
              ? ", so " + CATEGORY_LABEL[grown.category] + " is worth "
                + Math.round(grown.share) + " instead of " + CATEGORY_WEIGHT[grown.category] + "."
              : ", so the rest carry the hundred between them."))
        : null,

      // ---- 4. the two numbers on the board -------------------------------
      el("h2.sec-title", "One currency, three sizes"),
      el("p.scoring-line",
        "A day is worth exactly a hundred. A week is its days added up, out of 700. A season is "
        + "its days added up too — a month of them. Every number on the board is " + XP + "; only "
        + "the size of the pot changes."),
      el("dl.scoring-defs",
        el("dt", "of 100"),
        el("dd", "Today. What the day has earned so far, out of the hundred it is worth. Each "
          + "card underneath says what that habit is worth and how much of it you have taken."),
        el("dt", XP),
        el("dd", "The week, out of 700 — and the season, which adds every day you play. A day "
          + "you did not play adds nothing, so showing up is worth " + XP + " on its own."),
        el("dt", "a day"),
        el("dd", "The small print: your average. \"85 a day\" is how the week is going; the total "
          + "beside it is where you stand."),
      ),

      // ---- 5. bonus -------------------------------------------------------
      el("h2.sec-title", "Beating a goal earns a bonus"),
      el("p.scoring-line",
        "Up to " + Math.round((BONUS_CAP - 1) * 100) + " a day for beating your goals, shown beside "
        + "the total and never inside it — a day is worth exactly a hundred, and the number "
        + "everybody reads has to mean the number everybody agreed to. It stays inside its "
        + "category: a big Steps day cannot pay for a blown Locked-apps day. Rest & recovery "
        + "earns none — sleeping past your goal is not an achievement to pay for, and paying "
        + "for it would make a low sleep goal the cheapest way up the board. "
        // Only with a taper switched on. Writing the rules document caught this line claiming
        // that any three misses forfeit the bonus; bonusForfeited is gated on a taper being HELD,
        // so without one, missed days cost those days and nothing more.
        + "If you have a taper on and miss " + TAPER_MISS_LIMIT + " days of a week, it holds "
        + "for a week and no bonus is earned on anything while it does."),

      // ---- 6. what is left out --------------------------------------------
      el("h2.sec-title", "Days nobody asked you about do not count"),
      el("p.scoring-line",
        "Rest days, travel, and days a sensor reported nothing are left out of the score entirely "
        + "\— not marked as failures. You are measured on the days you were actually asked to show "
        + "up, which is why two people can have different numbers of days scored in the same week."),

      el("button.tap", { onclick: () => sheet.close() }, "Got it"),
    ),
  );
}
