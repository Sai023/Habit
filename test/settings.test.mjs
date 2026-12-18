// settings.test.mjs — the one Settings screen: what is on it, and how it is searched.
//
// It replaces two screens, the phone's Settings and the web ☰ menu, so the first rule is that
// nothing from either is lost. The inventory below was read off both before they were merged.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, METRIC, AT_LEAST, AT_MOST, AGGREGATE, PERIOD } from "../js/schema.js";
import { settingsModel, searchSettings, phoneRoute, readPhoneSettings, PHONE_PAGES } from "../js/settings.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const TODAY = "2026-12-01";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "e" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });

function world({ retired = false } = {}) {
  seq = 0;
  const h = (id, name, o) => E(ev.habit(id, { name, tz: TZ, scored: true, period: PERIOD.DAY, direction: AT_LEAST, target: 1, ...o }), at("2026-10-01", 6));
  const evs = [
    E(ev.member("me", "Sam"), at("2026-10-01", 6)),
    E(ev.member("jo", "Jo"), at("2026-10-01", 6)),
    E(ev.member("lee", "Lee"), at("2026-10-01", 6)),
    h("steps", "Steps", { metric: METRIC.STEPS, target: 6000 }),
    h("gym", "Workouts", { metric: METRIC.SESSIONS, target: 4, period: PERIOD.WEEK, aggregate: AGGREGATE.SUM }),
    h("screen", "Locked apps", { metric: METRIC.SCREEN_MINUTES, direction: AT_MOST, target: 120 }),
    h("puffs", "Vape urges", { metric: METRIC.PUFFS, direction: AT_MOST, target: 80 }),
    h("sleep", "Sleep", { metric: METRIC.SLEEP, target: 420 }),
    h("save", "Savings", { metric: METRIC.AMOUNT, target: 1000, period: PERIOD.MONTH }),
  ];
  if (retired) {
    evs.push(h("water", "Water", { metric: METRIC.STEPS }));
    evs.push(E(ev.deleteHabit("water"), at("2026-11-01", 9)));
  }
  return replay(evs);
}

// What a 7.11 phone sends. The same sample is in the phone app's PhoneSettingsJsonTest, so the
// two sides cannot drift apart.
const PHONE_SAMPLE = {
  budgetMinutes: 120, budgetHabit: "Locked apps", apps: 5, checkInEvery: 15,
  focusHours: { on: false, start: 1320, end: 360 }, eveningCheckIn: { on: true, at: 1200 },
  groupMoments: true, name: "Sam",
  status: { ok: true, title: "Everything's working", sub: "Pause, steps, sleep and sharing", page: "health" },
};

const NEW_APP = { embedded: true, settingsPages: true, focusSettings: true, focusHoursLink: true, meTab: true };
const OLD_APP = { embedded: true, focusSettings: true, focusHoursLink: true, meTab: true };
const BROWSER = { embedded: false };

const model = (opts = {}) => settingsModel({
  state: world(opts), me: "me", today: TODAY,
  caps: opts.caps || NEW_APP,
  phone: "phone" in opts ? opts.phone : readPhoneSettings(PHONE_SAMPLE),
  pause: opts.pause || null,
});
const rows = (m) => m.sections.flatMap((s) => s.rows);
const rowOf = (m, id) => rows(m).find((r) => r.id === id);
const found = (m, query) => searchSettings(m.index, query).map((r) => r.id);

test("inside the app: one screen, its headings in order", () => {
  assert.deepEqual(model().sections.map((s) => s.id), ["habits", "pause", "notifications", "group", "season", "more", "leave"]);
  assert.deepEqual(model().sections.map((s) => s.title),
    ["Your habits", "Pause on this phone", "Notifications", "Group", "Season and travel", "More", null]);
});

