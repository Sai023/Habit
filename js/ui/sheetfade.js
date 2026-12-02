// sheetfade.js — when a scrolling sheet should say "there is more below".
//
// A sheet that scrolls fades its foot, so a line cut in half by the edge reads as "scroll for more"
// rather than as broken. It used to fade whenever the panel COULD scroll at all, and that put the fade
// where it was wrong twice, which is the same mistake twice:
//
//   - a sheet that overflows by a few pixels, like the level-up screen on a small phone, is only
//     overflowing into its own bottom padding. Nothing is below the fold but empty space, and the
//     fade (held up by that padding, because a sticky box cannot leave its parent's content box)
//     landed on the last button instead of under it;
//   - a sheet scrolled to its end has nothing below at all, and wore the fade over its last 28px,
//     which on every sheet is its last control.
//
// So the fade belongs to REAL content below the fold: more than the panel's own padding is left to
// scroll. Pure, so what counts as "more" is tested without a browser.

/** What is left to scroll, in pixels, beyond which it is not a rounding error. */
export const SLACK = 4;

/**
 * Whether there is real content below what a panel shows.
 *
 * [scrollHeight], [clientHeight] and [scrollTop] are the panel's own; [paddingBottom] is its bottom
 * padding, which is scroll distance but not content.
 */
export function moreBelow({ scrollHeight, clientHeight, scrollTop, paddingBottom = 0 }) {
  const numbers = [scrollHeight, clientHeight, scrollTop, paddingBottom];
  if (!numbers.every((n) => Number.isFinite(n))) return false;
  const left = scrollHeight - clientHeight - scrollTop;
  return left > paddingBottom + SLACK;
}
