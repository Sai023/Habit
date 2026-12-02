// scoringv2.test.mjs — what "How scoring works" says, how long it takes to say it, and that its numbers are the game's.
//
// Reviewed by eye on a phone as out of date and wordy, and it was both: 520 words in seven sections under
// a header promising "six answers", the hundred said five times, and the reasons behind each rule written
// for the people who built the game ("a currency", "the pot", "worn all month", "hands its XP over").
//
// So this holds the page to what a player needs. A budget on the copy, so a new rule has to make room by
// being short instead of being added to a wall. A budget on each sentence and each section. No words from
// the builders' side of the glass. Every rule the long page carried is still on the short one. And every
// number on it comes from the scoring engine, so changing a weight changes the page rather than
// contradicting it.

import assert from "node:assert/strict";
import {
  scoringWords, todayLine, legendRows, barParts, barLabel, monthPhrase, seasonStartDay, nameList,
} from "../js/scoringv2.js";
import { CATEGORY_WEIGHT, CATEGORY_LABEL, CATEGORY_ORDER, BONUS_CAP } from "../js/score.js";
import { TAPER_MISS_LIMIT } from "../js/habits.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

/** The numbers the game really runs on, as the sheet passes them. */
const REAL = { weights: CATEGORY_WEIGHT, bonusMax: Math.round((BONUS_CAP - 1) * 100), taperLimit: TAPER_MISS_LIMIT, every: 20 };

const wordsIn = (text) => String(text).split(/\s+/).filter(Boolean);
const sectionPieces = (s) => [s.heading, ...(s.text ? [s.text] : []), ...(s.bullets || [])];
/** Every piece of copy on the page, in reading order. */
const pieces = (w) => [w.title, w.claim, w.note, ...w.sections.flatMap(sectionPieces), w.button];
const everything = (w) => pieces(w).join(" ");
const real = scoringWords(REAL);
const all = everything(real);

// ---- how long ----

// What fits a minute of reading at 200 words a minute, with the reader's own habits and a line of their
// own arithmetic still to come on top (the browser test holds the whole page to its own budget).
const COPY_BUDGET = 250;
const SECTION_BUDGET = 60;
const SENTENCE_BUDGET = 22;
const HEADING_BUDGET = 6;

test("the copy fits a minute of reading", () => {
  const n = wordsIn(all).length;
  assert.ok(n <= COPY_BUDGET, "the copy is " + n + " words; the budget is " + COPY_BUDGET + ", and the page it replaced was 520");
});

test("no section is a wall", () => {
  for (const s of real.sections) {
    const n = wordsIn([...(s.text ? [s.text] : []), ...(s.bullets || [])].join(" ")).length;
    assert.ok(n <= SECTION_BUDGET, "'" + s.heading + "' is " + n + " words; the budget is " + SECTION_BUDGET);
  }
});

test("no sentence runs on", () => {
  for (const piece of pieces(real)) {
    for (const sentence of piece.split(/(?<=[.?!])\s+/)) {
      const n = wordsIn(sentence).length;
      assert.ok(n <= SENTENCE_BUDGET, "a sentence of " + n + " words: " + sentence);
    }
  }
});

test("a heading is a few words, so the page can be scanned", () => {
  for (const s of real.sections) {
    const n = wordsIn(s.heading).length;
    assert.ok(n <= HEADING_BUDGET, "'" + s.heading + "' is " + n + " words");
  }
});

test("the page makes one claim, once, rather than a header that promises a count", () => {
  assert.equal(real.title, "How scoring works");
  assert.equal(real.claim, "Every day is worth 100 XP");
  assert.doesNotMatch(all, /six answers|seven|answers, in the order/i);
});

// ---- plain words ----

test("none of the builders' words is left on the page", () => {
  const banned = [
    /currency/i, /\bpot\b/i, /\bworn\b/i, /hands? (its|over)/i, /\bjudged\b/i, /\bpace\b/i,
    /small print/i, /scored out of/i, /not being/i,
  ];
  for (const re of banned) assert.doesNotMatch(all, re, "the page says " + re);
});

test("it says what the rules are, not why they were chosen", () => {
  // The reasons live in score.js, where they can be read by whoever changes a rule. A player needs the rule.
  assert.doesNotMatch(all, /because|which is why|that is why|the reason|would make/i);
});

