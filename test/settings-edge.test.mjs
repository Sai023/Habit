// settings-edge.test.mjs — the Settings screen under the conditions a careful tester would try.
//
// settings.test.mjs says what is on the screen and how it ranks. This file is about what happens
// when people do not behave: they type the way they talk ("turn off notifications"), they mistype on
// a phone keyboard, their habits have names nobody planned for, and the group has no habits at all.
// Three things are held here:
//   1. natural phrasing, typos, accents and symbols all still find the setting;
//   2. odd groups (none, one, many, strange names) never break the model, or hide a way in;
//   3. a seeded stress run: whatever the data, nothing throws and the invariants hold.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import {
  settingsModel, searchSettings, searchClosest, readPhoneSettings, PHONE_PAGES,
} from "../js/settings.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const TODAY = "2026-12-01";
let seq = 0;
const t0 = Date.UTC(2026, 9, 1, 4);
const E = (spec, ts = t0) => ({ eventId: "e" + String(++seq).padStart(5, "0"), ts, seq, author: "me", ...spec });
const habit = (id, name, o = {}) => E(ev.habit(id, { name, tz: TZ, scored: true, period: PERIOD.DAY, direction: AT_LEAST, target: 1, metric: METRIC.STEPS, ...o }));

/** A group, from plain lists: habits [id, name, opts], members [id, name], retired [id, name]. */
function group({ habits = [], members = [["me", "Sam"], ["jo", "Jo"]], retired = [], name = null } = {}) {
  seq = 0;
  return replay([
    ...(name ? [E(ev.meta({ name }))] : []),
    ...members.map(([id, n]) => E(ev.member(id, n))),
    ...habits.map(([id, n, o]) => habit(id, n, o)),
    ...retired.flatMap(([id, n]) => [habit(id, n), E(ev.deleteHabit(id), t0 + 1000)]),
  ]);
}

const SIX = [
  ["steps", "Steps", { metric: METRIC.STEPS }],
  ["gym", "Workouts", { metric: METRIC.SESSIONS, period: PERIOD.WEEK, aggregate: AGGREGATE.SUM }],
  ["screen", "Locked apps", { metric: METRIC.SCREEN_MINUTES, direction: AT_MOST }],
  ["puffs", "Vape urges", { metric: METRIC.PUFFS, direction: AT_MOST }],
  ["sleep", "Sleep", { metric: METRIC.SLEEP }],
  ["save", "Savings", { metric: METRIC.AMOUNT, period: PERIOD.MONTH }],
];

const PHONE = readPhoneSettings({
  budgetMinutes: 120, budgetHabit: "Locked apps", apps: 5, checkInEvery: 15,
  focusHours: { on: false, start: 1320, end: 360 }, eveningCheckIn: { on: true, at: 1200 },
  groupMoments: true, name: "Sam", status: { ok: true, title: "Everything's working", sub: "", page: "health" },
});
const APP = { embedded: true, settingsPages: true, meTab: true, focusSettings: true, focusHoursLink: true };
const model = (opts = {}) => settingsModel({
  state: opts.state || group({ habits: SIX }), me: "me", today: TODAY,
  caps: opts.caps || APP, phone: "phone" in opts ? opts.phone : PHONE, pause: opts.pause || null,
});
const top = (m, query, n = 3) => searchSettings(m.index, query).slice(0, n).map((e) => e.id);
const rowIds = (m) => m.sections.flatMap((s) => s.rows.map((r) => r.id));

// ---- 1. the way people actually type ---------------------------------------------------------

test("a question works like the words in it: filler is not held against the search", () => {
  const m = model();
  const ASKED = [
    ["how do i invite a friend", "invite"], ["turn off notifications", "evening"], ["remind me", "reminders"],
    ["change my name", "name"], ["backup my data", "backup"], ["how are points calculated", "scoring"],
    ["where is travel mode", "travel"], ["please show my goals", "goals"],
    ["switch back to the old screens", "screens"], ["can i delete my data", "leave"],
  ];
  const wrong = ASKED.filter(([q, id]) => !top(m, q, 3).includes(id)).map(([q, id]) => q + " -> " + id + " (got " + top(m, q, 3).join(", ") + ")");
  assert.deepEqual(wrong, []);
});