test("nothing is lost: every setting from both old screens is on the screen or found by search", () => {
  // (Except adding and retiring a group's habits, which Settings no longer offers: see below.)
  const m = model({ retired: true });
  // [what somebody would type, the entry it must find among its first three]
  const INVENTORY = [
    // the old web menu
    ["my goals", "goals"], ["steps", "habit:steps"], ["workouts", "habit:gym"],
    ["sleep", "habit:sleep"], ["savings", "habit:save"], ["people", "people"],
    ["merge", "merge"], ["invite", "invite"], ["travel mode", "travel"],
    ["seasons", "seasons"], ["how scoring works", "scoring"],
    // the phone's Settings, and every page under it
    ["daily budget", "budget"], ["slowed apps", "apps"], ["take a break", "app-break"], ["own daily limit", "app-limit"],
    ["stop slowing", "app-stop"], ["focus hours", "focusHours"], ["check in every", "checkIn"],
    ["evening check-in", "evening"], ["check-in time", "evening-time"], ["group moments", "moments"],
    ["your name", "name"], ["health and sync", "health"], ["sync now", "sync"], ["sharing", "sharing"],
    ["battery", "battery"], ["refresh habits", "refresh"], ["backup", "backup"], ["restore", "restore"],
    ["share a copy", "backup-share"], ["advanced", "advanced"], ["minutes a day", "adv-minutes"],
    ["opens a day", "adv-opens"], ["breathe for", "adv-breathe"], ["gentle question", "adv-question"],
    ["hold to open", "adv-hold"], ["exact screen time", "adv-exact"], ["pause diagnostics", "diagnostics"],
    ["record what pause sees", "record"], ["leave group", "leave"],
  ];
  const missing = INVENTORY.filter(([query, id]) => !found(m, query).slice(0, 3).includes(id))
    .map(([query, id]) => query + " -> " + id + " (got " + found(m, query).slice(0, 3).join(", ") + ")");
  assert.deepEqual(missing, []);
  const onScreen = ["goals", "habit:puffs", "budget", "apps", "focusHours", "checkIn", "evening", "moments",
    "people", "invite", "name", "travel", "seasons", "scoring", "health", "backup", "advanced", "leave"];
  for (const id of onScreen) assert.ok(rowOf(m, id), "a row for " + id);
});

test("everyday words find the right thing", () => {
  const m = model();
  const WORDS = [
    ["bedtime", "focusHours"], ["quiet", "focusHours"], ["holiday", "travel"], ["sick", "travel"], ["vacation", "travel"],
    ["export", "backup"], ["import", "restore"], ["notification", "evening"], ["reminder", "reminders"],
    ["reminder", "evening"], ["screen time limit", "budget"], ["vaping", "habit:puffs"], ["gym", "habit:gym"],
    ["nickname", "name"], ["friend", "invite"], ["samsung", "health"], ["steps not updating", "sync"],
    ["instagram", "apps"], ["target", "goals"],
  ];
  const wrong = WORDS.filter(([q, id]) => !found(m, q).slice(0, 4).includes(id))
    .map(([q, id]) => q + " -> " + id + " (got " + found(m, q).slice(0, 4).join(", ") + ")");
  assert.deepEqual(wrong, []);
});

test("every word typed must match", () => {
  assert.deepEqual(found(model(), "budget zebra"), []);
  assert.deepEqual(found(model(), "   "), []);
});

test("the closest match comes first, and case and endings don't matter", () => {
  const m = model();
  assert.equal(found(m, "budget")[0], "budget");
  assert.equal(found(m, "Check in")[0], "checkIn");
  assert.equal(found(m, "FOCUS")[0], "focusHours");
  assert.equal(found(m, "limits")[0], found(m, "limit")[0]);
  assert.equal(found(m, "adv")[0], "advanced");
});

test("each result says where it lives", () => {
  const where = Object.fromEntries(searchSettings(model().index, "hold").map((r) => [r.id, r.path]));
  assert.equal(where["adv-hold"], "More › Advanced");
  assert.equal(searchSettings(model().index, "daily budget")[0].path, "Pause on this phone");
  assert.equal(searchSettings(model().index, "vape")[0].path, "Your habits · your goal");
});

test("a habit opens your own goal, not the shared habit", () => {
  const steps = rowOf(model(), "habit:steps");
  assert.deepEqual(steps.action, { kind: "goal", habitId: "steps" });
  assert.equal(steps.value, "In");
  assert.ok(steps.hue >= 1, "wearing its colour");
  assert.ok(/counted automatically|logged by hand/.test(steps.sub), steps.sub);
});

test("Settings does not offer to add or retire a group's habit, whatever the group holds", () => {
  // What a group's habits are is the group's to settle, not each phone's to change from Settings:
  // no "Add a habit", no "Retired habits", and no "Edit a shared habit" (which led to retiring one).
  const GONE = ["add-habit", "retired", "shared-habit"];
  for (const retired of [false, true]) {
    const m = model({ retired });
    const ids = m.sections.flatMap((s) => s.rows.map((r) => r.id));
    for (const gone of GONE) assert.ok(!ids.includes(gone), gone + " is not a row (retired " + retired + ")");
    assert.ok(!m.index.some((e) => GONE.includes(e.id)), "nor is any of them found by search");
    const kinds = new Set(m.index.map((e) => e.action && e.action.kind));
    for (const kind of ["habit-new", "retired", "shared"]) assert.ok(!kinds.has(kind), "nothing opens " + kind);
    // However somebody asks for them.
    for (const q of ["add a habit", "new habit", "create habit", "track something", "retired habits", "retire habit", "delete habit",
      "remove a habit", "bring back", "deleted", "rename habit", "edit habit", "shared habit", "change habit"]) {
      assert.deepEqual(found(m, q).filter((id) => GONE.includes(id)), [], "searching " + JSON.stringify(q));
    }
  }
});

