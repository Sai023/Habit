// levelseen.js — which level this device has already celebrated.
//
// A level-up is noticed here rather than pushed from anywhere: the app remembers the last level it
// showed this person, and the first paint that finds a higher one opens the level moment once (the
// moment itself is in awardsv2sheet.js). Levels bank overnight (see levels.js), so this is a
// morning screen.

import { shouldCelebrate } from "../levels.js";

const SEEN_KEY = (memberId) => "level-seen:" + memberId;

/** The level last shown to this person on this device, or null the first time. */
export function seenLevel(memberId) {
  try {
    const raw = localStorage.getItem(SEEN_KEY(memberId));
    return raw == null ? null : Number(raw);
  } catch { return null; }
}
export function markSeen(memberId, level) {
  try { localStorage.setItem(SEEN_KEY(memberId), String(level)); } catch { /* unavailable */ }
}

/**
 * Should a paint open the celebration? Once per level, and never on the first sight of a level —
 * somebody installing the update at Level 7 gets Level 7 on the header, not seven fanfares.
 */
export function levelUpDue(memberId, level) {
  const seen = seenLevel(memberId);
  if (seen == null) markSeen(memberId, level); // first sight on this device: adopt it silently
  return shouldCelebrate(seen, level);
}
