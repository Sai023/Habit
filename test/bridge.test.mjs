// bridge.test.mjs — the handshake, and the one line in it that fails silently.
//
// ---- Why this file exists ----
//
// The shell announces what it can do; this side reads that announcement and hides any control the
// shell could not honour. The reading is done by rebuilding the capability object WHOLE, field by
// named field — so a capability the shell sends that this side forgets to name is dropped on the
// floor and reads as false forever.
//
// That failure is invisible from both ends. The shell sees a well-formed announcement go out. The
// page sees a capability it believes is absent, and correctly hides the control — which looks
// exactly like an older shell that genuinely lacks the feature. Nothing errors, nothing warns, and
// the feature is simply never reachable. It happened with focusSettings: the shell advertised it,
// the page never read it, and the button that opens the screen-time limits could not have appeared
// on any device.
//
// So the test is not "does this field work". It is "is every field the shell sends readable at
// all", written so that adding one to the shell without adding it here fails here.

import assert from "node:assert/strict";
import { installBridge, caps, setSheetOpen, shellToday, readPause, readPhoneToday, openPhoneSetting, openSignIn, setIdentity } from "../js/bridge.js";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

/**
 * Every capability HabitBridge.kt puts into the onBridgeReady payload.
 *
 * Keep this in step with announceReady(). It is a hand-copied list because the two halves are
 * separate repositories that cannot import from each other — which is the whole reason the drift
 * this file catches is possible in the first place.
 */
const FLAGS = ["healthConnect", "embedded", "focusSettings", "manualSync", "video", "focusHoursLink", "settingsPages", "nativeGoogle"];

/**
 * Announced, but not a flag — it carries a NAME.
 *
 * `healthApp` is the app that fills Health Connect on that phone, and it is a string because the
 * control it draws has to say which app it is about to open. Its version of "no" is "", which is
 * why it cannot ride along in the boolean checks below.
 *
 * Kept as a list rather than special-cased inline so the next one costs one line instead of a
 * rewrite — the payload has been all-booleans for four capabilities and stopped being so at the
 * fifth, and it will happen again.
 */
const NAMES = ["healthApp"];

const ANNOUNCED = ["version", ...FLAGS, ...NAMES];

/** What each capability reads as when nobody has said otherwise. */
function absent(key) {
  return NAMES.includes(key) ? "" : false;
}

function fakeShell() {
  const calls = [];
  globalThis.window = globalThis;
  globalThis.PauseNative = new Proxy({}, {
    get: (_, name) => (typeof name === "string" ? (json) => calls.push([name, json]) : undefined),
    has: () => true,
  });
  return calls;
}

function announce(payload) {
  fakeShell();
  installBridge({});
  // The shell reaches these through window.HabitBridge; installBridge is what puts them there.
  globalThis.HabitBridge.onBridgeReady(JSON.stringify(payload));
}

// ---------------------------------------------------------------------------

// First, because the capability object is module state that an announcement replaces and nothing
// resets. This is the state a plain browser stays in for its whole life, and the only point in the
// file where "nothing has been announced yet" is still true.
test("before the shell says anything, every capability is false", () => {
  installBridge({});
  assert.equal(caps().native, false, "native");
  for (const k of ANNOUNCED) {
    if (k === "version") continue;
    assert.equal(
      caps()[k], absent(k),
      k + " must start empty, so a control is never drawn on a guess",
    );
  }
  assert.equal(caps().version, 0);
});

test("every capability the shell announces is readable", () => {
  // All true, so a field that is simply not read shows up as false and names itself.
  const payload = { version: 1, setup: null };
  for (const k of ANNOUNCED) {
    payload[k] = k === "version" ? 1 : NAMES.includes(k) ? "Samsung Health" : true;
  }

  announce(payload);
  const got = caps();

  const dropped = ANNOUNCED.filter((k) => !got[k]);
  assert.deepEqual(
    dropped, [],
    "announced by the shell but not read in onBridgeReady, so they can never be true: "
      + dropped.join(", "),
  );
});