test("every section has a heading and either a paragraph or a list, never both and never neither", () => {
  const ids = real.sections.map((s) => s.id);
  assert.deepEqual(ids, ["share", "empty", "savings", "bonus", "off", "season"]);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const s of real.sections) {
    assert.equal(typeof s.heading, "string");
    assert.ok(s.heading.length > 0);
    const hasText = typeof s.text === "string" && s.text.length > 0;
    const hasList = Array.isArray(s.bullets) && s.bullets.length > 0 && s.bullets.every((b) => typeof b === "string" && b.length > 0);
    assert.ok(hasText !== hasList, "'" + s.heading + "' has " + (hasText && hasList ? "both" : "neither"));
  }
});

// ---- accuracy: every rule the long page carried is still on the short one ----

test("every rule the long page carried is still here", () => {
  const rules = [
    [/every day is worth 100 XP/i, "a day is worth 100"],
    [/XP means experience points/, "what XP is"],
    [/habits share the 100/, "the habits share the day"],
    [/Two habits in Discipline get 15 XP each/, "habits split their category"],
    [/Adding a habit never adds XP/, "adding a habit does not add XP"],
    [/earned 10 of the 20 XP it is worth/, "what 'x / y' on a habit means"],
    [/no habits in it, or it is away today/i, "a category with nothing to count"],
    [/share goes to the others/, "its share is spread among the rest"],
    [/still out of 100/, "so the day is still worth a hundred"],
    [/Savings is worked out once a month \(the 20th to the 19th\)/, "savings runs with the season"],
    [/whole month scores on it, even the days before you logged/, "one log colours the month"],
    [/those days sit at 0 of 15/, "until then, nothing"],
    [/Up to \+15 XP a day/, "the bonus, capped"],
    [/shown beside your total and never inside it/, "the bonus is not in the total"],
    [/stays in its category/, "a big Steps day cannot pay for a blown Locked apps day"],
    [/Rest & recovery earns no bonus/, "no bonus for sleep"],
    [/With a taper on, 3 missed days in a week hold the taper for a week/, "the taper hold"],
    [/no bonus is earned meanwhile/, "and the bonus stops with it"],
    [/Rest days, travel and days a sensor sent nothing are left out/, "days off are not misses"],
    [/never counted as misses/, "days off are not misses"],
    [/A full week is 700 XP/, "the week, out of 700"],
    [/A season adds up every day you play/, "the season adds the days"],
    [/a day you skip adds nothing/, "a day not played adds nothing"],
    [/“85 a day” is your average/, "what the board's 'a day' means"],
  ];
  for (const [re, what] of rules) assert.match(all, re, "the page lost: " + what);
});

test("it names the categories the way the app does", () => {
  for (const label of [CATEGORY_LABEL.discipline, CATEGORY_LABEL.rest, CATEGORY_LABEL.money]) {
    assert.ok(all.includes(label), "the page does not say '" + label + "', which is what the app calls it");
  }
});

// ---- the numbers are the game's ----

test("the day's worth is the sum of the category shares", () => {
  assert.equal(CATEGORY_ORDER.reduce((sum, c) => sum + CATEGORY_WEIGHT[c], 0), 100, "the weights no longer add up to the day the page claims");
});

test("the numbers on the page come from the engine", () => {
  const said = (text) => assert.ok(all.includes(text), "the page does not say '" + text + "'");
  said("get " + CATEGORY_WEIGHT.discipline / 2 + " XP each");
  said("sit at 0 of " + CATEGORY_WEIGHT.money);
  said("Up to +" + Math.round((BONUS_CAP - 1) * 100) + " XP a day");
  said(TAPER_MISS_LIMIT + " missed days in a week");
});

test("change the numbers and the page follows, with nothing left over from the old ones", () => {
  const other = scoringWords({
    weights: { fitness: 30, discipline: 40, rest: 10, money: 20 },
    bonusMax: 25, taperLimit: 4, every: null, day: 200, weekDays: 6,
  });
  const text = everything(other);
  assert.equal(other.claim, "Every day is worth 200 XP");
  assert.match(text, /habits share the 200/);
  assert.match(text, /still out of 200/);
  assert.match(text, /Two habits in Discipline get 20 XP each/);
  assert.match(text, /sit at 0 of 20/);
  assert.match(text, /Up to \+25 XP a day/);
  assert.match(text, /4 missed days in a week/);
  assert.match(text, /A full week is 1200 XP/);
  assert.match(text, /once a calendar month/);
  for (const stale of [/\b100\b/, /\b700\b/, /\+15\b/, /\b15 XP each/, /\b3 missed days/, /20th to the 19th/]) {
    assert.doesNotMatch(text, stale, "left over from the old numbers: " + stale);
  }
});