test("a query made only of filler still searches for those words", () => {
  const m = model();
  assert.ok(top(m, "how", 3).includes("scoring"), "How scoring works");
  assert.ok(top(m, "my", 3).includes("goals"), "My goals");
  assert.deepEqual(searchSettings(m.index, "the"), searchSettings(m.index, "the"), "and never throws");
});

test("a real word is still required: filler never lets nonsense through", () => {
  const m = model();
  assert.deepEqual(searchSettings(m.index, "budget zebra"), []);
  assert.deepEqual(searchSettings(m.index, "how do i zebra"), []);
});

test("the closest matches are offered when nothing matches every word", () => {
  const m = model();
  assert.deepEqual(searchClosest(m.index, "zebra"), [], "nothing at all stays nothing");
  const near = searchClosest(m.index, "budget zebra").map((e) => e.id);
  assert.ok(near.includes("budget"), near.join(", "));
  const workout = searchClosest(m.index, "workout reminder").map((e) => e.id);
  assert.ok(workout.includes("reminders") && workout.includes("habit:gym"), workout.join(", "));
  const stop = searchClosest(m.index, "stop tracking steps").map((e) => e.id);
  assert.ok(stop.includes("goal-optout") && stop.includes("habit:steps"), "asked about one habit: " + stop.join(", "));
  assert.ok(searchClosest(m.index, "budget zebra", 2).length <= 2, "a limit is a limit");
  // A description that merely says "daily" is not a near miss for a setting that is not there.
  const browser = model({ caps: { embedded: false }, phone: null });
  assert.deepEqual(searchSettings(browser.index, "daily budget"), []);
  assert.deepEqual(searchClosest(browser.index, "daily budget"), [], "no habit row is a close match for it");
  assert.deepEqual(searchClosest(m.index, "   "), []);
});

test("a typo on a phone keyboard still finds the setting", () => {
  const m = model();
  const TYPOS = [
    ["notifcation", "evening"], ["notificatoin", "evening"], ["budjet", "budget"], ["sleeep", "habit:sleep"],
    ["backp", "backup"], ["setings", null], ["invtie", "invite"], ["travle mode", "travel"], ["diagnotics", "diagnostics"],
  ];
  const wrong = TYPOS.filter(([q, id]) => id && !top(m, q, 3).includes(id)).map(([q, id]) => q + " -> " + id + " (got " + top(m, q, 3).join(", ") + ")");
  assert.deepEqual(wrong, []);
});

test("a typo is forgiven, but short words are not guessed at", () => {
  const m = model();
  assert.deepEqual(searchSettings(m.index, "bank"), [], "four letters could be any word: bank is not back");
  assert.deepEqual(searchSettings(m.index, "qqqqqqq"), []);
  const exact = top(m, "budget", 1);
  assert.deepEqual(top(m, "budjet", 1), exact, "and an exact word still beats a guess");
});

test("accents and capitals do not stand in the way", () => {
  const m = model({ state: group({ habits: [["a", "Étude du soir"], ["b", "Café run"], ["c", "ÅNGSTRÖM walk"]] }) });
  assert.ok(top(m, "etude").includes("habit:a"));
  assert.ok(top(m, "ÉTUDE").includes("habit:a"));
  assert.ok(top(m, "cafe").includes("habit:b"));
  assert.ok(top(m, "café").includes("habit:b"));
  assert.ok(top(m, "angstrom").includes("habit:c"));
});

test("a habit whose name is only symbols or an emoji can still be found by it", () => {
  const m = model({ state: group({ habits: [["a", "💪"], ["b", "!!!"], ["c", "Steps"]] }) });
  assert.deepEqual(top(m, "💪", 5), ["habit:a"]);
  assert.deepEqual(top(m, "!!!", 5), ["habit:b"]);
  assert.deepEqual(searchSettings(m.index, "???"), []);
  assert.equal(top(m, "💪 steps", 1)[0], "habit:c", "symbols beside a word are just ignored");
});

