// editor.js — adding and changing a habit.
//
// The form is ordered by what the answers depend on: what you're tracking decides the units and
// whether a watch can fill it in, the direction decides whether the number is a floor or a
// ceiling, and the cadence decides what a miss even means. Asking for the target first — the
// obvious opening question — would mean asking "how many?" before "how many of what, how often?".

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { aimLabel, oftenLabel, perLabel, startingLabel, countsUnder, daysNote } from "../editorv2.js";
import { confirmSheet } from "./confirmsheet.js";
import { saveHabit, deleteHabit, bindSource, setGoals } from "../store.js";
import { sourceFor, isTracking } from "../habits.js";
import { goalToShow, habitFields, matchRetired } from "../edits.js";
import { countHabitLogs } from "../roster.js";
import { uuid } from "../id.js";
import { caps } from "../bridge.js";
import { phoneFeeds, bindingToSave, phoneNote } from "../tracking.js";
import {
  categoryFor, CATEGORY_LABEL, CATEGORY_ICON, CATEGORY_WEIGHT, CATEGORY_ORDER,
} from "../score.js";
import {
  METRIC, SOURCE, AT_LEAST, AT_MOST, AGGREGATE, VISIBILITY, PERIOD, PAUSE_METRICS,
  HEALTH_METRICS, AUTOMATIC_SOURCES, sourceForDevice, SCORED_METRICS, PHONE_ESTIMATED,
} from "../schema.js";

/**
 * The kinds of thing a habit can measure.
 *
 * A preset rather than a pile of dropdowns, because metric, direction and aggregation are not
 * independent choices — "steps" is a running total you want more of, "puffs" is a count of
 * separate events you want fewer of, and letting someone combine those freely mostly produces
 * habits that silently never work.
 */
const TYPES = [
  {
    key: "steps", label: "Steps", icon: "👟", metric: METRIC.STEPS,
    direction: AT_LEAST, aggregate: AGGREGATE.LAST, unit: "steps", step: 500,
    start: 10000, period: PERIOD.DAY,
  },
  {
    key: "sleep", label: "Sleep", icon: "😴", metric: METRIC.SLEEP,
    direction: AT_LEAST, aggregate: AGGREGATE.LAST, unit: "hours", step: 0.25,
    start: 420, period: PERIOD.DAY,
    toInput: (v) => Math.round((v / 60) * 100) / 100, fromInput: (v) => Math.round(v * 60),
  },
  {
    // SUM, not LAST, because puffs are counted AS THEY HAPPEN — a tap at a time through the day,
    // which is how the card is actually used. Taking the last reading would keep only the final
    // tap and report a day of eighty as one.
    key: "puffs", label: "Vape puffs", icon: "💨", metric: METRIC.PUFFS,
    direction: AT_MOST, aggregate: AGGREGATE.SUM, unit: "puffs", step: 5,
    start: 80, period: PERIOD.DAY,
  },
  {
    // Fed by Pause itself. Not a watch metric and not really a manual one either — the phone
    // running the intervention screen is the only thing that can answer it, which is most of the
    // reason the two apps became one.
    //
    // "Locked apps", not "Screen time", and the name is the honest one rather than the familiar
    // one. It has only ever counted minutes inside the apps you asked to be slowed — never the
    // whole device — and calling that "screen time" on a leaderboard invites two wrong readings:
    // that a map, a book or a call costs you points, and that somebody who locks nothing is
    // winning it. A phone is useful. This measures the part of it you said you wanted less of.
    key: "screen", label: "Locked apps", icon: "📱", metric: METRIC.SCREEN_MINUTES,
    direction: AT_MOST, aggregate: AGGREGATE.LAST, unit: "minutes", step: 15,
    start: 120, period: PERIOD.DAY,
  },
  {
    // Weekly, because that is how anybody actually says it. "Exercise three times a week" is not
    // "exercise 0.43 times a day", and a daily version marks every rest day a failure.
    key: "sessions", label: "Workouts", icon: "🏋", metric: METRIC.SESSIONS,
    direction: AT_LEAST, aggregate: AGGREGATE.SUM, unit: "times", step: 1,
    start: 3, period: PERIOD.WEEK,
  },
  {
    // Calories, which Health Connect already reads and nothing could yet ask it for.
    //
    // Sits next to Workouts because that is where it was asked for and where it belongs: the two
    // answer the same question from opposite ends — how often you trained, and how hard.
    //
    // ACTIVE calories, not total, which is the figure Health Connect aggregates and the only one
    // worth a goal: total includes lying still being alive, so a target on it is mostly a target
    // on having a body. LAST rather than SUM for the same reason steps are — the provider
    // re-reports the day's running total on every poll, and adding those up multiplies the day.
    //
    // NOT scored, and that is the group's own rule rather than an oversight. SCORED_METRICS is
    // six events chosen so everybody is judged on the same arithmetic; a metric only some watches
    // answer would re-weight the day for whoever added it. It still gets a card, a streak, badges
    // and a history screen. It just does not move the standings, and the editor says so.
    key: "calories", label: "Calories burned", icon: "🔥", metric: METRIC.ACTIVE_CALORIES,
    direction: AT_LEAST, aggregate: AGGREGATE.LAST, unit: "kcal", step: 50,
    start: 400, period: PERIOD.DAY,
  },
  {
    // A savings target is one question asked at the end of the month, not a daily interrogation.
    key: "amount", label: "Savings", icon: "💰", metric: METRIC.AMOUNT,
    direction: AT_LEAST, aggregate: AGGREGATE.LAST, unit: "", step: 100,
    start: 1000, period: PERIOD.MONTH,
  },
  {
    key: "custom", label: "Something else", icon: "◆", metric: null,
    direction: AT_LEAST, aggregate: AGGREGATE.SUM, unit: "times", step: 1,
    start: 1, period: PERIOD.DAY,
  },
];