test("phone rows show the phone's own current values", () => {
  const m = model();
  const values = Object.fromEntries(["budget", "apps", "focusHours", "checkIn", "evening", "moments", "name", "people"].map((id) => [id, rowOf(m, id).value]));
  assert.deepEqual(values, { budget: "2h", apps: "5", focusHours: "Off", checkIn: "15 min", evening: "20:00", moments: "On", name: "Sam", people: "3" });
  assert.deepEqual(m.status, { ok: true, title: "Everything's working", sub: "Pause, steps, sleep and sharing", action: { kind: "phone", page: "health" } });
  const other = model({
    phone: readPhoneSettings({ ...PHONE_SAMPLE, budgetMinutes: 90, checkInEvery: 0, focusHours: { on: true, start: 1320, end: 420 }, eveningCheckIn: { on: false, at: 1200 }, groupMoments: false }),
  });
  assert.deepEqual(["budget", "focusHours", "checkIn", "evening", "moments"].map((id) => rowOf(other, id).value),
    ["1h 30m", "22:00–07:00", "Off", "Off", "Off"]);
});

test("a phone that sends nothing shows rows without values, and never claims all is well", () => {
  const m = model({ phone: null });
  assert.equal(rowOf(m, "budget").value, null);
  assert.equal(m.status, null);
  const off = model({ phone: null, pause: { accessibility: false } });
  assert.equal(off.status.ok, false);
  assert.equal(off.status.title, "Pause isn’t watching");
  assert.deepEqual(off.status.action, { kind: "phone", page: "accessibility" });
});

test("in a browser there is nothing about the phone, on the screen or in search", () => {
  const m = model({ caps: BROWSER, phone: null });
  // (No "More" heading: what was in it in a browser was the switch back to the old screens, now gone.)
  assert.deepEqual(m.sections.map((s) => s.id), ["habits", "group", "season"]);
  assert.ok(!rows(m).some((r) => r.action.kind === "phone"));
  assert.ok(!m.index.some((e) => e.action.kind === "phone"));
  assert.deepEqual(found(m, "daily budget"), []);
});

test("Me (preview) shows only on an app that has no Me tab", () => {
  assert.equal(rowOf(model(), "me"), undefined);
  assert.ok(rowOf(model({ caps: { ...OLD_APP, meTab: false } }), "me"));
});

test("every phone entry names a page the phone knows", () => {
  const used = new Set(model().index.filter((e) => e.action.kind === "phone").map((e) => e.action.page));
  for (const page of used) assert.ok(PHONE_PAGES.includes(page), page);
  assert.deepEqual([...PHONE_PAGES].sort(),
    ["accessibility", "advanced", "apps", "backup", "budget", "checkIn", "focusHours", "health", "leave", "name", "notifications"]);
});

test("a new app opens just that page; an older one opens the closest it can", () => {
  assert.deepEqual(phoneRoute("apps", NEW_APP), { method: "openPhoneSetting", page: "apps" });
  assert.deepEqual(phoneRoute("budget", OLD_APP), { method: "openFocus" });
  assert.deepEqual(phoneRoute("focusHours", OLD_APP), { method: "openFocusHours" });
  assert.deepEqual(phoneRoute("apps", OLD_APP), { method: "openSettings" });
  assert.deepEqual(phoneRoute("budget", { embedded: true }), { method: "openSettings" });
  assert.equal(phoneRoute("budget", BROWSER), null);
  assert.equal(phoneRoute("nonsense", NEW_APP), null);
});

test("what the phone sends is read carefully", () => {
  assert.equal(readPhoneSettings(null), null);
  assert.equal(readPhoneSettings("junk"), null);
  const r = readPhoneSettings({ budgetMinutes: "x", apps: -2, status: { ok: "yes", title: "" } });
  assert.deepEqual([r.budgetMinutes, r.apps, r.status], [null, null, null]);
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ one settings screen: " + passed + " tests passed");
