// seasonv2.test.mjs — the v2 Season sheet: header, this season's table, all time, and the list of
// seasons with their winners.

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, SOURCE, METRIC, AT_LEAST, PERIOD } from "../js/schema.js";
import { seasonProgress } from "../js/season.js";
import { lifetime } from "../js/levels.js";
import { shortDay, seasonHead, seasonTable, allTimeTable, seasonsList, scheduleText } from "../js/seasonv2.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const TZ = "Africa/Johannesburg";
const at = (d, h = 12) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd, h - 2); };
let seq = 0;
const E = (spec, ts) => ({ eventId: "s" + String(++seq).padStart(4, "0"), ts, seq, author: "me", ...spec });
const addDay = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

/** A month-on-the-20th schedule from 20 Sep; Sam out-walks Jo in the first season, Jo leads the second. */
function world(today) {
  seq = 0;
  const evs = [
    E(ev.member("me", "Sam"), at("2026-09-10", 6)),
    E(ev.member("jo", "Jo"), at("2026-09-10", 6)),
    E(ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, metric: METRIC.STEPS, direction: AT_LEAST, target: 10000 }), at("2026-09-10", 6)),
    E(ev.meta({ seasonCycle: { from: "2026-09-20", day: 20 } }), at("2026-09-19")),
  ];
  for (let d = "2026-09-20"; d <= today; d = addDay(d, 1)) {
    const first = d < "2026-10-20";
    evs.push(E(ev.log("steps", "me", d, first ? 12000 : 4000, SOURCE.MANUAL), at(d)));
    evs.push(E(ev.log("steps", "jo", d, first ? 4000 : 12000, SOURCE.MANUAL), at(d)));
  }
  return replay(evs);
}
const TODAY = "2026-10-28";

test("days are written the same on every phone", () => {
  assert.equal(shortDay("2026-11-20"), "20 Nov");
  assert.equal(shortDay("2026-01-05"), "5 Jan");
});

test("the header names the season, its dates and the time left", () => {
  const s = world(TODAY);
  const head = seasonHead(seasonProgress(s, TODAY));
  assert.equal(head.title, "Season " + seasonProgress(s, TODAY).index);
  assert.ok(head.sub.startsWith("20 Oct – 19 Nov · "), head.sub);
  assert.deepEqual(seasonHead(null), { title: "Seasons", sub: "No season is running yet." });
});

test("this season's table ranks the running season only", () => {
  const s = world(TODAY);
  const t = seasonTable(s, "me", TODAY);
  assert.equal(t.rows[0].memberId, "jo", "Jo leads the season that started on the 20th");
  assert.equal(t.rows.find((r) => r.isMe).name, "You");
  assert.ok(t.rows.every((r) => r.sub.endsWith(" played")));
});

test("all time ranks lifetime points, so the reset never wipes the long game", () => {
  const s = world(TODAY);
  const rows = allTimeTable(s, "me", TODAY);
  assert.deepEqual(rows.map((r) => r.points), [
    Math.round(lifetime(s, rows[0].memberId, TODAY).banked),
    Math.round(lifetime(s, rows[1].memberId, TODAY).banked),
  ]);
  assert.ok(rows[0].points >= rows[1].points);
  assert.deepEqual(rows.map((r) => r.rank), [1, 2]);
  assert.ok(rows[0].sub.startsWith("Level "));
});

test("the list runs newest first, and a finished season says who won it", () => {
  const s = world(TODAY);
  const list = seasonsList(s, "me", TODAY);
  assert.equal(list[0].status, "Next", "under a schedule the next season is already booked, and newest comes first");
  assert.equal(list[1].status, "Running");
  assert.equal(list[1].current, true);
  const done = list.find((x) => x.status !== "Next" && !x.current);
  assert.equal(done.status, "Won by you", "Sam walked the first season");
  assert.equal(done.dates, "20 Sep – 19 Oct");
});

test("the schedule is said in one line", () => {
  assert.equal(scheduleText(world(TODAY)), "A new season every month from the 20th");
  seq = 0;
  assert.equal(scheduleText(replay([E(ev.member("me", "Sam"), at("2026-09-10"))])), "Seasons start by hand");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ seasonv2 (v2 Season sheet): " + passed + " tests passed");