/** ISO weekdays, Monday first, which is how a week is spoken here. */
const WEEKDAYS = [
  [1, "M"], [2, "T"], [3, "W"], [4, "T"], [5, "F"], [6, "S"], [7, "S"],
];

const CADENCES = [
  { period: PERIOD.DAY, label: "Every day", note: "Judged one day at a time." },
  { period: PERIOD.WEEK, label: "Weekly", note: "Which days don't matter — only the total." },
  { period: PERIOD.MONTH, label: "Monthly", note: "One question, asked at the end of the month." },
];

const typeOf = (habit) =>
  TYPES.find((t) => t.metric && t.metric === habit?.metric) || TYPES[TYPES.length - 1];

/** Could anything ever read this metric, on any device? */
const couldBeAutomatic = (metric) => HEALTH_METRICS.has(metric) || PAUSE_METRICS.has(metric);

const toInput = (type, v) => (type.toInput ? type.toInput(v) : v);
const fromInput = (type, v) => (type.fromInput ? type.fromInput(v) : Math.round(v));

/**
 * The four categories, what they are worth, and which habits land in each.
 *
 * ---- Why this is a picture ----
 *
 * It used to be a line naming this habit's category and a sentence saying "split 40 / 30 / 15 / 15
 * across the four categories". Both facts were true and neither was usable: the sentence gives you
 * four numbers with nothing to attach them to, and nowhere on the screen said which habits make up
 * a category — so "Discipline is 30" tells you nothing about whether adding this habit changes
 * anything, or what happens to that 30 if you skip it.
 *
 * The thing somebody actually wants to know here is "what is my day made of, and where does this
 * one sit in it". So: all four, in weight order, sized by their weight, with the habits named in
 * each and the one being edited lit up.
 *
 * The weights are the group's and are not editable here, which is why this is a diagram and not a
 * form. It is answering a question, not asking one.
 */
