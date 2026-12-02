// sheetfade.test.mjs — when a scrolling sheet says "there is more below".
//
// Found on a real phone: the level-up screen's button had its top half darkened and its label cut
// across, by the fade that hints a sheet scrolls. The fade was drawn whenever the sheet COULD scroll,
// which put it over the last control of a sheet that overflowed by a few pixels, and over the last
// control of every sheet scrolled to its end. It belongs to real content below the fold.

import assert from "node:assert/strict";
import { moreBelow, SLACK } from "../js/ui/sheetfade.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

/** A panel 600px tall with 28px of bottom padding (the v2 sheet's), content [more] px beyond it. */
const panel = (o = {}) => ({ clientHeight: 600, paddingBottom: 28, scrollTop: 0, scrollHeight: 600, ...o });

test("a sheet that fits has nothing below", () => {
  assert.equal(moreBelow(panel()), false);
  assert.equal(moreBelow(panel({ scrollHeight: 600.4 })), false, "a fraction of a pixel is not more");
});

test("overflowing only into its own bottom padding is not more below", () => {
  // The level-up screen on a 365x627 page overflowed by 25px: padding, and the fade sat on the button.
  assert.equal(moreBelow(panel({ scrollHeight: 625 })), false);
  assert.equal(moreBelow(panel({ scrollHeight: 628 })), false, "exactly the padding");
  assert.equal(moreBelow(panel({ scrollHeight: 628 + SLACK })), false, "and the slack");
  assert.equal(moreBelow(panel({ scrollHeight: 628 + SLACK + 1 })), true, "one pixel of real content tips it");
});

test("real content below shows it, and scrolling to the end takes it away", () => {
  const tall = { scrollHeight: 900 };                 // 300px beyond the panel: 272 of it content
  assert.equal(moreBelow(panel({ ...tall, scrollTop: 0 })), true);
  assert.equal(moreBelow(panel({ ...tall, scrollTop: 200 })), true);
  assert.equal(moreBelow(panel({ ...tall, scrollTop: 267 })), true, "5px of content still below");
  assert.equal(moreBelow(panel({ ...tall, scrollTop: 268 })), false, "only padding and slack left");
  assert.equal(moreBelow(panel({ ...tall, scrollTop: 300 })), false, "at the very end");
});

test("a rubber-band overscroll above the top, or below the end, does not invent content", () => {
  assert.equal(moreBelow(panel({ scrollHeight: 900, scrollTop: -20 })), true, "pulled down from the top: still more below");
  assert.equal(moreBelow(panel({ scrollHeight: 900, scrollTop: 320 })), false, "pulled past the end");
  assert.equal(moreBelow(panel({ scrollHeight: 600, scrollTop: -20 })), false, "nothing to scroll, however it is pulled");
});

test("a panel with no padding is separated from 'more' by the slack alone", () => {
  assert.equal(moreBelow({ scrollHeight: 604, clientHeight: 600, scrollTop: 0, paddingBottom: 0 }), false);
  assert.equal(moreBelow({ scrollHeight: 605, clientHeight: 600, scrollTop: 0, paddingBottom: 0 }), true);
  assert.equal(moreBelow({ scrollHeight: 605, clientHeight: 600, scrollTop: 0 }), true, "padding defaults to none");
});

test("numbers that cannot be trusted give no fade rather than a wrong one", () => {
  for (const bad of [NaN, undefined, Infinity, null]) {
    assert.equal(moreBelow(panel({ scrollHeight: bad })), false, "scrollHeight " + bad);
    assert.equal(moreBelow(panel({ clientHeight: bad })), false, "clientHeight " + bad);
    assert.equal(moreBelow(panel({ scrollTop: bad })), false, "scrollTop " + bad);
  }
});

test("a phone's safe-area inset is padding like any other", () => {
  // 28px of v2 padding plus a 24px gesture-bar inset: 52px that is not content.
  const base = { clientHeight: 600, scrollTop: 0, paddingBottom: 52 };
  assert.equal(moreBelow({ ...base, scrollHeight: 650 }), false);
  assert.equal(moreBelow({ ...base, scrollHeight: 656 }), false);
  assert.equal(moreBelow({ ...base, scrollHeight: 657 }), true);
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ sheet fade (more below, only when there is): " + passed + " tests passed");
