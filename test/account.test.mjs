// account.test.mjs — signing in with Google, as decisions.
//
// ---- What went wrong ----
//
// There were no accounts, so a person was whatever member id their phone minted. Joining in the
// browser and again in Pause made two people; being kicked and rejoining made a third. Ivan had
// three. A Google account is the thing that lets a new phone ask "who am I?" instead of inventing
// somebody.
//
// What can go wrong when that is added is the mirror image, and it is worse: sign-in quietly
// changing WHO a phone is. So most of this file is the one decision, accountAction, on every
// combination of "what the server says" and "what this phone holds" — plus the things around it
// that would make a sign-in unsafe to start (a stray ?code= exchanged as ours) or unreadable to end
// (a failure shown as nothing).

import assert from "node:assert/strict";
import { replay } from "../js/habits.js";
import { ev, METRIC, AT_LEAST, PERIOD } from "../js/schema.js";
import {
  authorizeUrl, parseCallback, cleanedAddress, newVerifier, challengeFor, sessionFrom, needsRefresh,
  accountAction, linkResult, outcomeNote, changedIdentity, signInAvailable, NATIVE_REDIRECT,
  INVITE_ASKS, INVITE_QUIET_MS, askedFrom, inviteToSignIn, askedAfterLater, askedAfterSignOut,
} from "../js/account.js";
import { settingsModel, searchSettings } from "../js/settings.js";

let passed = 0;
const failures = [];
const pending = [];
function test(name, fn) {
  pending.push(Promise.resolve().then(fn).then(() => { passed += 1; }, (err) => { failures.push({ name, err }); }));
}

const ROOM = "HABIT-43M9UU";
const OTHER = "HABIT-7Q2XK9";
const IVAN_A = "member-ivan-a";
const IVAN_B = "member-ivan-b";

// ---------------------------------------------------------------------------
// The address to send somebody to
// ---------------------------------------------------------------------------

test("the sign-in address names Google, the way back, the challenge, and asks to choose an account", () => {
  const url = authorizeUrl({ supabaseUrl: "https://x.supabase.co/", redirectTo: "https://app.example/", challenge: "CHAL" });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://x.supabase.co/auth/v1/authorize", "the trailing slash on the base must not double up");
  assert.equal(u.searchParams.get("provider"), "google");
  assert.equal(u.searchParams.get("redirect_to"), "https://app.example/");
  assert.equal(u.searchParams.get("code_challenge"), "CHAL");
  assert.equal(u.searchParams.get("code_challenge_method"), "s256");
  // A phone holds several Google accounts; silently taking the first is how somebody is linked to
  // the wrong address.
  assert.equal(u.searchParams.get("prompt"), "select_account");
});

test("with any of the three parts missing there is no address, rather than a broken one", () => {
  assert.equal(authorizeUrl({ supabaseUrl: "", redirectTo: "https://a/", challenge: "c" }), "");
  assert.equal(authorizeUrl({ supabaseUrl: "https://x", redirectTo: "", challenge: "c" }), "");
  assert.equal(authorizeUrl({ supabaseUrl: "https://x", redirectTo: "https://a/", challenge: "" }), "");
});

// ---------------------------------------------------------------------------
// Reading what comes back
// ---------------------------------------------------------------------------

test("a code is ours only when a sign-in was started here", () => {
  assert.deepEqual(parseCallback("?code=abc", "", true), { kind: "code", code: "abc" });
  // Another service's ?code= in the address must never be exchanged as if we had asked for it.
  assert.equal(parseCallback("?code=abc", "", false), null);
});

test("an ordinary page load is not a sign-in", () => {
  assert.equal(parseCallback("", "", true), null);
  assert.equal(parseCallback("?tab=board&i=HI1.xyz", "#top", true), null);
});

test("an error is read from the query and from the fragment, with its reason in words", () => {
  const a = parseCallback("?error=access_denied&error_description=User+cancelled", "", true);
  assert.deepEqual(a, { kind: "error", message: "User cancelled" });
  const b = parseCallback("", "#error=server_error&error_description=Provider+is+not+enabled", true);
  assert.deepEqual(b, { kind: "error", message: "Provider is not enabled" });
  // A bare error code still says something.
  assert.equal(parseCallback("?error=access_denied", "", true).message, "access_denied");
});

