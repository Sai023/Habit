// tracking.js — what saving may change about how my habits are recorded. Pure, so it is node-testable.
//
// A binding is mine rather than this screen's: written from a browser, it applies on my phone too.
// A browser can feed nothing, so it showed "I log it" for everything and every save wrote that over
// what the phone was doing, including a save that only changed a number. The phone declares its
// bindings again only when it joins or is given Health Connect access, so the damage stayed.
//
// The rule: a browser leaves an automatic source alone unless "I log it" is chosen there. Inside the
// app nothing changes, because that screen is on the phone and what it can read is the truth.

import { sourceFor } from "./habits.js";
import { AUTOMATIC_SOURCES, SOURCE } from "./schema.js";

/**
 * Whether this screen is only a browser and my phone is what feeds [habit].
 *
 * My own binding says so outright. With none, the habit's default stands in, and that default only
 * describes me if my phone already feeds something else of mine from the same source. For somebody
 * who has only ever used a browser it would call every new habit watch-fed.
 *
 * [device] is caps(): `native` is true when the phone app is on the other end of the bridge.
 */
export function phoneFeeds(state, habit, me, { native = false } = {}) {
  if (native) return false;
  const source = sourceFor(state, habit, me);
  if (!AUTOMATIC_SOURCES.has(source)) return false;
  const mine = me + "|";
  return state.bindings.has(mine + habit.habitId)
    || [...state.bindings].some(([key, bound]) => key.startsWith(mine) && bound === source);
}

/**
 * The binding a save writes for one habit of mine, or null to leave it as it is.
 *
 * [here] is what the screen's own device could feed it with, [auto] whether the automatic choice is
 * the one selected, and [phone] the answer from phoneFeeds.
 */
export function bindingToSave({ here, auto, phone }) {
  if (!auto) return SOURCE.MANUAL;
  return phone ? null : here;
}

/** The line under the choice when the phone does the recording and this screen cannot. */
export function phoneNote(auto) {
  return auto
    ? "Your phone fills this in. Saving here leaves it that way."
    : "After saving you log this yourself, on your phone too. A day you don't log counts as a miss.";
}
