// logview.test.mjs — the v2 log sheet's words: the header, entries with their times, and the
// counter catch worked out into a reading.

import assert from "node:assert/strict";
import { METRIC, AT_MOST, AT_LEAST, PERIOD } from "../js/schema.js";
import { updatedLabel, value } from "../js/ui/format.js";
import { logHeader, entryRows, counterGuard } from "../js/logview.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TODAY = "2026-11-26"; // a Thursday
const NOW = Date.UTC(2026, 10, 26, 20, 0);

test("the header says the limit or goal and what is logged so far", () => {
  assert.deepEqual(logHeader({ name: "Vape puffs", direction: AT_MOST, metric: METRIC.PUFFS, target: 8, current: 5 }),
    { title: "Vape puffs", sub: "Limit 8 today · 5 so far" });
  assert.equal(logHeader({ name: "Steps", direction: AT_LEAST, metric: METRIC.STEPS, target: 10000, current: null, when: "on Tue" }).sub,
    "Goal " + (10000).toLocaleString() + " on Tue · nothing logged yet");
  assert.equal(logHeader({ name: "Savings", direction: AT_LEAST, period: PERIOD.MONTH, metric: METRIC.AMOUNT, target: 1000, current: 350 }).sub,
    "Goal " + value(METRIC.AMOUNT, 1000) + " this month · " + value(METRIC.AMOUNT, 350) + " so far");
});

test("every entry shows its time, and on a habit that adds every one counts", () => {
  const rows = entryRows([
    { eventId: "a", value: 3, ts: NOW - 5 * 3600e3 },
    { eventId: "b", value: 5, ts: NOW - 3600e3 },
  ], { metric: METRIC.PUFFS, isSum: true, now: NOW });
  assert.deepEqual(rows.map((r) => [r.value, r.counts, r.removable]), [["3", true, true], ["5", true, true]]);
  assert.equal(rows[1].note, "at " + updatedLabel(NOW - 3600e3, NOW).replace(/^today /, ""), "an entry from today is just its time");
  const older = entryRows([{ eventId: "c", value: 2, ts: NOW - 30 * 3600e3 }], { metric: METRIC.PUFFS, isSum: true, now: NOW });
  assert.equal(older[0].note, updatedLabel(NOW - 30 * 3600e3, NOW), "an older one keeps its day");
});

test("on a habit that keeps the last number, the earlier entries say they were replaced", () => {
  const rows = entryRows([
    { eventId: "a", value: 6000, ts: NOW - 7200e3 },
    { eventId: "b", value: 9000, ts: NOW - 3600e3 },
  ], { metric: METRIC.STEPS, isSum: false, now: NOW });
  assert.equal(rows[0].counts, false);
  assert.ok(rows[0].note.endsWith("· replaced"));
  assert.equal(rows[1].counts, true);
});

test("a counter entry carries its reading, and an entry with no id cannot be removed alone", () => {
  const [row] = entryRows([{ eventId: null, value: 6, reading: 3182, ts: NOW }], { metric: METRIC.PUFFS, isSum: true, now: NOW });
  assert.ok(row.note.startsWith("counter " + (3182).toLocaleString() + " · "));
  assert.equal(row.removable, false);
});

test("the counter catch works the number out as a reading against last night's", () => {
  const g = counterGuard(3182, { before: { day: "2026-11-25", reading: 3176 }, day: TODAY, today: TODAY });
  assert.equal(g.head, "That looks like your counter");
  assert.equal(g.text, (3182).toLocaleString() + " is far more than a day’s puffs. The counter read "
    + (3176).toLocaleString() + " yesterday, so as a reading it’s 6 puffs today.");
  assert.equal(g.use, "Use it as the counter · 6 today");
  assert.equal(g.anyway, "Log " + (3182).toLocaleString() + " anyway");
  assert.deepEqual(g.plan.perDay, [{ day: TODAY, value: 6 }]);
});

test("a gap of days is spread, a first reading is a baseline, a lower one is a new device", () => {
  const gap = counterGuard(3190, { before: { day: "2026-11-23", reading: 3176 }, day: TODAY, today: TODAY });
  assert.ok(gap.text.includes("on Mon") && gap.use.endsWith("14 over 3 days"), gap.text + " | " + gap.use);
  const first = counterGuard(3182, { before: null, day: TODAY, today: TODAY });
  assert.equal(first.use, "Use it as the counter");
  assert.ok(first.text.includes("starting point"));
  const over = counterGuard(3182, { before: null, day: TODAY, today: TODAY, typed: 8 });
  assert.ok(over.text.endsWith("It replaces the 8 you entered."), "a reading replaces what was typed, and says so: " + over.text);
  assert.ok(!first.text.includes("replaces"), "nothing typed, nothing replaced");
  const reset = counterGuard(1200, { before: { day: "2026-11-25", reading: 3176 }, day: TODAY, today: TODAY });
  assert.ok(reset.text.includes("new device"));
  assert.ok(reset.use.endsWith((1200).toLocaleString() + " today"));
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ logview (v2 log sheet words): " + passed + " tests passed");