test("characters that mean something to a pattern are only characters here", () => {
  const m = model();
  for (const q of [".*", "(", "[a-z]+", "\\", "a|b", "^$", "?", "+++", "%", "{1,2}", "<script>", "' OR 1=1 --", "\u0000", "\n\t"]) {
    assert.ok(Array.isArray(searchSettings(m.index, q)), q);
    assert.ok(Array.isArray(searchClosest(m.index, q)), q);
  }
});

test("a very long query is fine", () => {
  const m = model();
  assert.deepEqual(searchSettings(m.index, "x".repeat(5000)), []);
  assert.ok(searchSettings(m.index, "budget ".repeat(500)).length >= 1);
});

// ---- 2. settings people could not find before -------------------------------------------------

test("every way a person might ask for a setting finds it", () => {
  const m = model();
  const ASKED = [
    // notifications
    ["mute", "evening"], ["silence", "evening"], ["stop reminders", "reminders"], ["workout reminder", "reminders"], ["weekly reminder", "reminders"],
    // the group and the person
    ["share link", "invite"], ["invite code", "invite"], ["delete my account", "leave"], ["forget me", "leave"], ["transfer to a new phone", "backup"],
    // this phone
    ["focus mode", "focusHours"], ["hold button", "adv-hold"], ["reflection", "adv-question"], ["battery optimization", "battery"],
    ["accessibility", "pause-on"], ["pause not working", "pause-on"], ["turn pause on", "pause-on"], ["send logs", "diagnostics"],
    ["steps wrong", "health"], ["missing steps", "health"],
    // habits, and what is inside My goals
    ["change target", "goals"], ["opt out", "goal-optout"],
    ["who can see my steps", "goal-visibility"], ["hide my numbers", "goal-visibility"], ["private", "goal-visibility"], ["progress only", "goal-visibility"],
    ["i log it", "goal-source"], ["my watch", "goal-source"], ["track automatically", "goal-source"],
    ["app keeps stopping", "battery"],
    // season
    ["start a season", "seasons"], ["season schedule", "seasons"],
  ];
  const wrong = ASKED.filter(([q, id]) => !top(m, q, 4).includes(id)).map(([q, id]) => q + " -> " + id + " (got " + top(m, q, 4).join(", ") + ")");
  assert.deepEqual(wrong, []);
});

test("Pause's own switch in Android has a place, but only on the phone", () => {
  const entry = model().index.find((e) => e.id === "pause-on");
  assert.deepEqual(entry.action, { kind: "phone", page: "accessibility" });
  assert.equal(entry.path, "Pause on this phone");
  assert.ok(!model({ caps: { embedded: false }, phone: null }).index.some((e) => e.id === "pause-on"));
});

// ---- 3. groups nobody planned for -------------------------------------------------------------

test("a group with no habits has nothing to set goals on, so nothing offers to, and no empty heading is left", () => {
  const m = model({ state: group({ habits: [] }) });
  const ids = rowIds(m);
  assert.ok(!ids.includes("goals"), "My goals would do nothing");
  for (const gone of ["reminders", "goal-visibility", "goal-source", "goal-optout"]) {
    assert.ok(!m.index.some((e) => e.id === gone), gone + " has nothing to open");
  }
  assert.ok(ids.includes("people") && ids.includes("invite"), "the rest is untouched");
  assert.ok(m.sections.every((s) => s.rows.length > 0), "a section with no rows is not kept: " + m.sections.filter((s) => !s.rows.length).map((s) => s.title));
  assert.ok(!m.sections.some((s) => s.id === "habits"), "so there is no 'Your habits' over nothing");
});