test("an error in the address is ignored when no sign-in was started", () => {
  assert.equal(parseCallback("?error=access_denied", "", false), null);
});

test("a finished sign-in's leftovers are taken out of the address and nothing else is", () => {
  assert.equal(cleanedAddress("/", "?code=abc&tab=board&i=HI1.q", ""), "/?tab=board&i=HI1.q");
  assert.equal(cleanedAddress("/", "?error=access_denied&error_description=No", "#x=1"), "/#x=1");
  assert.equal(cleanedAddress("/i/HI1.q", "?code=z", ""), "/i/HI1.q");
});

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------

test("the challenge is the S256 hash the OAuth spec gives as its own example", async () => {
  // RFC 7636, appendix B. If this one is wrong, every sign-in is refused and nothing says why.
  const challenge = await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
  assert.equal(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("a verifier is 43 url-safe characters, and different each time", () => {
  const a = newVerifier();
  const b = newVerifier();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
  assert.equal(newVerifier(new Uint8Array(32)), "A".repeat(43));
});

// ---------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------

const REPLY = {
  access_token: "AT", refresh_token: "RT", expires_in: 3600, expires_at: 2_000_000,
  user: { id: "u-1", email: "ivan@example.com", user_metadata: { full_name: "Ivan K" } },
};

test("a sign-in reply is kept to the few things the app uses, with the expiry in milliseconds", () => {
  assert.deepEqual(sessionFrom(REPLY, 1), {
    accessToken: "AT", refreshToken: "RT", expiresAt: 2_000_000_000, userId: "u-1", email: "ivan@example.com", name: "Ivan K",
  });
});

test("with no absolute expiry, the lifetime counts from now", () => {
  const s = sessionFrom({ ...REPLY, expires_at: undefined, expires_in: 100 }, 5_000);
  assert.equal(s.expiresAt, 5_000 + 100_000);
});

test("anything that is not a whole sign-in is null, not a half-signed-in phone", () => {
  assert.equal(sessionFrom(null), null);
  assert.equal(sessionFrom({}), null);
  assert.equal(sessionFrom({ ...REPLY, access_token: "" }), null);
  assert.equal(sessionFrom({ ...REPLY, refresh_token: undefined }), null);
  assert.equal(sessionFrom({ ...REPLY, user: {} }), null);
});

test("a token is refreshed a minute before it runs out, not after", () => {
  const s = { accessToken: "AT", expiresAt: 1_000_000 };
  assert.equal(needsRefresh(s, 900_000), false);
  assert.equal(needsRefresh(s, 940_001), true);
  assert.equal(needsRefresh(null, 0), true);
});

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

const server = (code, memberId) => ({ code, memberId, name: "Ivan" });
const phone = (code, memberId) => ({ code, memberId });

test("a new phone with nobody on it becomes the account's person", () => {
  // The whole point: Ivan on his third phone is Ivan, not a fourth Ivan.
  assert.equal(accountAction(server(ROOM, IVAN_A), phone(null, "fresh-minted-id")), "restore");
});

test("a phone in the account's room as somebody else becomes the account's person", () => {
  assert.equal(accountAction(server(ROOM, IVAN_A), phone(ROOM, IVAN_B)), "switch");
});

test("a phone that already is the account's person has nothing to do", () => {
  assert.equal(accountAction(server(ROOM, IVAN_A), phone(ROOM, IVAN_A)), "linked");
});

test("a phone in a different room is never moved", () => {
  // Silently repointing somebody at another group is worse than refusing, so this is refusing.
  assert.equal(accountAction(server(ROOM, IVAN_A), phone(OTHER, IVAN_B)), "other-room");
});

test("an account that is nobody yet, on a phone that is somebody, links them", () => {
  assert.equal(accountAction(null, phone(ROOM, IVAN_A)), "link");
});

test("an account that is nobody, on a phone that is nobody, waits", () => {
  assert.equal(accountAction(null, phone(null, "x")), "empty");
});

test("a server row missing half its answer is treated as no row, never as a guess", () => {
  assert.equal(accountAction({ code: ROOM, memberId: "" }, phone(ROOM, IVAN_A)), "link");
  assert.equal(accountAction({ code: "", memberId: IVAN_A }, phone(null, "x")), "empty");
  assert.equal(accountAction(undefined, undefined), "empty");
});

test("anything but a plain yes to linking is no", () => {
  assert.equal(linkResult("linked"), "linked");
  assert.equal(linkResult("taken"), "taken");
  // Not being sure you are somebody is the same as not being them.
  assert.equal(linkResult(null), "taken");
  assert.equal(linkResult({}), "taken");
  assert.equal(linkResult("LINKED"), "taken");
});

// ---------------------------------------------------------------------------
// What to say
// ---------------------------------------------------------------------------

test("every way a sign-in can end has words, and the ones that matter say who", () => {
  for (const kind of ["restored", "switched", "linked", "already", "signed-in", "taken", "other-room", "cancelled", "expired", "error"]) {
    assert.ok(outcomeNote({ kind }).length > 10, kind + " has no words");
  }
  assert.match(outcomeNote({ kind: "restored", email: "i@x.com", name: "Ivan" }), /i@x\.com.*Ivan/);
  assert.match(outcomeNote({ kind: "error", message: "Provider is not enabled" }), /Provider is not enabled/);
  assert.equal(outcomeNote({ kind: "nonsense" }), "");
  assert.equal(outcomeNote(null), "");
});

test("only restoring and switching count as having changed who the phone is", () => {
  assert.equal(changedIdentity({ kind: "restored" }), true);
  assert.equal(changedIdentity({ kind: "switched" }), true);
  for (const kind of ["linked", "already", "taken", "other-room", "signed-in", "error"]) {
    assert.equal(changedIdentity({ kind }), false, kind);
  }
  assert.equal(changedIdentity(null), false);
});

// ---------------------------------------------------------------------------
// Whether to offer it at all
// ---------------------------------------------------------------------------

test("Google sign-in is offered in a browser when it is on, and inside Pause only with native sign-in", () => {
  assert.equal(signInAvailable({ enabled: true, embedded: false }), true);
  // Google refuses to run its sign-in inside an embedded WebView, so a button there is an error page.
  assert.equal(signInAvailable({ enabled: true, embedded: true }), false);
  assert.equal(signInAvailable({ enabled: true, embedded: true, nativeGoogle: true }), true);
  assert.equal(signInAvailable({ enabled: false, embedded: false }), false, "off means off, everywhere");
});
test("Pause's link back is spelled exactly as the shell expects it, and is what the address names", () => {
  // SignIn.kt refuses to open any address whose redirect is not this string, character for character.
  assert.equal(NATIVE_REDIRECT, "com.pause.breathe://auth");
  const u = new URL(authorizeUrl({ supabaseUrl: "https://x.supabase.co", redirectTo: NATIVE_REDIRECT, challenge: "abc" }));
  assert.equal(u.searchParams.get("redirect_to"), NATIVE_REDIRECT);
  assert.equal(u.pathname, "/auth/v1/authorize");
});


// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const TZ = "Africa/Johannesburg";
const T0 = Date.UTC(2026, 9, 1, 4);
const world = () => replay([
  { eventId: "e1", ts: T0, seq: 1, author: "me", ...ev.member("me", "Sam") },
  { eventId: "e2", ts: T0, seq: 2, author: "me", ...ev.habit("steps", { name: "Steps", tz: TZ, scored: true, period: PERIOD.DAY, direction: AT_LEAST, target: 6000, metric: METRIC.STEPS }) },
]);
const settings = (account) => settingsModel({ state: world(), me: "me", today: "2026-12-01", caps: { embedded: false }, account });
const row = (m) => m.sections.flatMap((s) => s.rows).find((r) => r.id === "google");

test("Settings has no Google row where sign-in is off", () => {
  assert.equal(row(settings(null)), undefined);
  assert.equal(row(settings({ available: false, signedIn: false })), undefined);
  assert.equal(settings(null).sections.some((s) => s.id === "account"), false, "no empty heading either");
});

test("Settings offers the Google account, signed out and signed in", () => {
  const out = row(settings({ available: true, signedIn: false }));
  assert.equal(out.value, "Not set up");
  assert.equal(out.off, true);
  assert.deepEqual(out.action, { kind: "account" });
  const inn = row(settings({ available: true, signedIn: true }));
  assert.equal(inn.value, "Signed in");
  assert.equal(inn.off, false);
});

test("somebody who has lost their phone can find it by what they would type", () => {
  const index = settings({ available: true, signedIn: false }).index;
  for (const q of ["gmail", "sign in", "new phone", "reinstall", "google account", "log out"]) {
    assert.ok(searchSettings(index, q).some((r) => r.id === "google"), "'" + q + "' should find the Google account");
  }
});

// ---------------------------------------------------------------------------
// Asking people to sign in
// ---------------------------------------------------------------------------
//
// Signing in is what stops a person becoming two or three, and it only works for somebody who has
// done it, so Today asks. What would go wrong is the opposite of the Ivan problem: a line that never
// goes away, or one that comes back after somebody has said no or signed in, until they stop trusting
// the app. So the whole of when-to-ask is one function, and these are its edges.

const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 11, 16, 8);
const ask = (over = {}) => inviteToSignIn({ available: true, signedIn: false, asked: null, now: FIRST, ...over });

test("a phone that has never been asked is asked", () => {
  assert.equal(ask(), true);
  assert.equal(ask({ asked: { count: 0, last: 0 } }), true);
});

test("nobody is asked who has signed in, or who cannot (an older Pause, or the switch off)", () => {
  assert.equal(ask({ signedIn: true }), false);
  assert.equal(ask({ available: false }), false, "a line that leads nowhere is worse than none");
  assert.equal(ask({ signedIn: true, available: false }), false);
});

test("'Not now' holds for three days and then the line comes back", () => {
  const once = askedAfterLater(null, FIRST);
  assert.deepEqual(once, { count: 1, last: FIRST });
  assert.equal(ask({ asked: once, now: FIRST + 1000 }), false, "gone straight away");
  assert.equal(ask({ asked: once, now: FIRST + INVITE_QUIET_MS - 1 }), false, "still gone a moment before three days");
  assert.equal(ask({ asked: once, now: FIRST + INVITE_QUIET_MS }), true, "back on the third day");
  assert.equal(INVITE_QUIET_MS, 3 * DAY);
});

test("put off three times, it stops asking for good", () => {
  let asked = null;
  let now = FIRST;
  for (let i = 1; i <= INVITE_ASKS; i += 1) {
    assert.equal(ask({ asked, now }), true, "ask number " + i);
    asked = askedAfterLater(asked, now);
    now += INVITE_QUIET_MS;
  }
  assert.equal(asked.count, INVITE_ASKS);
  assert.equal(ask({ asked, now }), false);
  assert.equal(ask({ asked, now: now + 400 * DAY }), false, "a year later is still no: Settings has it");
  assert.equal(askedAfterLater(asked, now).count, INVITE_ASKS, "the count never runs past the last ask");
});

test("signing out on purpose is an answer: the line does not come back", () => {
  const out = askedAfterSignOut(FIRST);
  assert.equal(ask({ asked: out, now: FIRST + 30 * DAY }), false);
  // ...but a session that simply ran out (never asked, never put off) is asked again.
  assert.equal(ask({ asked: null }), true);
});

test("storage that is empty, damaged or from a clock that was wrong is read safely", () => {
  for (const raw of [undefined, null, "yes", 7, [], {}, { count: "2" }, { count: -1, last: -5 }, { count: 1.5 }, { count: NaN, last: Infinity }]) {
    assert.deepEqual(askedFrom(raw), { count: 0, last: 0 }, "reads as never asked: " + JSON.stringify(raw));
    assert.equal(ask({ asked: raw }), true);
  }
  assert.deepEqual(askedFrom({ count: 99, last: FIRST }), { count: INVITE_ASKS, last: FIRST }, "a count past the end is the end");
  // Put off "a year from now" by a clock that has since been corrected: not a year of silence.
  assert.equal(ask({ asked: { count: 1, last: FIRST + 365 * DAY }, now: FIRST }), true);
});

// ---------------------------------------------------------------------------

await Promise.all(pending);
if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + f.err.message);
  console.error("✗ account: " + failures.length + " failed, " + passed + " passed");
  process.exit(1);
}
console.log("✓ account: " + passed + " tests passed");
