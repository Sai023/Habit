// awardsv2.test.mjs — the v2 case, the crests, and when a moment fires.

import assert from "node:assert/strict";
import { replay, addDays } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, AT_MOST, PERIOD } from "../js/schema.js";
import { majorAwards, habitAwards } from "../js/awards.js";
import { onGoalStreak } from "../js/summary.js";
import {
  crestFor, crestLadder, emblemFor, heroAward, majorLadder, habitRow, levelMoment, awardMoment, dueAward, awardKey,
  STREAK_MATERIALS,
} from "../js/awardsv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "a" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });

/** One habit, met every day from [from] except the days in [miss]. */
function world(from, today, miss = []) {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at(from, 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at(from, 6)),
  ];
  for (let d = from; d < today; d = addDays(d, 1)) {
    evs.push(E(ev.log("steps", "me", d, miss.includes(d) ? 2000 : 12000, SOURCE.MANUAL), at(d)));
  }
  return replay(evs);
}

test("crests change every twenty levels, prism only at the top", () => {
  assert.equal(crestFor(1), "slate");
  assert.equal(crestFor(19), "slate");
  assert.equal(crestFor(20), "bronze");
  assert.equal(crestFor(59), "silver");
  assert.equal(crestFor(80), "diamond");
  assert.equal(crestFor(99), "diamond");
  assert.equal(crestFor(100), "prism");
  const ladder = crestLadder(45);
  assert.deepEqual(ladder.map((c) => c.at), [1, 20, 40, 60, 80, 100]);
  assert.deepEqual(ladder.map((c) => c.reached), [true, true, true, false, false, false]);
  assert.equal(ladder.find((c) => c.current).material, "silver");
});

test("a medal's picture follows what the habit measures", () => {
  assert.equal(emblemFor({ metric: METRIC.STEPS }), "steps");
  assert.equal(emblemFor({ metric: METRIC.SLEEP }), "sleep");
  assert.equal(emblemFor({ metric: METRIC.PUFFS }), "vape");
  assert.equal(emblemFor({ metric: METRIC.SCREEN_MINUTES }), "phone");
  assert.equal(emblemFor({ metric: METRIC.SESSIONS }), "workouts");
  assert.equal(emblemFor({ metric: METRIC.AMOUNT }), "savings");
  assert.equal(emblemFor({ metric: "unknown" }), "check");
});

test("the hero is the medal held now, with the next one's distance", () => {
  const major = [
    { at: 7, name: "Bronze", times: 2 }, { at: 20, name: "Silver", times: 1 },
    { at: 50, name: "Gold", times: 0 }, { at: 100, name: "Diamond", times: 0 },
  ];
  const h = heroAward(major, 31);
  assert.equal(h.material, "silver");
  assert.equal(h.title, "Silver");
  assert.equal(h.days, 31);
  assert.equal(h.sub, "31 days with every habit on goal");
  assert.equal(h.progress.text, "Gold at 50 days · 19 to go");
  assert.equal(h.progress.frac, 31 / 50);
});

test("with no run, the hero is a socket and says what was won before", () => {
  const before = [{ at: 7, name: "Bronze", times: 1 }, { at: 20, name: "Silver", times: 0 }, { at: 50, name: "Gold", times: 0 }, { at: 100, name: "Diamond", times: 0 }];
  const h = heroAward(before, 0);
  assert.equal(h.material, null);
  assert.equal(h.title, "Not holding one");
  assert.match(h.sub, /won Bronze before/);
  const fresh = heroAward(before.map((t) => ({ ...t, times: 0 })), 3);
  assert.equal(fresh.title, "No medal yet");
  assert.equal(fresh.progress.text, "Bronze at 7 days · 4 to go");
});

test("the ladder: won medals struck, the next a socket with progress, the rest locked", () => {
  const major = [
    { at: 7, times: 2 }, { at: 20, times: 1 }, { at: 50, times: 0 }, { at: 100, times: 0 },
  ];
  const cells = majorLadder(major, 31);
  assert.deepEqual(cells.map((c) => c.kind), ["won", "won", "next", "locked"]);
  assert.deepEqual(cells.map((c) => c.state), ["won ×2", "won", "31 / 50", "locked"]);
  assert.deepEqual(cells.map((c) => c.material), ["bronze", "silver", null, null]);
  assert.equal(cells[2].frac, 31 / 50);
  assert.equal(cells[0].frac, null);
  // A medal won before but not held now is the one being walked towards again: next, and still
  // struck, because the case never forgets a medal was won.
  const again = majorLadder(major, 3);
  assert.equal(again[0].kind, "next");
  assert.equal(again[0].state, "3 / 7");
  assert.equal(again[0].material, "bronze");
  assert.equal(again[0].frac, 3 / 7);
});