test("one person alone, and one habit alone, are fine", () => {
  const m = model({ state: group({ members: [["me", "Sam"]], habits: [SIX[0]] }) });
  assert.equal(m.sections.find((s) => s.id === "group").rows.find((r) => r.id === "people").value, "1");
  assert.equal(m.sections.find((s) => s.id === "group").rows.find((r) => r.id === "people").sub, "Everyone in the group");
  assert.deepEqual(rowIds(m).filter((id) => id.startsWith("habit:")), ["habit:steps"]);
});

test("the same person on two ids is pointed out, once the names match", () => {
  const twice = model({ state: group({ members: [["me", "Sam"], ["jo", "Jo"], ["jo2", "Jo"]] }) });
  const row = twice.sections.find((s) => s.id === "group").rows.find((r) => r.id === "people");
  assert.equal(row.sub, "Someone looks to be here twice");
  assert.equal(row.value, "3");
  const alone = model({ state: group({ members: [["me", "Sam"], ["jo", "Jo"], ["lee", "Lee"]] }) });
  assert.equal(alone.sections.find((s) => s.id === "group").rows.find((r) => r.id === "people").sub, "Everyone in the group");
});

test("two habits with the same name are two rows, each its own way in", () => {
  const m = model({ state: group({ habits: [["a", "Walk"], ["b", "Walk"]] }) });
  const rows = m.sections[0].rows.filter((r) => r.id.startsWith("habit:"));
  assert.deepEqual(rows.map((r) => r.action.habitId).sort(), ["a", "b"]);
  assert.equal(new Set(searchSettings(m.index, "walk").map((e) => e.id)).size, 2 + searchSettings(m.index, "walk").filter((e) => !e.id.startsWith("habit:")).length);
});

test("more habits than colours still get one each, and none breaks", () => {
  const many = Array.from({ length: 14 }, (_, i) => ["h" + i, "Habit " + i, { metric: Object.values(METRIC)[i % Object.values(METRIC).length] }]);
  const m = model({ state: group({ habits: many }) });
  const rows = m.sections[0].rows.filter((r) => r.id.startsWith("habit:"));
  assert.equal(rows.length, 14);
  assert.ok(rows.every((r) => r.hue >= 1 && r.hue <= 8), "a colour from the eight");
  assert.equal(new Set(rowIds(m)).size, rowIds(m).length, "no two rows share an id");
});

test("retired habits are not offered in Settings, however many a group has", () => {
  for (const retired of [[], [["r1", "Water"]], [["r1", "Water"], ["r2", "Reading"], ["r3", "Yoga"]]]) {
    const m = model({ state: group({ habits: SIX, retired }) });
    assert.ok(!rowIds(m).includes("retired"), retired.length + " retired: no row");
    assert.ok(!m.index.some((e) => ["retired", "add-habit", "shared-habit"].includes(e.id)), retired.length + " retired: not found by search either");
  }
});

test("names are shown as they are, never changed", () => {
  const names = ["<img src=x onerror=alert(1)>", "Tom & Jerry's \"run\"", "A".repeat(200), "你好 世界", "  padded  "];
  const m = model({ state: group({ habits: names.map((n, i) => ["h" + i, n]) }) });
  assert.deepEqual(m.sections[0].rows.filter((r) => r.id.startsWith("habit:")).map((r) => r.title).sort(), names.map((n) => n).sort());
});

// ---- 4. what the phone says, when it says something odd ---------------------------------------

test("a focus window that starts and ends at the same time is all day, not a time range", () => {
  const allDay = (start, end) => model({ phone: readPhoneSettings({ focusHours: { on: true, start, end } }) }).sections.find((s) => s.id === "pause").rows.find((r) => r.id === "focusHours").value;
  assert.equal(allDay(1320, 1320), "All day");
  assert.equal(allDay(0, 0), "All day");
  assert.equal(allDay(1320, 360), "22:00–06:00");
  assert.equal(allDay(null, null), "On");
});

