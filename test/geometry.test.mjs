// geometry.test.mjs — the v2 charts' shapes, as numbers.
//
// The dial must give each habit an arc in proportion to what it is worth and fill it only as far as
// it is earned; bars must never outgrow the 24px spec or invent a scale for a chart of zeros; and
// the lanes and dot pairs must put people where their points say they are.

import assert from "node:assert/strict";
import {
  TAU, TOP, BAR_MAX, polar, arcPath, dialSegments, meterFill, niceMax, yOf,
  columns, columnPath, linePath, areaPath, laneGeometry, dotPair,
} from "../js/geometry.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test("polar points start at three o'clock and run clockwise down the screen", () => {
  assert.deepEqual(polar(0, 0, 10, 0), [10, 0]);
  assert.deepEqual(polar(0, 0, 10, Math.PI / 2), [0, 10]);
  assert.deepEqual(polar(0, 0, 10, TOP), [0, -10]);
});

test("an arc with no sweep draws nothing, and a full ring is drawn in two halves", () => {
  assert.equal(arcPath(0, 0, 10, 8, 1, 1), "");
  assert.equal(arcPath(0, 0, 10, 8, 2, 1), "");
  const ring = arcPath(0, 0, 10, 8, 0, TAU);
  assert.equal((ring.match(/M /g) || []).length, 2);
});

test("a large sweep sets the large-arc flag", () => {
  assert.ok(arcPath(0, 0, 10, 8, 0, 4).includes(" 0 1 1 "), "over half a turn");
  assert.ok(arcPath(0, 0, 10, 8, 0, 1).includes(" 0 0 1 "), "under half a turn");
});

test("dial segments are in proportion to what each habit is worth, gaps taken out first", () => {
  const segs = dialSegments([
    { key: "steps", weight: 20, fraction: 1 },
    { key: "workouts", weight: 20, fraction: 0.5 },
    { key: "vape", weight: 15, fraction: 0 },
    { key: "sleep", weight: 15, fraction: 1 },
    { key: "locked", weight: 15, fraction: 1 },
    { key: "savings", weight: 15, fraction: 0.4 },
  ]);
  assert.equal(segs.length, 6);
  const sweep = (s) => s.a1 - s.a0;
  assert.ok(near(sweep(segs[0]) / sweep(segs[2]), 20 / 15), "a 20-point habit gets 4/3 the arc of a 15");
  const gap = (3.2 * Math.PI) / 180;
  const total = segs.reduce((s, x) => s + sweep(x), 0) + gap * segs.length;
  assert.ok(near(total, TAU), "segments and gaps make one full turn");
  assert.ok(near(segs[1].fillTo - segs[1].a0, sweep(segs[1]) / 2), "half earned fills half the arc");
  assert.equal(segs[2].fillTo, segs[2].a0, "nothing earned fills nothing");
  assert.ok(near(segs[0].a0, TOP + gap / 2), "the first segment starts at the top");
});

test("an extra sits centred under its segment, on the dial's own scale", () => {
  const [a, b, c] = dialSegments([
    { key: "a", weight: 20, fraction: 1, extra: 3 },
    { key: "b", weight: 15, fraction: 0, extra: 0 },
    { key: "c", weight: 15, fraction: 1, extra: 99 },
  ]);
  const sweep = (s) => s.a1 - s.a0;
  assert.ok(near(a.extraTo - a.extraFrom, sweep(a) * (3 / 20)), "three points as long as three of its own");
  assert.ok(near((a.extraFrom + a.extraTo) / 2, (a.a0 + a.a1) / 2), "centred under it");
  assert.equal(b.extraFrom, null, "nothing extra, nothing drawn");
  assert.ok(near(c.extraTo - c.extraFrom, sweep(c)), "never longer than its segment");
});

test("parts worth nothing get no segment, and an over-full fraction never spills", () => {
  const segs = dialSegments([{ key: "a", weight: 0, fraction: 1 }, { key: "b", weight: 10, fraction: 1.4 }]);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].fillTo, segs[0].a1);
  assert.deepEqual(dialSegments([]), []);
});

test("meters clamp, and an empty max is an empty meter", () => {
  assert.equal(meterFill(44, 90), 44 / 90);
  assert.equal(meterFill(120, 90), 1);
  assert.equal(meterFill(-5, 90), 0);
  assert.equal(meterFill(5, 0), 0);
});

test("nice maxima are 1, 2, 2.5 or 5 times a power of ten, and nothing stays nothing", () => {
  assert.equal(niceMax(95), 100);
  assert.equal(niceMax(122.9), 200);
  assert.equal(niceMax(18), 20);
  assert.equal(niceMax(2.2), 2.5);
  assert.equal(niceMax(0), 0);
  assert.equal(yOf(50, 100, 100), 50);
});

test("columns never outgrow the bar spec, and sit centred in their slots", () => {
  const { bars, slot, max } = columns([61, 48, 95, 52, 40, 38, 44], { width: 342, height: 100 });
  assert.equal(max, 100);
  assert.ok(bars.every((b) => b.w <= BAR_MAX), "24px at most");
  assert.equal(bars[2].h, 95);
  assert.ok(near(bars[0].x + bars[0].w / 2, slot / 2, 0.6), "centred");
  const flat = columns([0, 0, 0], { width: 90, height: 50 });
  assert.ok(flat.bars.every((b) => b.h === 0), "a chart of zeros is flat");
});

test("a column has a rounded data end and a square base, and a tiny one still draws", () => {
  const d = columnPath(10, 20, 18, 30);
  assert.ok(d.startsWith("M 10 50 L 10 24"), "square at the base, rounded from 4px down");
  assert.notEqual(columnPath(0, 0, 18, 1), "", "a one-pixel day is still a bar");
  assert.equal(columnPath(0, 0, 18, 0), "");
});

test("lines and areas follow their points", () => {
  assert.equal(linePath([[0, 10], [5, 2]]), "M 0 10 L 5 2");
  assert.equal(areaPath([[0, 10], [5, 2]], 20), "M 0 10 L 5 2 L 5 20 L 0 20 Z");
  assert.equal(areaPath([], 20), "");
});

test("lanes share one scale, mark the leader, and show how far each could still reach", () => {
  const g = laneGeometry(
    [{ name: "You", points: 315, reachable: 615 }, { name: "Lerato", points: 163, reachable: 463 }],
    { width: 700, max: 700 },
  );
  assert.equal(g.lead, 315);
  assert.equal(g.rows[1].x, 163);
  assert.equal(g.rows[1].reachX, 463);
});

test("two dots too close to tell apart become one shared mark", () => {
  assert.equal(dotPair(1, 1, 234).same, true);
  const p = dotPair(0.5, 0.67, 234);
  assert.equal(p.same, false);
  assert.equal(p.lo, 117);
  assert.ok(p.hi > p.lo);
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ geometry (v2 chart shapes): " + passed + " tests passed");
