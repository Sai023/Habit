// flags.js — whether the v2 screens (the new Today, Board and Me) are on.
//
// They are the default. A phone that has chosen nothing gets them; a phone that chose the current
// screens (Settings' "Back to the current screens", or `?v2=0` in the address) keeps those until it
// chooses again. `?v2=1` and `?v2=0` in the address choose, and are remembered; with neither, the
// remembered choice stands, and with no remembered choice the new screens are on. Only a stored "0"
// turns them off, so a phone that cannot store anything, or holds a value nobody writes, still gets
// the new screens. Pure: the caller hands in the address and what storage holds, and writes back what
// this returns.

export const V2_KEY = "gb.v2";

/** On or off, from the query string and the stored value ("0" is the one choice that turns them off). */
export function v2From(search, stored) {
  const params = new URLSearchParams(search || "");
  if (params.has("v2")) return params.get("v2") !== "0";
  return stored !== "0";
}

/** What to store after reading [search], or null to leave storage alone. */
export function v2ToStore(search) {
  const params = new URLSearchParams(search || "");
  if (!params.has("v2")) return null;
  return params.get("v2") !== "0" ? "1" : "0";
}
