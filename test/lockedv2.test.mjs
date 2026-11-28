// lockedv2.test.mjs — what the phone's record says on the Locked apps layer.

import assert from "node:assert/strict";
import { readPhoneHistory } from "../js/bridge.js";
import { MIN_FOR_HOURS, hourName, hoursChart, focusCovers, focusNudge, weekFigures, timeSaved } from "../js/lockedv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const hours = Array.from({ length: 24 }, () => 0);
hours[7] = 61; hours[8] = 49; hours[20] = 45;
const RAW = {
  hours, week: { reached: 35, opened: 28 }, visitMinutes: 25,
  focus: { on: false, start: 1320, end: 420 },
};
const H = readPhoneHistory(RAW);

test("the shell's record is cleaned, and anything short of 24 hours is nothing", () => {
  assert.equal(H.hours.length, 24);
  assert.equal(H.visitMinutes, 25);
  assert.equal(readPhoneHistory({ ...RAW, hours: [1, 2] }), null);
  assert.equal(readPhoneHistory(null), null);
  assert.equal(readPhoneHistory({ ...RAW, visitMinutes: null }).visitMinutes, null);
  assert.equal(readPhoneHistory({ ...RAW, week: { reached: "x", opened: -3 } }).week.reached, 0);
});

test("hours are named the way the day is said", () => {
  assert.deepEqual([0, 7, 12, 20].map(hourName), ["12am", "7am", "12pm", "8pm"]);
});

test("the chart shows the busiest hour, once there are enough screens to call one", () => {
  const chart = hoursChart(H);
  assert.equal(chart.peak, 7);
  assert.equal(chart.shown, "Most at 7am · 61 times");
  assert.equal(chart.readout(0), "12am · 0 times");
  assert.match(chart.summary, /155 in all/);
  const few = Array.from({ length: 24 }, (_, i) => (i < MIN_FOR_HOURS - 1 ? 1 : 0));
  assert.equal(hoursChart(readPhoneHistory({ ...RAW, hours: few })), null);
});

test("the nudge to set focus hours goes once they already close the busiest hour", () => {
  const chart = hoursChart(H);
  assert.equal(focusNudge(H, chart).button, "Set Focus hours");
  assert.equal(focusNudge({ ...H, focus: { on: true, start: 6 * 60, end: 9 * 60 } }, chart), null);
  assert.ok(focusNudge({ ...H, focus: { on: true, start: 22 * 60, end: 6 * 60 } }, chart), "an overnight window ending at six leaves seven open");
});

test("focus windows run overnight, and equal ends close the whole day", () => {
  const night = { on: true, start: 1320, end: 420 };
  assert.equal(focusCovers(night, 23), true);
  assert.equal(focusCovers(night, 6), true);
  assert.equal(focusCovers(night, 7), false);
  assert.equal(focusCovers({ on: true, start: 600, end: 600 }, 15), true);
  assert.equal(focusCovers({ ...night, on: false }, 23), false);
});

test("the week in three figures, which add up", () => {
  assert.deepEqual(weekFigures(H).map((w) => w.figure + " " + w.label), ["35 pauses", "28 opened", "7 not opened"]);
  assert.equal(weekFigures({ ...H, week: { reached: 0, opened: 0 } }), null);
  assert.equal(weekFigures({ ...H, week: { reached: 2, opened: 5 } })[2].figure, "0");
});

test("time saved is an estimate from a usual visit, and is not guessed without one", () => {
  const saved = timeSaved(H);
  assert.equal(saved.figure, "About 2h 55m");
  assert.equal(saved.note, "An estimate: 7 pauses you didn't open, each at your usual 25m visit.");
  assert.equal(timeSaved({ ...H, visitMinutes: null }), null);
  assert.equal(timeSaved({ ...H, week: { reached: 4, opened: 4 } }), null);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ Locked apps record: " + passed + " tests passed");