test("a capability the shell omits is false, not undefined", () => {
  // Screens branch on these. `undefined` is falsy and would behave, but it also means "this build
  // has never heard of the feature", which is a different thing from "this shell cannot do it" the
  // moment anyone logs or reports one.
  announce({ version: 1 });
  const got = caps();
  for (const k of ANNOUNCED) {
    if (k === "version") continue;
    assert.equal(got[k], absent(k), k + " should be empty when the shell does not announce it");
  }
});

// The phone's state, announced by 7.7.2 (83) and later: PhoneToday.pauseJson and todayJson. Field
// names copied from PhoneToday.kt, for the same reason FLAGS is copied from HabitBridge.kt.
test("Pause's status and today's minutes are read off the announcement", () => {
  announce({
    version: 1, embedded: true,
    pause: { accessibility: false, usageAccess: true, lastHeardAt: 1764150000000 },
    phoneToday: {
      source: "usage", minutes: 52,
      apps: [{ name: "TikTok", minutes: 9 }, { name: "Instagram", minutes: 43 }],
      breathingScreens: 5, opens: 4, walkedAway: 1,
    },
  });
  const now = shellToday();
  assert.deepEqual(now.pause, { accessibility: false, usageAccess: true, lastHeardAt: 1764150000000 });
  assert.equal(now.phoneToday.source, "usage");
  assert.deepEqual(now.phoneToday.apps.map((a) => a.name), ["Instagram", "TikTok"], "longest first");
  assert.equal(now.phoneToday.walkedAway, 1);
});

test("a shell too old to send Pause's status reads as unknown, never as off", () => {
  announce({ version: 1, embedded: true });
  assert.equal(shellToday().pause, null);
  assert.equal(shellToday().phoneToday, null);
  assert.equal(readPause({}).accessibility, true, "only an explicit false is off");
  assert.equal(readPause({ accessibility: null }).accessibility, true);
  assert.equal(readPhoneToday({ minutes: "x", apps: [{ name: 3 }, null] }).minutes, 0);
  assert.deepEqual(readPhoneToday({ apps: [{ name: 3 }, null] }).apps, [], "nothing that is not a named app");
});

test("an announcement from an older shell does not throw", () => {
  // The page deploys the moment it is pushed; the APK is installed by hand whenever somebody gets
  // round to it. A payload missing half these fields is the normal state for days at a time.
  announce({ version: 1, embedded: true });
  assert.equal(caps().embedded, true);
  assert.equal(caps().focusSettings, false);
  assert.equal(caps().native, true);
  // A shell too old to name the provider must not have the page offering to open "Open undefined".
  assert.equal(caps().healthApp, "");
});

test("a provider name that is not a string is treated as no name at all", () => {
  // The shell sends "" when it has never seen a write. An older one sends nothing. Both have to
  // land on the same falsy string, because the button is drawn on truthiness and "Open true" is
  // the kind of thing that ships.
  announce({ version: 1, healthApp: true });
  assert.equal(caps().healthApp, "");
});

test("setSheetOpen tells the shell whether a sheet is open, true and false alike", () => {
  // installBridge() itself calls requestReady() on a shell that has one, so the fake's call log
  // starts with that — only the setSheetOpen calls are this test's business.
  const calls = fakeShell();
  installBridge({});
  setSheetOpen(true);
  setSheetOpen(false);
  const sheetCalls = calls.filter(([name]) => name === "setSheetOpen");
  assert.deepEqual(
    sheetCalls.map(([name, json]) => [name, JSON.parse(json).open]),
    [["setSheetOpen", true], ["setSheetOpen", false]],
  );
});

// 7.11: one Settings screen. The phone sends what its pages are set to, and opens one at a time.
test("the phone's settings are read off the announcement", () => {
  announce({ version: 1, embedded: true, settingsPages: true, phoneSettings: { budgetMinutes: 120, apps: 5, name: "Sam" } });
  const sent = shellToday().phoneSettings;
  assert.deepEqual([sent.budgetMinutes, sent.apps, sent.name], [120, 5, "Sam"]);
  announce({ version: 1, embedded: true });
  assert.equal(shellToday().phoneSettings, null, "an older app sends none");
});