// ---- the month ----

test("savings says which days its month runs, when seasons are on a schedule", () => {
  assert.equal(monthPhrase(20), "once a month (the 20th to the 19th)");
  assert.equal(monthPhrase(15), "once a month (the 15th to the 14th)");
  assert.equal(monthPhrase(2), "once a month (the 2nd to the 1st)");
  assert.equal(monthPhrase(23), "once a month (the 23rd to the 22nd)");
  assert.equal(monthPhrase(11), "once a month (the 11th to the 10th)");
});

test("and says a calendar month when they are not, or when the schedule cannot be trusted", () => {
  for (const bad of [null, undefined, NaN, 0, 1, -5, 20.5, "20", {}, []]) {
    assert.equal(monthPhrase(bad), "once a calendar month", "monthPhrase(" + JSON.stringify(bad) + ")");
  }
});

test("the schedule is the latest rule that has one", () => {
  assert.equal(seasonStartDay([{ every: 20 }]), 20);
  assert.equal(seasonStartDay([{ every: 15 }, { every: 20 }]), 20, "the latest wins");
  assert.equal(seasonStartDay([{ every: 20 }, null]), 20, "a hole in the list is skipped");
  assert.equal(seasonStartDay([]), null);
  for (const bad of [undefined, null, "x", {}, 5]) assert.equal(seasonStartDay(bad), null, "seasonStartDay(" + JSON.stringify(bad) + ")");
  assert.equal(seasonStartDay([null, undefined, { every: "20" }, { every: 1 }, { every: 2.5 }, {}]), null, "nothing usable");
});

// ---- names ----

test("names are joined the way a person says them", () => {
  assert.equal(nameList([]), "");
  assert.equal(nameList(["Savings"]), "Savings");
  assert.equal(nameList(["Discipline", "Savings"]), "Discipline and Savings");
  assert.equal(nameList(["Discipline", "Rest & recovery", "Savings"]), "Discipline, Rest & recovery and Savings");
});

// ---- the reader's own day ----

test("a day where everything counts needs no explaining", () => {
  for (const none of [[], null, undefined]) assert.equal(todayLine({ notCounted: none }), null);
  assert.equal(todayLine({ notCounted: [], grown: { label: "Core fitness", now: 47, usual: 40 } }), null, "nothing to explain, whatever else is passed");
});

test("one category not counted: the line names it and the one that grew, with their own numbers", () => {
  assert.equal(
    todayLine({ notCounted: ["Savings"], grown: { label: "Core fitness", now: 47, usual: 40 } }),
    "Today: Savings isn’t counted, so Core fitness is worth 47 instead of 40.",
  );
});

test("two or three not counted read as a list, and agree with the verb", () => {
  assert.equal(
    todayLine({ notCounted: ["Discipline", "Savings"], grown: { label: "Core fitness", now: 73, usual: 40 } }),
    "Today: Discipline and Savings aren’t counted, so Core fitness is worth 73 instead of 40.",
  );
  assert.equal(
    todayLine({ notCounted: ["Discipline", "Rest & recovery", "Savings"], grown: { label: "Core fitness", now: 100, usual: 40 } }),
    "Today: Discipline, Rest & recovery and Savings aren’t counted, so Core fitness is worth 100 instead of 40.",
  );
});

test("when nothing visibly grew, the rest carry the day", () => {
  assert.equal(todayLine({ notCounted: ["Savings"] }), "Today: Savings isn’t counted, so the rest carry the 100.");
  assert.equal(todayLine({ notCounted: ["Savings"], grown: null }), "Today: Savings isn’t counted, so the rest carry the 100.");
});

test("the line uses the page's own words", () => {
  const line = todayLine({ notCounted: ["Savings"], grown: { label: "Core fitness", now: 47, usual: 40 } });
  assert.doesNotMatch(line, /judged|not being|hands|pace/i);
  assert.ok(wordsIn(line).length <= 16, "the line is " + wordsIn(line).length + " words");
});

// ---- the legend: your habits, under the category each belongs to ----

const SHAPE = { order: CATEGORY_ORDER, labels: CATEGORY_LABEL, weights: CATEGORY_WEIGHT };
const ROWS = [
  { habitId: "steps", name: "Steps", hue: 1, category: "fitness" },
  { habitId: "workouts", name: "Workouts", hue: 2, category: "fitness" },
  { habitId: "savings", name: "Savings", hue: 6, category: "money" },
];

