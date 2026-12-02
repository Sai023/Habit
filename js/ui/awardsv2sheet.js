// ui/awardsv2sheet.js — the layers Me opens about winning things, and the two moments.
//
//   openAwardsSheet     the case: the medal held now, the four streak medals, each habit's four
//   openLevelV2Sheet    your level: the crest, the distance, the crest ladder, your records, the rules
//   openAwardMoment     a streak medal was won (the morning after the day that won it)
//   openLevelMoment     a new level (the morning it banked)
//
//   openAwardDetail     a medal you have won, opened from the case: what it was, when, and how it stands
//
// The words come from awardsv2.js and me.js (tested); the medals from medal.js.

import { el } from "../dom.js";
import { openSheet, visibleHeight } from "./sheet.js";
import { layerHeader, closeIcon } from "./layer.js";
import { awards } from "../awards.js";
import { onGoalStreak } from "../summary.js";
import { lifetime, titleBand } from "../levels.js";
import {
  heroAward, majorLadder, habitRow, crestLadder, crestFor, levelMoment, awardMoment, materialName,
  heldTier, streakDetail, habitDetail,
} from "../awardsv2.js";
import { levelHead, recentPace, weekName, sinceMonth, shortDate, runText } from "../me.js";
import { medal, tiltedMedal } from "./medal.js";

const meter = (frac, cls = "") => el("span.v2-me-meter" + cls, { "aria-hidden": "true" },
  el("i.v2-me-meter-fill", { style: "width:" + Math.round(Math.max(0, Math.min(1, frac)) * 100) + "%" }));