test("budgets are spoken the way people say them", () => {
  const spoken = (m) => model({ phone: readPhoneSettings({ budgetMinutes: m }) }).sections.find((s) => s.id === "pause").rows.find((r) => r.id === "budget").value;
  assert.deepEqual([0, 5, 59, 60, 61, 90, 1440].map(spoken), ["Off", "5m", "59m", "1h", "1h 1m", "1h 30m", "24h"]);
});

test("whatever the phone sends, the page reads it without throwing", () => {
  const junk = [
    null, undefined, 0, 1, "", "x", [], [1, 2], true, {}, { budgetMinutes: -1, apps: 1e12, checkInEvery: "15", name: 42 },
    { focusHours: "yes", eveningCheckIn: [], status: "ok" }, { status: { ok: true, title: 7 } }, { status: { ok: true, title: "A", page: "nope" } },
    { budgetMinutes: 1.5, apps: NaN, checkInEvery: Infinity }, { focusHours: { on: true, start: 1440, end: -3 } },
    { name: "x".repeat(10000) }, JSON.parse('{"__proto__":{"budgetMinutes":5}}'),
  ];
  for (const raw of junk) {
    const read = readPhoneSettings(raw);
    assert.ok(read === null || typeof read === "object", String(raw));
    const m = model({ phone: read });
    assert.ok(m.sections.length >= 4);
  }
  assert.equal(readPhoneSettings({ status: { ok: true, title: "A", page: "nope" } }).status.page, "health", "an unknown page falls back to Health and sync");
  assert.equal(readPhoneSettings({ focusHours: { on: true, start: 1440, end: -3 } }).focusHours.start, null);
});

// ---- 5. a seeded stress run -----------------------------------------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = [
  "Steps", "Workouts", "Vape urges", "Sleep", "Savings", "Locked apps", "💪 Gym", "Étude", "Café run", "<b>bold</b>", "A".repeat(90),
  "你好", "Ωmega", "O'Brien’s 5k", "Drink 2 litres of water every day", "!!!", "How", "My", "Do", "a", "x", "Tom & Jerry",
];
const QUERIES = [
  "", " ", "a", "ab", "budget", "BUDGET", "turn off notifications", "how do i", "💪", "etude", "notifcation", "x".repeat(300), "walk the dog",
  "pause", "habit", "goal", "my goals", "daily", "phone", "settings", "?", "(", "\\", "limit", "limt", "restore", "hold to open",
];