test("every category is listed in the dial's order, with its usual share", () => {
  const rows = legendRows(ROWS, SHAPE);
  assert.deepEqual(rows.map((r) => r.category), CATEGORY_ORDER);
  assert.deepEqual(rows.map((r) => r.label), CATEGORY_ORDER.map((c) => CATEGORY_LABEL[c]));
  assert.deepEqual(rows.map((r) => r.weight), CATEGORY_ORDER.map((c) => CATEGORY_WEIGHT[c]));
});

test("your habits sit under their own category, in the order they were given, with their colour", () => {
  const rows = legendRows(ROWS, SHAPE);
  const by = Object.fromEntries(rows.map((r) => [r.category, r.habits]));
  assert.deepEqual(by.fitness, [{ habitId: "steps", name: "Steps", hue: 1 }, { habitId: "workouts", name: "Workouts", hue: 2 }]);
  assert.deepEqual(by.money, [{ habitId: "savings", name: "Savings", hue: 6 }]);
});

test("a category with nothing of yours in it is still listed, with none", () => {
  const by = Object.fromEntries(legendRows(ROWS, SHAPE).map((r) => [r.category, r.habits]));
  assert.deepEqual(by.discipline, []);
  assert.deepEqual(by.rest, []);
});

test("rows it cannot place are left out rather than invented into a category", () => {
  const rows = legendRows([...ROWS, { habitId: "x", name: "Mystery", hue: 3, category: "mystery" }, null, undefined], SHAPE);
  assert.equal(rows.flatMap((r) => r.habits).length, ROWS.length);
});

test("no habits at all is four empty categories", () => {
  for (const none of [[], null, undefined]) {
    const rows = legendRows(none, SHAPE);
    assert.equal(rows.length, CATEGORY_ORDER.length);
    assert.ok(rows.every((r) => r.habits.length === 0));
  }
});

// ---- the bar: the dial's own slices ----

const SEGMENTS = [
  { key: "steps", name: "Steps", hue: 1, weight: 20, category: "fitness" },
  { key: "workouts", name: "Workouts", hue: 2, weight: 20, category: "fitness" },
  { key: "vape", name: "Vape puffs", hue: 4, weight: 15, category: "discipline" },
];

test("the bar is the dial's slices, in the dial's order, each as large as it is worth", () => {
  assert.deepEqual(barParts(SEGMENTS, SHAPE), [
    { key: "steps", name: "Steps", hue: 1, weight: 20 },
    { key: "workouts", name: "Workouts", hue: 2, weight: 20 },
    { key: "vape", name: "Vape puffs", hue: 4, weight: 15 },
  ]);
});

test("a slice worth nothing today is not drawn", () => {
  const parts = barParts([...SEGMENTS, { key: "sleep", name: "Sleep", hue: 5, weight: 0 }, { key: "x", name: "X", hue: 3, weight: -4 }, null, undefined], SHAPE);
  assert.deepEqual(parts.map((p) => p.key), ["steps", "workouts", "vape"]);
});

test("with nothing on the dial it shows the usual shares, in no habit's colour", () => {
  for (const none of [[], null, undefined, [{ key: "a", name: "A", hue: 1, weight: 0 }]]) {
    const parts = barParts(none, SHAPE);
    assert.deepEqual(parts.map((p) => p.weight), CATEGORY_ORDER.map((c) => CATEGORY_WEIGHT[c]));
    assert.deepEqual(parts.map((p) => p.name), CATEGORY_ORDER.map((c) => CATEGORY_LABEL[c]));
    assert.ok(parts.every((p) => p.hue === null), "no habit's colour on a category");
  }
});

test("drawing the bar leaves the day's data alone", () => {
  const before = JSON.stringify(SEGMENTS);
  barParts(SEGMENTS, SHAPE);
  assert.equal(JSON.stringify(SEGMENTS), before);
});

test("a screen reader gets the bar in words", () => {
  assert.equal(barLabel(barParts(SEGMENTS, SHAPE)), "Your 100 XP: Steps 20, Workouts 20, Vape puffs 15");
  assert.equal(barLabel([{ name: "Steps", weight: 20 }], 50), "Your 50 XP: Steps 20");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ how scoring works (short, in plain words, with the game's own numbers): " + passed + " tests passed");
