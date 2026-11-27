// tracking.test.mjs — what a save may change about how a habit is recorded.

import assert from "node:assert/strict";
import { METRIC, SOURCE, AT_LEAST, AT_MOST } from "../js/schema.js";
import { phoneFeeds, bindingToSave, phoneNote } from "../js/tracking.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const BROWSER = { native: false };
const APP = { native: true };

const habit = (habitId, metric, source, direction = AT_LEAST) => ({ habitId, metric, source, direction });
const STEPS = habit("steps", METRIC.STEPS, SOURCE.HEALTH_CONNECT);
const SCREEN = habit("screen", METRIC.SCREEN_MINUTES, SOURCE.PAUSE, AT_MOST);
const VAPE = habit("vape", METRIC.PUFFS, SOURCE.MANUAL, AT_MOST);
const bound = (bindings = {}) => ({ bindings: new Map(Object.entries(bindings)) });

/** What a save in a browser writes when the choice is left as the screen opened it. */
function untouched(state, h) {
  const phone = phoneFeeds(state, h, "me", BROWSER);
  return bindingToSave({ here: SOURCE.MANUAL, auto: phone, phone });
}

test("a browser save leaves what the phone declared alone", () => {
  const s = bound({ "me|steps": SOURCE.HEALTH_CONNECT, "me|screen": SOURCE.PAUSE });
  assert.equal(phoneFeeds(s, STEPS, "me", BROWSER), true);
  assert.equal(untouched(s, STEPS), null);
  assert.equal(untouched(s, SCREEN), null);
});

test("choosing to log it in a browser still switches it", () => {
  assert.equal(bindingToSave({ here: SOURCE.MANUAL, auto: false, phone: true }), SOURCE.MANUAL);
});

test("somebody who has only used a browser is still typed in, whatever the habit defaults to", () => {
  assert.equal(untouched(bound(), STEPS), SOURCE.MANUAL);
  assert.equal(untouched(bound({ "me|screen": SOURCE.MANUAL }), STEPS), SOURCE.MANUAL);
});

test("a habit already typed in stays typed in", () => {
  const s = bound({ "me|steps": SOURCE.MANUAL, "me|screen": SOURCE.PAUSE });
  assert.equal(phoneFeeds(s, STEPS, "me", BROWSER), false);
  assert.equal(untouched(s, STEPS), SOURCE.MANUAL);
});

test("a habit added since the phone joined is left alone if the phone already feeds from that source", () => {
  assert.equal(untouched(bound({ "me|sleep": SOURCE.HEALTH_CONNECT }), STEPS), null);
  // A phone that only runs the app's own counters has never read a watch.
  assert.equal(untouched(bound({ "me|screen": SOURCE.PAUSE }), STEPS), SOURCE.MANUAL);
});

test("another member's phone says nothing about mine", () => {
  const s = bound({ "thabo|steps": SOURCE.HEALTH_CONNECT, "thabo|sleep": SOURCE.HEALTH_CONNECT });
  assert.equal(untouched(s, STEPS), SOURCE.MANUAL);
});

test("a leftover binding the engine does not believe is not kept", () => {
  const s = bound({ "me|vape": SOURCE.HEALTH_CONNECT, "me|screen": SOURCE.HEALTH_CONNECT });
  assert.equal(untouched(s, VAPE), SOURCE.MANUAL);
  assert.equal(untouched(s, SCREEN), SOURCE.MANUAL);
});

test("an automatic source with no choice on screen is left alone too", () => {
  assert.equal(untouched(bound({ "me|vape": SOURCE.PAUSE }), VAPE), null);
});

test("inside the app nothing changes: what the phone can read is what gets written", () => {
  const s = bound({ "me|steps": SOURCE.HEALTH_CONNECT });
  assert.equal(phoneFeeds(s, STEPS, "me", APP), false);
  assert.equal(bindingToSave({ here: SOURCE.HEALTH_CONNECT, auto: true, phone: false }), SOURCE.HEALTH_CONNECT);
  assert.equal(bindingToSave({ here: SOURCE.MANUAL, auto: false, phone: false }), SOURCE.MANUAL);
});

test("the note says what saving will do", () => {
  assert.match(phoneNote(true), /leaves it that way/);
  assert.match(phoneNote(false), /on your phone too/);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + (f.err && f.err.stack ? f.err.stack : f.err));
  process.exit(1);
}
console.log("✓ tracking choices: " + passed + " tests passed");