test("a habit's row uses the four metals unnamed, in its own emblem", () => {
  const s = world("2026-10-01", "2026-11-26");
  const [h] = habitAwards(s, "me", "2026-11-26");
  const row = habitRow(h, s.habits.get("steps"));
  assert.equal(row.emblem, "steps");
  assert.equal(row.run, h.streak + " days");
  // 56 days: fortnight and month won, two months next.
  assert.deepEqual(row.cells.map((c) => c.kind), ["won", "won", "next", "locked"]);
  assert.deepEqual(row.cells.slice(0, 2).map((c) => c.material), STREAK_MATERIALS.slice(0, 2));
  assert.equal(row.cells[2].frac, h.streak / 60);
  assert.ok(!JSON.stringify(row).includes("Gold"), "a habit medal never claims a streak medal's name");
});

test("a level-up says what changed: a crest, a title, or just the next number", () => {
  assert.equal(levelMoment(20, 19).line, "A new title, and your crest is bronze now. Silver arrives at Level 40.");
  assert.equal(levelMoment(30, 29).line, "A new title. Your crest turns silver at Level 40.");
  assert.equal(levelMoment(17, 16).line, "Steady at Level 20, 3 levels away.");
  assert.equal(levelMoment(19, 18).line, "Steady at Level 20, 1 level away.");
  assert.equal(levelMoment(17, 16).title, "Level 17 · Regular");
  assert.equal(levelMoment(17, 16).material, "slate");
  // Two levels overnight across a crest still counts as the new crest.
  assert.match(levelMoment(41, 39).line, /crest is silver now/);
  assert.match(levelMoment(100, 99).line, /^Legend/);
});

test("the award moment's words, per medal", () => {
  const m = awardMoment({ at: 50, name: "Gold", earned: "Fifty days" });
  assert.deepEqual(m, { material: "gold", days: 50, title: "Gold", head: "Fifty days with every habit on goal.", more: "Fifty. Whatever you are doing, keep doing it." });
  assert.equal(awardMoment({ at: 7, name: "Bronze" }).material, "bronze");
});

test("the case knows the day each medal was last crossed", () => {
  const s = world("2026-11-01", "2026-11-26");
  const major = majorAwards(s, "me", "2026-11-26");
  const bronze = major.find((t) => t.at === 7);
  assert.equal(bronze.times, 1);
  assert.equal(bronze.last, "2026-11-07");
  assert.equal(major.find((t) => t.at === 50).last, null);
});

test("a medal is celebrated the morning after, once, and not weeks later", () => {
  // Bronze crossed on the 7th (a closed day by the 8th).
  const s = world("2026-11-01", "2026-11-08");
  const major = majorAwards(s, "me", "2026-11-08");
  const due = dueAward(major, "2026-11-08");
  assert.equal(due && due.at, 7);
  // Shown once: the key marks it.
  assert.equal(dueAward(major, "2026-11-08", new Set([awardKey(due)])), null);
  // Weeks later it is history, not a moment.
  const later = majorAwards(world("2026-11-01", "2026-11-26"), "me", "2026-11-26");
  assert.equal(dueAward(later, "2026-11-26"), null);
});

test("a medal crossed today waits for the day to close", () => {
  // Six days met through the 6th, and the 7th logged and met today: crossing on today itself.
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-11-01", 6)),
  ];
  for (let d = "2026-11-01"; d <= "2026-11-07"; d = addDays(d, 1)) evs.push(E(ev.log("steps", "me", d, 12000, SOURCE.MANUAL), at(d)));
  const s = replay(evs);
  const major = majorAwards(s, "me", "2026-11-07");
  assert.equal(major[0].last, "2026-11-07");
  assert.equal(onGoalStreak(s, "me", "2026-11-07"), 7);
  assert.equal(dueAward(major, "2026-11-07"), null);
  assert.equal(dueAward(majorAwards(s, "me", "2026-11-08"), "2026-11-08").at, 7);
});

test("a ceiling habit counts the same way (met = under the limit)", () => {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-11-01", 6)),
    E(ev.habit("puffs", { name: "Vape puffs", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.PUFFS, direction: AT_MOST, target: 10 }), at("2026-11-01", 6)),
  ];
  for (let d = "2026-11-01"; d < "2026-11-10"; d = addDays(d, 1)) evs.push(E(ev.log("puffs", "me", d, 4, SOURCE.MANUAL), at(d)));
  const s = replay(evs);
  assert.equal(majorAwards(s, "me", "2026-11-10")[0].last, "2026-11-07");
  assert.equal(emblemFor(s.habits.get("puffs")), "vape");
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ awardsv2 (v2 case, crests, moments): " + passed + " tests passed");
