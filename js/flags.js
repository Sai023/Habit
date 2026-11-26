// flags.js — whether the v2 screens are on.
//
// v2 is built behind a switch so the group can try it on their own phones before it becomes the
// only Today. `?v2=1` turns it on and is remembered; `?v2=0` turns it off; with neither in the
// address, the remembered choice stands. Pure: the caller hands in the address and what storage
// holds, and writes back what this returns.

export const V2_KEY = "gb.v2";

/** On or off, from the query string and the stored value ("1" means on). */
export function v2From(search, stored) {
  const params = new URLSearchParams(search || "");
  if (params.has("v2")) return params.get("v2") !== "0";
  return stored === "1";
}

/** What to store after reading [search], or null to leave storage alone. */
export function v2ToStore(search) {
  const params = new URLSearchParams(search || "");
  if (!params.has("v2")) return null;
  return params.get("v2") !== "0" ? "1" : "0";
}