function categoryMap(metric, plain = false) {
  const mine = categoryFor({ metric });
  const counts = SCORED_METRICS.has(metric);

  // Named off the presets, so this cannot drift from what the picker offers. Custom is left out
  // deliberately — it is the one type that never lands in a category.
  const inCategory = (cat) => TYPES.filter(
    (t) => t.metric && SCORED_METRICS.has(t.metric) && categoryFor({ metric: t.metric }) === cat,
  );

  return el("div.catmap",
    CATEGORY_ORDER.map((cat) => {
      const here = counts && cat === mine;
      return el("div.catrow.c-" + cat + (here ? ".is-mine" : ""),
        el("div.catrow-head",
          plain ? null : el("span.catrow-icon", CATEGORY_ICON[cat]),
          el("span.catrow-name", CATEGORY_LABEL[cat]),
          el("span.catrow-weight", String(CATEGORY_WEIGHT[cat])),
        ),
        // The bar is the weight. Four numbers in a row are four numbers; four bars are a shape you
        // read once and remember, and 40 being wider than 15 is the whole point of the split.
        el("div.catbar", el("i", { style: "width:" + CATEGORY_WEIGHT[cat] + "%" })),
        el("div.catrow-habits", inCategory(cat).map((t) =>
          el("span.cattag" + (counts && t.metric === metric ? ".on" : ""),
            plain ? t.label : t.icon + " " + t.label))),
      );
    }),

    el("p.note-inline", counts
      ? "Every day is worth 100, split like this. A category you're not tracking is left out and "
        + "the rest grow to fill it — so skipping one never costs you XP, it just means the "
        + "others carry more."
      // Said here rather than discovered later. Somebody adding a habit of their own is entitled
      // to know before they set a goal against it that it is not part of the contest.
      : "This one is yours alone — it sits outside all four. It shows on Today and keeps its "
        + "streak, and it counts towards nobody's score. The board is the six above."),
  );
}