test("stress: any group, any phone, any question: nothing throws and the invariants hold", () => {
  const rand = rng(20261201);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const metrics = Object.values(METRIC);
  // No "habit-new", "retired" or "shared": Settings does not add, list or edit a group's habits.
  const KINDS = new Set(["goal", "goals", "people", "invite", "travel", "seasons", "scoring", "screens", "me", "phone"]);
  let runs = 0;
  // What the run actually covered, so a generator that quietly makes nothing cannot pass for a test.
  const seen = { most: 0, retired: 0, empty: 0, twice: 0, inApp: 0, browser: 0 };
  for (let i = 0; i < 400; i += 1) {
    const habits = Array.from({ length: Math.floor(rand() * 15) }, (_, n) => ["h" + n, pick(NAMES), { metric: pick(metrics), direction: rand() < 0.3 ? AT_MOST : AT_LEAST }]);
    const members = Array.from({ length: Math.floor(rand() * 8) }, (_, n) => ["m" + n, pick(["Sam", "Jo", "Jo", "Lee", "", "Ωmega", "A".repeat(60)])]);
    if (rand() < 0.8) members.unshift(["me", "Sam"]);
    const retired = Array.from({ length: Math.floor(rand() * 3) }, (_, n) => ["r" + n, pick(NAMES)]);
    const state = group({ habits, members, retired, name: rand() < 0.5 ? pick(NAMES) : null });
    const caps = { embedded: rand() < 0.6, meTab: rand() < 0.5, settingsPages: rand() < 0.5, focusSettings: rand() < 0.5, focusHoursLink: rand() < 0.5 };
    const phone = rand() < 0.2 ? null : readPhoneSettings(rand() < 0.5
      ? { budgetMinutes: Math.floor(rand() * 2000), apps: Math.floor(rand() * 40), checkInEvery: pick([0, 15, 30]), focusHours: { on: rand() < 0.5, start: Math.floor(rand() * 1440), end: Math.floor(rand() * 1440) }, eveningCheckIn: { on: rand() < 0.5, at: Math.floor(rand() * 1440) }, groupMoments: rand() < 0.5, name: pick(["Sam", "", "Ωmega", "x".repeat(80)]), status: rand() < 0.5 ? { ok: rand() < 0.5, title: "T", sub: "s", page: pick(PHONE_PAGES) } : undefined }
      : pick([{}, [], "junk", { apps: -5 }, { status: { ok: "x" } }]));
    const pause = pick([null, { accessibility: true }, { accessibility: false }]);

    const m = settingsModel({ state, me: pick(["me", "m1", "nobody"]), today: TODAY, caps, phone, pause });
    runs += 1;
    seen.most = Math.max(seen.most, state.habits.size);
    if (state.retired && state.retired.size) seen.retired += 1;
    if (!state.habits.size) seen.empty += 1;
    if (m.sections.find((s) => s.id === "group").rows.find((r) => r.id === "people").sub !== "Everyone in the group") seen.twice += 1;
    seen[caps.embedded ? "inApp" : "browser"] += 1;

    // the rows
    const ids = rowIds(m);
    assert.equal(new Set(ids).size, ids.length, "row ids are unique");
    for (const section of m.sections) assert.ok(section.rows.length > 0, section.id + " is never an empty heading");
    for (const row of m.sections.flatMap((s) => s.rows)) {
      assert.equal(typeof row.id, "string");
      assert.ok(KINDS.has(row.action.kind), "known action " + row.action.kind);
      if (row.action.kind === "phone") {
        assert.ok(caps.embedded, "a phone row only inside the app");
        assert.ok(PHONE_PAGES.includes(row.action.page), row.action.page);
      }
      if (row.action.kind === "goal") assert.ok(state.habits.has(row.action.habitId));
    }
    if (!caps.embedded) assert.equal(m.status, null);

    // the index
    const found = m.index.map((e) => e.id);
    assert.equal(new Set(found).size, found.length, "index ids are unique");
    for (const id of ids) assert.ok(found.includes(id), id + " is searchable");
    for (const entry of m.index) {
      assert.equal(typeof entry.path, "string");
      assert.ok(entry.path.length > 0);
      if (entry.action.kind === "phone") assert.ok(caps.embedded);
    }
    if (state.habits.size === 0) for (const e of m.index) assert.ok(!["goals", "shared"].includes(e.action.kind), "nothing offers goals with no habits");

    // every setting can be found by its own name
    for (const entry of m.index) {
      if (!entry.title.trim()) continue;
      assert.ok(searchSettings(m.index, entry.title).some((r) => r.id === entry.id), "findable by its title: " + JSON.stringify(entry.title));
    }

    // any question
    for (const q of [pick(QUERIES), pick(QUERIES), pick(NAMES)]) {
      const strict = searchSettings(m.index, q);
      assert.ok(strict.every((e) => found.includes(e.id)));
      assert.equal(new Set(strict.map((e) => e.id)).size, strict.length);
      assert.deepEqual(searchSettings(m.index, q).map((e) => e.id), strict.map((e) => e.id), "the same question, the same answer");
      const close = searchClosest(m.index, q);
      assert.ok(close.every((e) => found.includes(e.id)));
      if (strict.length) assert.ok(close.length >= 0);
    }
  }
  assert.equal(runs, 400);
  assert.ok(seen.most >= 10, "groups with many habits: " + JSON.stringify(seen));
  assert.ok(seen.retired >= 20 && seen.empty >= 10 && seen.twice >= 20, "retired, empty and doubled groups: " + JSON.stringify(seen));
  assert.ok(seen.inApp >= 100 && seen.browser >= 100, "both places: " + JSON.stringify(seen));
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ settings edge cases: " + passed + " tests passed");