/** The case. Layer 1 from Me (and from the Board's Awards link while v2 is on). */
export function openAwardsSheet(host, { state, me, today, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2" });
  const { major, habits, earned } = awards(state, me, today);
  const streak = onGoalStreak(state, me, today);
  const hero = heroAward(major, streak);
  const ladder = majorLadder(major, streak);

  // A medal you have won can be opened; one you have not is an empty place, and stays one. What each says
  // is awardsv2.js's (streakDetail, habitDetail); this only decides which are buttons and opens the layer.
  const show = (detail, opener) => openAwardDetail(host, { detail, opener });
  const held = heldTier(major, streak);
  // The medal held now is the case's focal point, and the first one anybody taps.
  const heroMedal = hero.material
    ? tiltedMedal(hero.material, { size: 150, plaque: hero.days, label: held ? "" : hero.title + " medal" }, { rx: 10, ry: -18 })
    : el("span.medal-stage.is-flat", medal(null, { size: 150, frac: hero.progress ? hero.progress.frac : 0, label: "No medal held" }));

  sheet.paint(
    el("div.v2-awards",
      layerHeader({ title: "Awards", sub: earned ? earned + " won · tap a medal to see what it took" : "Nothing won yet", onClose: () => sheet.close(), grabber: false }),

      el("div.v2-awards-hero",
        hero.material && held
          ? el("button.v2-award-tap", {
            type: "button", "aria-label": hero.title + " medal, held now", "aria-haspopup": "dialog",
            onclick: (e) => show(streakDetail(held, { streak, today }), e.currentTarget),
          }, heroMedal)
          : heroMedal,
        el("h3.v2-awards-title", hero.title),
        el("p.v2-awards-sub", hero.sub),
        hero.progress
          ? el("div.v2-awards-next", meter(hero.progress.frac, ".is-short"), el("b", hero.progress.text))
          : null,
      ),

      el("div.v2-sec-head", el("b", "Every habit on goal"), el("span", "the group sees these")),
      el("div.v2-ladder", ladder.map((c, i) => {
        const tier = major[i];
        // One cell, drawn the same whether it can be opened or not.
        const cell = (tag, attrs, label) => el(tag + ".v2-ladder-cell.is-" + c.kind, attrs,
          medal(c.material, { size: 62, frac: c.frac, label }),
          el("b", c.label),
          el("span", c.state));
        if (!c.material) return cell("div", null, c.label + ": " + c.state);
        return cell("button", {
          type: "button", "aria-haspopup": "dialog",
          "aria-label": tier.name + " medal, " + (c.kind === "next" ? "won before, earning it again" : tier.times > 1 ? "won ×" + tier.times : "won"),
          onclick: (e) => show(streakDetail(tier, { streak, today }), e.currentTarget),
        }, "");
      })),

      habits.length
        ? [
            el("div.v2-sec-head", el("b", "One habit at a time"), el("span", "yours alone")),
            el("div.v2-habit-awards", habits.map((h) => {
              const habit = state.habits.get(h.habitId);
              const row = habitRow(h, habit);
              return el("div.v2-habit-award",
                el("span.v2-habit-award-text", el("span", row.name), el("span.v2-habit-award-run", row.run)),
                el("span.v2-habit-award-medals", row.cells.map((c, j) => {
                  const level = h.levels[j];
                  const picture = (label) => medal(c.material, { size: 40, emblem: row.emblem, frac: c.frac, label });
                  if (!c.material) {
                    return el("span.v2-habit-medal.is-" + c.kind,
                      picture(c.label + (c.kind === "next" ? ", " + Math.round(c.frac * 100) + "% there" : ", not won yet")));
                  }
                  return el("button.v2-habit-medal.is-" + c.kind, {
                    type: "button", "aria-haspopup": "dialog",
                    "aria-label": h.name + ", " + runText(level.at, h.period) + " medal, " + (level.times > 1 ? "won ×" + level.times : "won")
                      + (c.kind === "next" ? ", " + Math.round(c.frac * 100) + "% there again" : ""),
                    onclick: (e) => show(habitDetail(h, j, habit, { today }), e.currentTarget),
                  }, picture(""));
                })),
              );
            })),
          ]
        : null,

      el("p.v2-awards-note", "Streak medals are won by meeting every category you were asked about, every day, and the group is told. A habit's own medals are never announced."),
    ),
  );
  return sheet;
}

/** The popup that is open, so a medal tapped twice in a row opens it once. */
let openDetail = null;

/**
 * A medal you have won, opened from the case. [detail] is streakDetail's or habitDetail's. It is the
 * moment's own frame made smaller (the glow in the medal's colour, the medal posed, the same type) so a
 * medal looks the same whether it was just won or is being looked at, with what it took underneath.
 * [opener] is the button that was tapped: focus goes into the popup, and comes back to it on the way out.
 */
export function openAwardDetail(host, { detail, opener = null, onDone }) {
  if (openDetail) return openDetail;
  const sheet = openSheet(host, {
    variant: "v2.v2-award",
    label: detail.label,
    onClose: () => {
      openDetail = null;
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
      if (onDone) onDone();
    },
  });
  openDetail = sheet;
  const done = el("button.v2-cta.is-block", { type: "button", onclick: () => sheet.close() }, "Done");
  // The medal is drawn for the page it is on, so the whole popup, button included, fits a phone-sized page
  // without scrolling. A medal with a plaque is taller than one without.
  const room = visibleHeight();
  const size = room >= 700 ? 132 : room >= 600 ? 116 : 104;
  const stage = tiltedMedal(detail.material, { size, plaque: detail.plaque, emblem: detail.emblem }, { rx: -6, ry: 14, enter: true });
  stage.style.height = Math.round(size * (detail.plaque != null ? 1.16 : 1.04) + 8) + "px";
  sheet.paint(
    el("div.v2-award-detail.v2-cele-frame.is-" + detail.material,
      el("button.v2-close.v2-award-x", { type: "button", "aria-label": "Close", onclick: () => sheet.close() }, closeIcon()),
      el("p.v2-cele-eyebrow", detail.eyebrow),
      stage,
      el("h2.v2-cele-title", detail.title),
      el("p.v2-cele-head", detail.head),
      detail.more ? el("p.v2-cele-more", detail.more) : null,
      el("div.v2-award-facts", detail.facts.map((f) => el("div.v2-kv", el("span", f.label), el("b", f.value)))),
      el("p.v2-award-foot", detail.foot),
      el("div.v2-cele-actions", done),
    ),
  );
  done.focus({ preventScroll: true });
  return sheet;
}

/** Your level. Layer 1 from the crest on Me, or the level mark on Today. */
export function openLevelV2Sheet(host, { state, me, today, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2" });
  const life = lifetime(state, me, today);
  const head = levelHead(life, recentPace(state, me, today));
  const band = titleBand(life.level);
  const crests = crestLadder(life.level);
  const since = life.since ? " since " + sinceMonth(life.since, today) : "";

  const records = [
    life.bestDay ? ["Best day", life.bestDay.xp + " · " + shortDate(life.bestDay.day)] : null,
    life.bestWeek ? ["Best week", life.bestWeek.xp + " · " + weekName(life.bestWeek.week).replace("Week of ", "week of ")] : null,
    ["100% days", String(life.perfectDays || 0)],
    ["Days played", String(life.days || 0)],
  ].filter(Boolean);

  sheet.paint(
    el("div.v2-level",
      layerHeader({ title: head.title, sub: life.banked.toLocaleString() + " points" + since, onClose: () => sheet.close(), grabber: false }),
      el("div.v2-level-hero",
        el("span.medal-stage.is-flat", medal(crestFor(life.level), { size: 112, number: life.level, label: materialName(crestFor(life.level)) + " crest, Level " + life.level })),
        el("div.v2-level-hero-text",
          el("p.v2-level-sub", head.sub),
          el("span.v2-me-meter", { "aria-hidden": "true" },
            el("i.v2-me-meter-fill", { style: "width:" + head.pct + "%" }),
            head.tip ? el("i.v2-me-meter-tip", { style: "left:" + head.pct + "%;width:" + head.tip + "%" }) : null),
          life.today
            ? el("p.v2-level-today", "Today adds " + life.today + " at midnight" + (life.levelUpToday ? ", and that's Level " + (life.level + 1) : ""))
            : null,
        ),
      ),

      el("div.v2-sec-head", el("b", "Crests"), el("span", band.nextName ? band.nextName + " at Level " + band.nextAt : "Legend")),
      el("div.v2-crests", crests.map((c) => el("div.v2-crest" + (c.current ? ".is-current" : c.reached ? "" : ".is-ahead"),
        medal(c.material, { size: 44, number: c.at, label: materialName(c.material) + " crest from Level " + c.at }),
        el("span", materialName(c.material))))),

      el("div.v2-sec-head", el("b", "Your records")),
      el("div.v2-rows", records.map(([k, v]) => el("div.v2-kv", el("span", k), el("b", v)))),

      el("div.v2-sec-head", el("b", "How levels work")),
      el("ul.v2-rules",
        el("li", "Points only go up. A bad week costs nothing you have banked."),
        el("li", "A day banks at midnight, so today shows faint on the bar until then."),
        el("li", "Levels unlock nothing in the scoring. They are your own story, not a race.")),
    ),
  );
  return sheet;
}

/** The shared frame of a moment: a glow in the medal's colour, the medal posed, then the words. */
function moment(host, { glow, eyebrow, stage, title, head = null, more = null, foot = null, ladder = null, primary, onPrimary, secondary = null, onSecondary = null, onDone }) {
  const sheet = openSheet(host, { onClose: () => onDone && onDone(), variant: "v2.v2-cele" });
  sheet.paint(
    el("div.v2-cele-frame.is-" + glow,
      el("p.v2-cele-eyebrow", eyebrow),
      stage,
      el("h2.v2-cele-title", title),
      head ? el("p.v2-cele-head", head) : null,
      more ? el("p.v2-cele-more", more) : null,
      foot,
      ladder,
      el("div.v2-cele-actions",
        el("button.v2-cta.is-block", { type: "button", onclick: () => { sheet.close(); if (onPrimary) onPrimary(); } }, primary),
        secondary ? el("button.v2-link", { type: "button", onclick: () => { sheet.close(); if (onSecondary) onSecondary(); } }, secondary) : null),
    ),
  );
  return sheet;
}

/** A streak medal was won. [tier] is a majorAwards entry. */
export function openAwardMoment(host, { tier, onSeeAll, onDone }) {
  const m = awardMoment(tier);
  return moment(host, {
    glow: m.material,
    eyebrow: "New award",
    stage: tiltedMedal(m.material, { size: 200, plaque: m.days, label: m.title + " medal" }, { rx: -6, ry: 16, enter: true }),
    title: m.title,
    head: m.head,
    more: m.more,
    foot: el("p.v2-cele-told", "The group has been told"),
    primary: "Keep going",
    secondary: onSeeAll ? "See all awards" : null,
    onSecondary: onSeeAll,
    onDone,
  });
}

/** A new level. [from] the last level this device showed, so the words know what changed. */
export function openLevelMoment(host, { level, from, onDone }) {
  const m = levelMoment(level, from);
  const crests = crestLadder(level);
  return moment(host, {
    glow: m.material,
    eyebrow: "Level up",
    stage: tiltedMedal(m.material, { size: 190, number: level, label: materialName(m.material) + " crest, Level " + level }, { rx: -8, ry: -16, enter: true }),
    title: m.title,
    more: m.line,
    ladder: el("div.v2-crests.is-moment", crests.map((c) => el("div.v2-crest" + (c.current ? ".is-current" : c.reached ? "" : ".is-ahead"),
      medal(c.material, { size: 40, number: c.at }),
      el("span", String(c.at))))),
    primary: "Onwards",
    onDone,
  });
}