test("opening a phone setting names the page, or opens the closest thing an older app has", () => {
  const opened = (payload, page) => {
    const calls = fakeShell();
    installBridge({});
    globalThis.HabitBridge.onBridgeReady(JSON.stringify(payload));
    calls.length = 0;
    const ok = openPhoneSetting(page);
    return [ok, calls.map(([name, json]) => [name, JSON.parse(json || "{}")])];
  };
  assert.deepEqual(opened({ version: 1, embedded: true, settingsPages: true }, "apps"), [true, [["openPhoneSetting", { page: "apps" }]]]);
  assert.deepEqual(opened({ version: 1, embedded: true, focusSettings: true }, "budget"), [true, [["openFocus", {}]]]);
  assert.deepEqual(opened({ version: 1, embedded: true }, "apps"), [true, [["openSettings", {}]]]);
  assert.deepEqual(opened({ version: 1, embedded: false }, "apps"), [false, []]);
});

// The status line needs Health Connect, so the phone sends its settings again once it knows, and
// again when one of its pages closes, without announcing everything afresh.
test("the phone can send its settings on their own, and the page is told", () => {
  let told = 0;
  fakeShell();
  installBridge({ onPhoneSettings: () => { told += 1; } });
  globalThis.HabitBridge.onBridgeReady(JSON.stringify({ version: 1, embedded: true, settingsPages: true, pause: { accessibility: true } }));
  globalThis.HabitBridge.onPhoneSettings(JSON.stringify({ budgetMinutes: 90, status: { ok: true, title: "Everything's working", page: "health" } }));
  assert.equal(told, 1);
  assert.equal(shellToday().phoneSettings.budgetMinutes, 90);
  assert.equal(shellToday().phoneSettings.status.title, "Everything's working");
  assert.equal(shellToday().pause.accessibility, true, "the rest of what the phone said is kept");
  globalThis.HabitBridge.onPhoneSettings("junk");
  assert.equal(told, 1, "nonsense changes nothing");
  assert.equal(shellToday().phoneSettings.budgetMinutes, 90);
});

// Google sign-in (the browser leg inside Pause). The shell opens the browser and hands the link's
// answer back; the page tells the shell who it became. Each is one narrow call.
test("a sign-in coming back is handed to the page as a clean query, and only that", () => {
  const got = [];
  fakeShell();
  installBridge({ onSignInReturn: (search) => got.push(search) });
  globalThis.HabitBridge.onSignInReturn(JSON.stringify({ search: "?code=abcdefgh12345678" }));
  globalThis.HabitBridge.onSignInReturn(JSON.stringify({ search: "" }));
  globalThis.HabitBridge.onSignInReturn(JSON.stringify({ search: 5 }));
  globalThis.HabitBridge.onSignInReturn(JSON.stringify({}));
  globalThis.HabitBridge.onSignInReturn("junk");
  assert.deepEqual(got, ["?code=abcdefgh12345678"]);
});

test("openSignIn and setIdentity reach the shell as JSON, and say false when there is no shell", () => {
  const calls = fakeShell();
  assert.equal(openSignIn("https://x.supabase.co/auth/v1/authorize?provider=google"), true);
  assert.deepEqual(JSON.parse(calls.at(-1)[1]), { url: "https://x.supabase.co/auth/v1/authorize?provider=google" });
  assert.equal(calls.at(-1)[0], "openSignIn");

  assert.equal(setIdentity({ code: "HABIT-43M9UU", memberId: "m-1", name: "Ivan" }), true);
  assert.equal(calls.at(-1)[0], "setIdentity");
  assert.deepEqual(JSON.parse(calls.at(-1)[1]), { code: "HABIT-43M9UU", memberId: "m-1", name: "Ivan" });
  assert.deepEqual(JSON.parse((setIdentity({ code: "C", memberId: "m" }), calls.at(-1)[1])).name, "", "no name is sent as empty, not undefined");

  delete globalThis.PauseNative;
  assert.equal(openSignIn("https://x"), false);
  assert.equal(setIdentity({ code: "C", memberId: "m" }), false);
});

if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + f.err.message);
  console.error("✗ bridge: " + failures.length + " failed, " + passed + " passed");
  process.exit(1);
}
console.log("✓ bridge: " + passed + " tests passed");