export function openEditorSheet(host, { state, habitId, me, today, onDone, v2 = false }) {
  let saved = false;
  const sheet = openSheet(host, { onClose: () => onDone({ saved }), variant: v2 ? "v2" : null });

  const existing = habitId ? state.habits.get(habitId) : null;
  const type0 = existing ? typeOf(existing) : TYPES[0];
  const startId = habitId || uuid();

  const form = {
    habitId: startId,
    isNew: !existing,
    name: existing?.name || "",
    type: type0,
    // No `direction`, `period`, `category` or `scored` on the form any more. All four are facts
    // about the KIND of habit rather than choices: a vape goal is a ceiling, workouts are counted
    // by the week, screen time is Discipline. Asking produced combinations nobody wanted — "at
    // least 20 puffs a day" was two taps away — and made the same habit score differently for two
    // people. They are shown, from the type, and not offered.
    // The preset's own starting point. Every type used to share one, and it was 1 — so opening
    // the editor and pressing Add gave you a goal of one step a day, and picking "Screen time"
    // gave you a one-minute daily ceiling you would fail every day for the rest of your life.
    // MY number, not the group's, and the one I last SET rather than the one in force today —
    // see goalToShow. Using the in-force number here is what made a saved change look like it had
    // not saved: goal changes start counting tomorrow, so reopening showed the old figure.
    target: toInput(type0, existing
      ? goalToShow(state, existing, me, today)
      : type0.start),
    // Whether this habit is fed by a sensor or typed in. A CHOICE, not an inference: it decides
    // how every quiet day this member ever has is judged, and the leaderboard is built on that.
    //
    // Starts from what this device can do, narrowed by what was already recorded for this member.
    // The group's default alone never makes it true on a device that cannot deliver it. The one
    // exception is a browser looking at something the phone records: that opens as chosen, and
    // can still be tapped — see tracking.js.
    tracked: phoneHas(type0, startId) || (canTrackAutomatically(type0)
      && (existing ? AUTOMATIC_SOURCES.has(sourceFor(state, existing, me)) : true)),
    taper: !!existing?.taper,
    days: Array.isArray(existing?.days) && existing.days.length ? [...existing.days] : [1, 2, 3, 4, 5, 6, 7],
    tz: existing?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    dayStartHour: existing?.dayStartHour ?? 4,
    showCounts: false,
    error: "",
    busy: false,
  };

  /** Where this metric's numbers would actually come from, on the device reading this. */
  function deviceSource(type) {
    const c = caps();
    return sourceForDevice(type.metric, { pause: c.embedded, health: c.healthConnect });
  }

  /** Whether this is a browser and my phone records the habit as it would be saved. */
  function phoneHas(type, id) {
    const shape = existing && existing.metric === type.metric ? existing : {
      habitId: id, metric: type.metric, direction: type.direction,
      source: sourceForDevice(type.metric, { pause: true, health: true }),
    };
    return phoneFeeds(state, shape, me, caps());
  }

  /** What this device is even capable of, which is not the same as what you have chosen. */
  function canTrackAutomatically(type) {
    return deviceSource(type) !== SOURCE.MANUAL;
  }

  /** What the metric is, before anyone chooses how to feed it. */
  function metricNote(type) {
    if (type.metric === null) return "Anything you want to count. You'll set the units by name.";
    if (type.metric === METRIC.SCREEN_MINUTES) {
      return "Minutes inside the apps you've asked Goal Buddy to slow down — not your whole phone. "
        + "Maps, calls and anything you haven't locked cost you nothing.";
    }
    if (PAUSE_METRICS.has(type.metric)) return "Goal Buddy counts this on the phone it's installed on.";
    if (HEALTH_METRICS.has(type.metric)) return "A watch or phone can read this through Health Connect.";
    return "No sensor can read this one — it's yours to log.";
  }

  /**
   * The choice, rather than the guess.
   *
   * This used to be inferred from the metric and stated back as a sentence, which read as
   * information and was actually a decision being taken on somebody's behalf. It is the decision
   * that says how every quiet day this person ever has is judged, and the whole board rests on
   * that, so they get to make it.
   *
   * "Automatically" only appears when THIS device can genuinely supply the metric. Offering it in
   * a browser, or on a phone with no Health Connect, would let someone promise a pipeline that
   * does not exist — and every miss they went on to have would be quietly excused as an outage.
   */
  function trackingChoice(type) {
    if (!couldBeAutomatic(type.metric)) {
      return el("div.chips", el("button.chip.on", { disabled: true }, "You log it"));
    }
    const can = canTrackAutomatically(type) || phoneHas(type, form.habitId);
    return el("div.chips",
      el("button.chip" + (form.tracked ? ".on" : ""), {
        disabled: !can,
        onclick: () => { if (can) { form.tracked = true; paint(); } },
      }, PAUSE_METRICS.has(type.metric) ? "Goal Buddy counts it"
        // Named for what would actually answer it on THIS device. Offering "My watch" to somebody
        // with no watch, and then quietly filling it in from the phone, is how a number nobody
        // asked for turns up on the board.
        : deviceSource(type) === SOURCE.PHONE ? "Estimate it for me"
        : "My watch"),
      el("button.chip" + (!form.tracked ? ".on" : ""), {
        onclick: () => { form.tracked = false; paint(); },
      }, "I log it myself"),
    );
  }

  /** Why the choice matters, said in terms of the consequence rather than the mechanism. */
  function trackingNote(type) {
    if (couldBeAutomatic(type.metric) && phoneHas(type, form.habitId)) return phoneNote(form.tracked);
    if (couldBeAutomatic(type.metric) && !canTrackAutomatically(type)) {
      return PAUSE_METRICS.has(type.metric)
        ? "Only Goal Buddy on your phone can count this, and you're not in it right now — so this one "
          + "is yours to log here."
        : "This device can't read health data, so this one is yours to log here. On a phone with "
          + "Health Connect you can switch it over.";
    }
    if (PHONE_ESTIMATED.has(type.metric) && deviceSource(type) === SOURCE.PHONE) {
      return "No watch on this phone — but it can work this one out on its own.";
    }
    if (form.tracked && deviceSource(type) === SOURCE.PHONE) {
      // Said in full, before anybody is scored on it. A guess presented as a measurement is the
      // fastest way to lose somebody's trust in every other number on the screen.
      return "From how long your phone is left alone overnight — the last time you put it down to "
        + "the first time you unlock it. It's an estimate, and it's marked as one everywhere it "
        + "appears. A night it can't read counts as \"no data\", never as a miss.";
    }
    if (form.tracked) {
      return "Days it reports nothing count as \"no data\" rather than a miss, so a watch that "
        + "stops doesn't cost you the board.";
    }
    return form.type.direction === AT_MOST
      ? "A day you don't log counts as a miss — log a zero for a clean day."
      : "A day you don't log counts as a miss.";
  }

  function paint() {
    if (v2) return paintV2();
    // Everything structural is read off the type, every repaint. Nothing below can drift from it,
    // because there is no second copy to drift.
    const t = form.type;
    const reduce = t.direction === AT_MOST;
    const cadence = CADENCES.find((c) => c.period === t.period);
    const category = categoryFor({ metric: t.metric });
    const counts = SCORED_METRICS.has(t.metric);

    sheet.paint(
      el("div.form",
        el("h1", form.isNew ? "New habit" : "Edit habit"),

        el("label.field",
          el("span.field-label", "Name"),
          el("input", {
            value: form.name, placeholder: t.label,
            oninput: (e) => { form.name = e.target.value; },
          }),
        ),

        el("h2.sec-title", "What are you tracking?"),
        el("div.chips", TYPES.map((x) => el("button.chip" + (x.key === t.key ? ".on" : ""), {
          onclick: () => {
            if (x.key === t.key) return; // re-tapping the current one would wipe what you typed
            // Adopt the preset's shape wholesale. Keeping the old direction against a new metric
            // is how you end up with "at least 20 puffs a day", and keeping a daily cadence
            // against a savings target is how you get asked about it every morning.
            form.type = x;
            form.target = toInput(x, x.start);
            form.tracked = phoneHas(x, form.habitId) || canTrackAutomatically(x);
            paint();
          },
        }, x.icon + " " + x.label))),
        el("p.note-inline", metricNote(t)),

        el("h2.sec-title", "How is it tracked?"),
        trackingChoice(t),
        el("p.note-inline", trackingNote(t)),

        el("h2.sec-title", "Your goal"),
        el("p.fact", reduce ? "Reduce — at most" : "Build — at least"),
        el("label.inline-field",
          el("input", {
            type: "number", step: t.step, min: "0", inputmode: "decimal",
            value: form.target,
            oninput: (e) => { form.target = e.target.value; },
          }),
          el("span", t.unit || "per period"),
        ),
        // Named as yours because it is, and because it did not used to be. This field wrote the
        // habit's own target, which every member without one of their own falls back to — so one
        // person adjusting their steps moved everybody's, and the only way to find out was to
        // notice your number had changed.
        el("p.note-inline",
          "Yours alone. Everyone sets their own, and the group only agrees on what is tracked."
          // Said on an edit, not on a creation, where there is no yesterday to protect. The goals
          // sheet has carried this line all along; the editor did not, so a change that correctly
          // took effect tomorrow looked like one that had not saved.
          + (form.isNew ? "" : " A change starts counting tomorrow — today is judged on what you "
            + "had already set, which is why nobody can rescue a bad day from here.")),
        reduce ? el("label.check",
          el("input", {
            type: "checkbox", checked: form.taper,
            onchange: (e) => { form.taper = e.target.checked; },
          }),
          el("span", "Lower it by one every week, until it reaches zero"),
        ) : null,

        el("h2.sec-title", "How often"),
        el("p.fact", cadence.label),
        el("p.note-inline", cadence.note),

        // Which days it applies to. Only for a daily habit, because that is the only place the
        // engine reads it: "three times a week" already says nothing about which three, and
        // printing Mon/Wed/Fri beside a weekly total would be a promise nothing keeps.
        cadence.period === PERIOD.DAY ? el("h2.sec-title", "Which days") : null,
        cadence.period === PERIOD.DAY ? el("div.chips.chips-days", WEEKDAYS.map(([n, label]) =>
          el("button.chip.chip-day" + (form.days.includes(n) ? ".on" : ""), {
            "aria-label": "Day " + n,
            onclick: () => {
              // Never allow zero days. A habit active on no days is EXEMPT for ever — it would sit
              // on the list looking tracked and quietly never be asked about again.
              const next = form.days.includes(n)
                ? form.days.filter((d) => d !== n)
                : [...form.days, n].sort();
              if (next.length) { form.days = next; paint(); }
            },
          }, label))) : null,
        cadence.period === PERIOD.DAY && form.days.length < 7
          ? el("p.note-inline", "The other days are rest days — they don't count against you.")
          : null,

        el("h2.sec-title", "Where it counts"),
        categoryMap(t.metric),



        form.error ? el("p.err", form.error) : null,
        el("button.tap", { onclick: submit, disabled: form.busy },
          form.busy ? "Saving…" : form.isNew ? "Add habit" : "Save changes"),
        !form.isNew ? el("button.link.danger", { onclick: remove }, "Delete this habit") : null,
      ),
    );
  }

  /** Adopt a preset's shape wholesale, which is the only safe way to change what is tracked. */
  function chooseType(x) {
    if (x.key === form.type.key) return; // re-tapping the current one would wipe what you typed
    form.type = x;
    form.target = toInput(x, x.start);
    form.tracked = phoneHas(x, form.habitId) || canTrackAutomatically(x);
    paint();
  }

  /** One read-only line of the facts card. */
  function fact(label, shown, note = null) {
    return el("div.ed-item",
      el("span.ed-item-label", el("span", label), note ? el("small", note) : null),
      el("span.ed-item-value", shown),
    );
  }

  /** "How yours is recorded", asked once, when the habit is made. Later it lives in My goal. */
  function trackingV2(t) {
    if (!couldBeAutomatic(t.metric)) return el("p.ed-hint.ed-mine", trackingNote(t));
    const can = canTrackAutomatically(t) || phoneHas(t, form.habitId);
    const auto = PAUSE_METRICS.has(t.metric) ? "Goal Buddy counts it"
      : deviceSource(t) === SOURCE.PHONE ? "Estimate it for me" : "My watch";
    return [
      el("p.ed-label", "How yours is recorded"),
      el("div.log-mode.ed-seg", { role: "group", "aria-label": "How yours is recorded" },
        el("button.log-mode-btn" + (form.tracked ? ".on" : ""), {
          type: "button", disabled: !can, "aria-pressed": form.tracked ? "true" : "false",
          onclick: () => { if (can) { form.tracked = true; paint(); } },
        }, auto),
        el("button.log-mode-btn" + (!form.tracked ? ".on" : ""), {
          type: "button", "aria-pressed": !form.tracked ? "true" : "false",
          onclick: () => { form.tracked = false; paint(); },
        }, "I log it myself")),
      el("p.ed-hint", trackingNote(t)),
    ];
  }

  /**
   * v2 (the shared-habit layer): the group's habit and nothing personal. What the kind fixes is a
   * card of facts; what the group can change is the name, the days, the taper, and retiring it.
   * A new habit also asks what it is, where everyone starts, and how yours is recorded.
   */
  function paintV2() {
    const t = form.type;
    const adding = !existing;
    sheet.paint(
      el("div.form.v2g.ed-v2",
        layerHeader({
          title: adding ? "Add a habit" : (form.name || t.label),
          sub: adding ? "For everyone in the group" : "Changes this habit for everyone in the group",
          onClose: () => sheet.close(), grabber: false,
        }),

        adding ? [
          el("p.ed-label", "What are you tracking?"),
          el("div.chips", TYPES.map((x) => el("button.chip" + (x.key === t.key ? ".on" : ""), {
            type: "button", "aria-pressed": x.key === t.key ? "true" : "false", onclick: () => chooseType(x),
          }, x.label))),
          el("p.ed-hint", metricNote(t)),
        ] : null,

        el("label.ed-name",
          el("span", "Name"),
          el("input", {
            value: form.name, placeholder: t.label,
            oninput: (e) => { form.name = e.target.value; },
          })),

        el("div.ed-card",
          fact("Aim", aimLabel(t.direction)),
          fact("How often", oftenLabel(t.period)),
          adding
            ? el("label.ed-item",
                el("span.ed-item-label", el("span", "Starting number"),
                  el("small", "Where everyone starts, you included. Each person can change theirs in My goal.")),
                el("span.ed-number",
                  el("input", {
                    type: "number", step: t.step, min: "0", inputmode: "decimal", value: form.target,
                    oninput: (e) => { form.target = e.target.value; },
                  }),
                  el("small", (t.unit ? t.unit + " " : "") + perLabel(t.period))))
            : fact("Starting number", startingLabel(t.metric, existing.target, t.period),
                "Where someone new starts. Yours is in My goal."),
          el("details.ed-counts",
            { open: form.showCounts, ontoggle: (e) => { form.showCounts = e.target.open; } },
            el("summary.ed-item",
              el("span.ed-item-label", el("span", "Counts under")),
              el("span.ed-item-value", countsUnder(t.metric))),
            categoryMap(t.metric, true)),
        ),

        t.period === PERIOD.DAY ? [
          el("p.ed-label", "Which days"),
          el("div.chips.chips-days", WEEKDAYS.map(([n, label]) =>
            el("button.chip.chip-day" + (form.days.includes(n) ? ".on" : ""), {
              type: "button", "aria-label": "Day " + n, "aria-pressed": form.days.includes(n) ? "true" : "false",
              onclick: () => {
                const next = form.days.includes(n) ? form.days.filter((d) => d !== n) : [...form.days, n].sort();
                if (next.length) { form.days = next; paint(); }
              },
            }, label))),
          el("p.ed-hint", daysNote(form.days)),
        ] : null,

        t.direction === AT_MOST ? el("div.ed-card",
          el("div.ed-item",
            el("span.ed-item-label", el("span", "Lower it each week"),
              el("small", "By one a week from the day each person starts, down to zero")),
            el("button.ed-switch", {
              type: "button", role: "switch", "aria-label": "Lower it each week",
              "aria-checked": form.taper ? "true" : "false",
              onclick: () => { form.taper = !form.taper; paint(); },
            }))) : null,

        adding
          ? trackingV2(t)
          : el("p.ed-hint.ed-mine", "Your own number, your reminder and how yours is recorded are in My goal."),

        form.error ? el("p.err", form.error) : null,
        el("button.v2-cta.is-block", { type: "button", onclick: submit, disabled: form.busy },
          form.busy ? "Saving…" : adding ? "Add for everyone" : "Save for everyone"),
        existing
          ? el("div.ed-retire",
              el("button.v2-link.is-danger", { type: "button", onclick: remove }, "Retire this habit"),
              el("span", "History is kept and anyone can bring it back"))
          : null,
      ),
    );
  }

  async function submit() {
    if (form.busy) return;
    // Your own number, and how yours is recorded, are written only when this screen asked for them:
    // always in the old editor, and in v2 only for a new habit. A v2 edit changes the group's habit
    // and nothing of yours, so renaming one from a browser cannot quietly switch you to logging it
    // by hand.
    const personal = !v2 || !existing;
    const raw = Number(form.target);
    if (personal && (!Number.isFinite(raw) || raw <= 0)) {
      form.error = "Give it a goal greater than zero.";
      return paint();
    }
    // Re-adding a habit you deleted should bring the SAME one back, not fork a new id and strand
    // its history — the exact tangle that made a delete feel like data loss. If a new habit
    // matches a retired one by name and metric, offer to restore it (reuse its id, so its entries
    // reattach) instead of minting a fresh one. Confirmed, because a reused name can be deliberate.
    if (form.isNew) {
      const t0 = form.type;
      // Matched on the name as it will be SAVED — the placeholder label when the field is blank —
      // so the offer appears exactly when the new habit would collide with a retired one.
      const match = matchRetired(state, form.name.trim() || t0.label, t0.metric);
      if (match) {
        const [rid, r] = match;
        const kept = countHabitLogs(state, rid);
        const bring = await confirmSheet(document.body, {
          title: "Bring back \u201c" + (r.def.name || t0.label) + "\u201d?",
          body: "You deleted this habit"
            + (kept ? " with " + kept + (kept === 1 ? " entry" : " entries") : "")
            + ". Bring that one back so its history comes with it, or start a brand-new one instead.",
          confirmLabel: "Bring it back",
          cancelLabel: "Start fresh",
          v2,
        });
        if (bring) { form.habitId = rid; form.isNew = false; }
      }
    }

    form.busy = true; form.error = ""; paint();
    try {
      const t = form.type;
      // Shaped by habitFields, which is where the one rule that matters lives: `target` is the
      // seed and is written only when the habit is born. See edits.js.
      await saveHabit(form.habitId, habitFields({
        isNew: form.isNew,
        name: form.name.trim() || t.label,
        type: t,
        target: fromInput(t, raw),
        taper: t.direction === AT_MOST && form.taper,
        days: t.period === PERIOD.DAY ? form.days : [1, 2, 3, 4, 5, 6, 7],
        tz: form.tz,
        dayStartHour: form.dayStartHour,
        category: categoryFor({ metric: t.metric }),
        // Not asked here any more: what the group sees of YOUR number is yours, and this screen
        // writes the group's copy of the habit. The habit still carries one, as the fallback every
        // row written before this relies on — see visibilityFor.
        visibility: existing?.visibility || VISIBILITY.FULL,
        // The habit's own default is the BEST source the metric could ever have, because it is
        // the group's answer rather than this device's — somebody joining later on a phone that
        // can read it should not inherit whatever this browser happened to be able to do.
        source: sourceForDevice(t.metric, { pause: true, health: true }),
      }));
      if (personal) {
        // And the number itself, as a goal of this member's own — the same event Your goals writes.
        //
        // Written every time, including on creation, so that nobody is ever left running on the
        // seed. That is the state this bug lived in: with no goal of your own you inherit the
        // habit's, and the habit's is one number the whole group shares.
        await setGoals([{
          habitId: form.habitId,
          target: fromInput(t, raw),
          // Editing a habit is not opting back into one you had left. Read what is already true
          // rather than assuming the person in this screen is signed up.
          active: existing ? isTracking(state, existing, me) : true,
        }]);

        // The binding is this member's own answer, and now it is the one they actually gave. It is
        // written on every save rather than only on the first, because changing your mind about how
        // a habit is fed is exactly the kind of thing people do in an edit screen. A browser
        // leaves what the phone records alone unless "I log it" was chosen — see tracking.js.
        const source = bindingToSave({
          here: deviceSource(t), auto: form.tracked, phone: phoneHas(t, form.habitId),
        });
        if (source) await bindSource(form.habitId, source);
      }
      saved = true;
      sheet.close();
    } catch (err) {
      form.error = "Couldn't save: " + (err && err.message ? err.message : err);
      form.busy = false;
      paint();
    }
  }

  async function remove() {
    // Logs are left alone on purpose: a deleted habit stops being tracked, but the history stays
    // in the log, so bringing it back does not start anyone from zero.
    const named = form.name || "this habit";
    const sure = await confirmSheet(document.body, v2
      ? {
          title: "Retire " + named + "?",
          // No promise of a way back: Settings no longer has a Retired list to bring one back from.
          body: "It goes for the whole group. Its past entries are kept.",
          confirmLabel: "Retire it",
          v2: true,
        }
      : {
          title: "Delete " + named + "?",
          // The current screens' menu has no Retired list either; what brings it back is adding a
          // habit with the same name, which offers it (matchRetired, below).
          body: "It goes for the whole group — everyone will see it disappear. Its past entries are "
            + "kept, and adding a habit with the same name brings it back with all of them.",
          confirmLabel: "Delete it",
        });
    if (!sure) return;
    await deleteHabit(form.habitId);
    saved = true;
    sheet.close();
  }

  paint();
}
