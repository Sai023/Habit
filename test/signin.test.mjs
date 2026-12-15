// signin.test.mjs — signing in with Google, end to end, with the network and storage faked.
//
// account.test.mjs checks the decision. This checks that the joins around it do what the decision
// said: the right thing is written to the right place, a one-time code is used once, a failure ends
// as words instead of as a phone that is half signed in, and the background check that runs at every
// startup can remember somebody but can never move them.
//
// The faked parts are small on purpose — a Map for storage, a recording adapter — so a failure here
// is about the logic and not about the fake.

import assert from "node:assert/strict";
import { makeSignIn } from "../js/signin.js";
import { makeAccountAdapter } from "../js/account-adapter.js";

let passed = 0;
const failures = [];
const pending = [];
function test(name, fn) {
  pending.push(Promise.resolve().then(fn).then(() => { passed += 1; }, (err) => { failures.push({ name, err }); }));
}

const ROOM = "HABIT-43M9UU";
const OTHER = "HABIT-7Q2XK9";
const A = "member-a-0000";
const B = "member-b-0000";

const SESSION_REPLY = {
  access_token: "AT1", refresh_token: "RT1", expires_in: 3600,
  user: { id: "u-1", email: "ivan@example.com", user_metadata: { full_name: "Ivan" } },
};

/** A sign-in wired to fakes. `serverRow` is what the server says about this Google account. */
function rig({ serverRow = null, local = { code: null, memberId: "fresh", name: "" }, linkReply = "linked", adoptOk = true, now = 1_000_000 } = {}) {
  const store = new Map();
  const calls = [];
  let clock = now;
  let navigated = null;
  const failWith = {};
  const adapter = {
    exchange: async (code, verifier) => { calls.push(["exchange", code, verifier]); if (failWith.exchange) throw failWith.exchange; return SESSION_REPLY; },
    idToken: async (token, nonce) => { calls.push(["idToken", token, nonce]); return SESSION_REPLY; },
    refresh: async (rt) => { calls.push(["refresh", rt]); if (failWith.refresh) throw failWith.refresh; return { ...SESSION_REPLY, access_token: "AT2", refresh_token: "RT2" }; },
    logout: async (t) => { calls.push(["logout", t]); if (failWith.logout) throw failWith.logout; },
    get: async (t) => { calls.push(["get", t]); if (failWith.get) throw failWith.get; return serverRow; },
    link: async (t, who) => { calls.push(["link", t, who]); return linkReply; },
  };
  const adopted = [];
  const sign = makeSignIn({
    meta: { get: async (k) => (store.has(k) ? store.get(k) : null), set: async (k, v) => { store.set(k, v); } },
    adapter,
    identity: async () => local,
    adopt: async (who) => { adopted.push(who); return adoptOk; },
    supabaseUrl: "https://x.supabase.co",
    redirectTo: "https://app.example/",
    navigate: (u) => { navigated = u; },
    now: () => clock,
    verifier: () => "VERIFIER",
    challenge: async (v) => "CH(" + v + ")",
  });
  return { sign, store, calls, adopted, failWith, advance: (ms) => { clock += ms; }, navigated: () => navigated };
}

const names = (r) => r.calls.map((c) => c[0]);
const httpError = (status, detail = "") => Object.assign(new Error("status " + status), { status, detail });

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

test("starting a sign-in keeps the secret on this phone and sends only its hash to Google", async () => {
  const r = rig();
  await r.sign.start();
  assert.deepEqual(r.store.get("authVerifier"), { v: "VERIFIER", at: 1_000_000 });
  const u = new URL(r.navigated());
  assert.equal(u.searchParams.get("code_challenge"), "CH(VERIFIER)");
  assert.ok(!u.searchParams.has("code_verifier"), "the secret itself must never be in the address");
});

test("starting with no sign-in address configured says so instead of navigating nowhere", async () => {
  const r = rig();
  const bare = makeSignIn({
    meta: { get: async () => null, set: async () => {} }, adapter: {}, identity: async () => ({}), adopt: async () => true,
    supabaseUrl: "", redirectTo: "https://a/", navigate: () => { throw new Error("must not navigate"); },
    verifier: () => "v", challenge: async () => "c",
  });
  await assert.rejects(() => bare.start(), /isn't set up/);
  assert.equal(r.navigated(), null);
});

test("a shell that cannot open the browser says so, and leaves no secret behind", async () => {
  const store = new Map();
  const sign = makeSignIn({
    meta: { get: async (k) => (store.has(k) ? store.get(k) : null), set: async (k, v) => { store.set(k, v); } },
    adapter: {}, identity: async () => ({}), adopt: async () => true,
    supabaseUrl: "https://x.supabase.co", redirectTo: "com.pause.breathe://auth",
    navigate: () => false, verifier: () => "V", challenge: async () => "C",
  });
  await assert.rejects(() => sign.start(), /open the browser/);
  assert.equal(store.get("authVerifier"), null, "a sign-in that never left must not wait for a code");
});

test("inside Pause the address names the app's own link, and the code that comes back finishes it", async () => {
  const store = new Map();
  let opened = null;
  const calls = [];
  const sign = makeSignIn({
    meta: { get: async (k) => (store.has(k) ? store.get(k) : null), set: async (k, v) => { store.set(k, v); } },
    adapter: {
      exchange: async (code, verifier) => { calls.push(["exchange", code, verifier]); return SESSION_REPLY; },
      get: async () => ({ code: ROOM, memberId: B, name: "Ivan" }),
    },
    identity: async () => ({ code: ROOM, memberId: A, name: "Ivan" }),
    adopt: async () => true,
    supabaseUrl: "https://x.supabase.co", redirectTo: "com.pause.breathe://auth",
    navigate: (u) => { opened = u; }, verifier: () => "V", challenge: async () => "C",
  });
  await sign.start();
  assert.equal(new URL(opened).searchParams.get("redirect_to"), "com.pause.breathe://auth");
  const outcome = await sign.finish("?code=BACK", "");
  assert.equal(outcome.kind, "switched", "the same room as somebody else becomes that person");
  assert.deepEqual(calls[0], ["exchange", "BACK", "V"]);
  assert.equal(await sign.finish("?code=BACK", ""), null, "and the code is not good a second time");
});

// ---------------------------------------------------------------------------
// Coming back
// ---------------------------------------------------------------------------

test("an ordinary page load does nothing and costs no network", async () => {
  const r = rig();
  assert.equal(await r.sign.finish("", ""), null);
  assert.deepEqual(r.calls, []);
});

test("a stray ?code= with no sign-in started here is never exchanged", async () => {
  const r = rig();
  assert.equal(await r.sign.finish("?code=somebody-elses", ""), null);
  assert.deepEqual(r.calls, []);
});

test("coming back exchanges the code with the secret, keeps the session, and is single use", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" } });
  await r.sign.start();
  const outcome = await r.sign.finish("?code=ONE", "");
  assert.deepEqual(r.calls[0], ["exchange", "ONE", "VERIFIER"]);
  assert.equal(r.store.get("authVerifier"), null, "the secret is spent");
  assert.equal(r.store.get("authSession").accessToken, "AT1");
  assert.equal(outcome.kind, "restored");
  // The same address replayed (a refresh, a back button) must not exchange the same code again.
  assert.equal(await r.sign.finish("?code=ONE", ""), null);
  assert.equal(names(r).filter((n) => n === "exchange").length, 1);
});

test("a new phone adopts the account's person, room and name", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" }, local: { code: null, memberId: "fresh", name: "" } });
  await r.sign.start();
  const outcome = await r.sign.finish("?code=ONE", "");
  assert.deepEqual(r.adopted, [{ code: ROOM, memberId: A, name: "Ivan" }]);
  assert.deepEqual(outcome, { kind: "restored", email: "ivan@example.com", name: "Ivan" });
  assert.ok(!names(r).includes("link"), "restoring must not also write a link");
});

test("cancelling at Google is a cancel, not an error", async () => {
  const r = rig();
  await r.sign.start();
  assert.deepEqual(await r.sign.finish("?error=access_denied&error_description=User+cancelled", ""), { kind: "cancelled" });
  assert.equal(r.store.get("authVerifier"), null, "even a failed try spends the secret");
  assert.ok(!names(r).includes("exchange"));
});

test("a real failure at Google is passed on in the server's own words", async () => {
  const r = rig();
  await r.sign.start();
  const outcome = await r.sign.finish("", "#error=server_error&error_description=Provider+is+not+enabled");
  assert.deepEqual(outcome, { kind: "error", message: "Provider is not enabled" });
});

test("a sign-in left open for too long has expired and the code is not used", async () => {
  const r = rig();
  await r.sign.start();
  r.advance(16 * 60_000);
  assert.deepEqual(await r.sign.finish("?code=LATE", ""), { kind: "expired" });
  assert.ok(!names(r).includes("exchange"));
});

test("the service refusing a code reads as expired; anything else is an error with its reason", async () => {
  const a = rig();
  await a.sign.start();
  a.failWith.exchange = httpError(400, "invalid grant");
  assert.deepEqual(await a.sign.finish("?code=X", ""), { kind: "expired" });

  const b = rig();
  await b.sign.start();
  b.failWith.exchange = httpError(500, "database is down");
  assert.deepEqual(await b.sign.finish("?code=X", ""), { kind: "error", message: "database is down" });
  assert.equal(b.store.get("authSession") || null, null, "no session from a failed exchange");
});

test("a reply that is not a whole session leaves the phone signed out", async () => {
  const broken = makeSignIn({
    meta: { get: async (k) => (k === "authVerifier" ? { v: "v", at: 1 } : null), set: async () => {} },
    adapter: { exchange: async () => ({ access_token: "only" }) }, identity: async () => ({}), adopt: async () => true,
    supabaseUrl: "https://x", redirectTo: "https://a/", navigate: () => {}, now: () => 2, verifier: () => "v", challenge: async () => "c",
  });
  assert.equal((await broken.finish("?code=X", "")).kind, "error");
});

// ---------------------------------------------------------------------------
// Reconciling: the one decision, as writing
// ---------------------------------------------------------------------------

const signedIn = async (r) => { await r.sign.start(); return r.sign.finish("?code=ONE", ""); };

test("an existing member who signs in is linked, with exactly who this phone already is", async () => {
  const r = rig({ serverRow: null, local: { code: ROOM, memberId: A, name: "Ivan" } });
  const outcome = await signedIn(r);
  assert.deepEqual(r.calls.find((c) => c[0] === "link"), ["link", "AT1", { code: ROOM, memberId: A, name: "Ivan" }]);
  assert.equal(outcome.kind, "linked");
  assert.deepEqual(r.adopted, [], "linking never changes who the phone is");
});

test("a member somebody else already holds is refused, not given to the second Google account", async () => {
  const r = rig({ serverRow: null, local: { code: ROOM, memberId: A, name: "Ivan" }, linkReply: "taken" });
  assert.equal((await signedIn(r)).kind, "taken");
});

test("the same room as somebody else: the phone becomes the account's person", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" }, local: { code: ROOM, memberId: B, name: "Ivan" } });
  const outcome = await signedIn(r);
  assert.equal(outcome.kind, "switched");
  assert.deepEqual(r.adopted, [{ code: ROOM, memberId: A, name: "Ivan" }]);
});

test("a switch the phone refuses is reported as nothing changed", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" }, local: { code: ROOM, memberId: B, name: "Ivan" }, adoptOk: false });
  assert.equal((await signedIn(r)).kind, "other-room");
});

test("a phone in another room is left exactly as it was", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" }, local: { code: OTHER, memberId: B, name: "Ivan" } });
  const outcome = await signedIn(r);
  assert.equal(outcome.kind, "other-room");
  assert.deepEqual(r.adopted, []);
  assert.ok(!names(r).includes("link"));
});

test("already linked is a no-op with no write", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" }, local: { code: ROOM, memberId: A, name: "Ivan" } });
  assert.equal((await signedIn(r)).kind, "already");
  assert.ok(!names(r).includes("link"));
  assert.deepEqual(r.adopted, []);
});

test("signed in with nobody to link waits for a group", async () => {
  const r = rig({ serverRow: null, local: { code: null, memberId: "fresh", name: "" } });
  assert.equal((await signedIn(r)).kind, "signed-in");
});

test("a server that cannot be reached ends as an error, with the session kept for next time", async () => {
  const r = rig();
  await r.sign.start();
  r.failWith.get = httpError(503, "down");
  assert.deepEqual(await r.sign.finish("?code=ONE", ""), { kind: "error", message: "down" });
  assert.equal(r.store.get("authSession").accessToken, "AT1");
});

// ---------------------------------------------------------------------------
// The startup check
// ---------------------------------------------------------------------------

async function withSession(opts) {
  const r = rig(opts);
  r.store.set("authSession", { accessToken: "AT1", refreshToken: "RT1", expiresAt: 9_999_999_999, userId: "u", email: "ivan@example.com", name: "" });
  return r;
}

test("the startup check links a signed-in phone that is not linked", async () => {
  const r = await withSession({ serverRow: null, local: { code: ROOM, memberId: A, name: "Ivan" } });
  assert.equal((await r.sign.ensureLinked()).kind, "linked");
});

test("the startup check never moves a phone, whatever the server says", async () => {
  // A page load must not change who somebody is. Only a person pressing the button may.
  const restore = await withSession({ serverRow: { code: ROOM, memberId: A, name: "I" }, local: { code: null, memberId: "x", name: "" } });
  assert.equal((await restore.sign.ensureLinked()).kind, "skipped");
  assert.deepEqual(restore.adopted, []);

  const swap = await withSession({ serverRow: { code: ROOM, memberId: A, name: "I" }, local: { code: ROOM, memberId: B, name: "I" } });
  assert.equal((await swap.sign.ensureLinked()).kind, "skipped");
  assert.deepEqual(swap.adopted, []);

  const elsewhere = await withSession({ serverRow: { code: ROOM, memberId: A, name: "I" }, local: { code: OTHER, memberId: B, name: "I" } });
  assert.equal((await elsewhere.sign.ensureLinked()).kind, "skipped");
});

test("the startup check on an already-linked phone writes nothing", async () => {
  const r = await withSession({ serverRow: { code: ROOM, memberId: A, name: "I" }, local: { code: ROOM, memberId: A, name: "I" } });
  assert.equal((await r.sign.ensureLinked()).kind, "already");
  assert.ok(!names(r).includes("link"));
});

test("the startup check on a phone that is not signed in does nothing at all", async () => {
  const r = rig({ local: { code: ROOM, memberId: A, name: "I" } });
  assert.deepEqual(await r.sign.ensureLinked(), { kind: "signed-out" });
  assert.deepEqual(r.calls, []);
});

// ---------------------------------------------------------------------------
// The session's life
// ---------------------------------------------------------------------------

test("an expired access token is refreshed before it is used, and the new one kept", async () => {
  const r = rig({ serverRow: null, local: { code: ROOM, memberId: A, name: "I" } });
  r.store.set("authSession", { accessToken: "OLD", refreshToken: "RT0", expiresAt: 1_000_000 + 10_000, userId: "u", email: "e@x.com", name: "" });
  await r.sign.ensureLinked();
  assert.deepEqual(r.calls[0], ["refresh", "RT0"]);
  assert.equal(r.calls.find((c) => c[0] === "get")[1], "AT2", "the fresh token is the one that is used");
  assert.equal(r.store.get("authSession").refreshToken, "RT2", "refresh tokens rotate; the new one must be kept");
});

test("a refresh the service rejects signs the phone out, and says nothing", async () => {
  const r = rig({ local: { code: ROOM, memberId: A, name: "I" } });
  r.store.set("authSession", { accessToken: "OLD", refreshToken: "DEAD", expiresAt: 1, userId: "u", email: "e@x.com", name: "" });
  r.failWith.refresh = httpError(400, "refresh token not found");
  assert.deepEqual(await r.sign.ensureLinked(), { kind: "signed-out" });
  assert.equal(r.store.get("authSession"), null);
});

test("a refresh that fails for want of a network keeps the session", async () => {
  const r = rig({ local: { code: ROOM, memberId: A, name: "I" } });
  r.store.set("authSession", { accessToken: "OLD", refreshToken: "RT0", expiresAt: 1, userId: "u", email: "e@x.com", name: "" });
  r.failWith.refresh = httpError(503, "down");
  assert.equal((await r.sign.ensureLinked()).kind, "error");
  assert.equal(r.store.get("authSession").refreshToken, "RT0", "a bad connection must not sign anybody out");
});

test("status reads storage and never the network", async () => {
  const r = rig();
  assert.deepEqual(await r.sign.status(), { signedIn: false, email: "", name: "" });
  r.store.set("authSession", { accessToken: "x", refreshToken: "y", expiresAt: 1, userId: "u", email: "ivan@example.com", name: "Ivan" });
  assert.deepEqual(await r.sign.status(), { signedIn: true, email: "ivan@example.com", name: "Ivan" });
  assert.deepEqual(r.calls, []);
});

test("signing out forgets the session here and ends it on the service, but a failure to reach it does not block", async () => {
  const r = rig();
  r.store.set("authSession", { accessToken: "AT9", refreshToken: "y", expiresAt: 1, userId: "u", email: "e@x.com", name: "" });
  r.store.set("authVerifier", { v: "left over", at: 1 });
  r.failWith.logout = new TypeError("network");
  assert.equal(await r.sign.signOut(), true);
  assert.equal(r.store.get("authSession"), null);
  assert.equal(r.store.get("authVerifier"), null);
  assert.deepEqual(r.calls, [["logout", "AT9"]]);
});

test("Pause's own Google sign-in comes through an ID token and ends the same way", async () => {
  const r = rig({ serverRow: { code: ROOM, memberId: A, name: "Ivan" } });
  const outcome = await r.sign.withIdToken("IDTOK", "NONCE");
  assert.deepEqual(r.calls[0], ["idToken", "IDTOK", "NONCE"]);
  assert.equal(outcome.kind, "restored");
});

// ---------------------------------------------------------------------------
// The adapter: what actually goes over the wire
// ---------------------------------------------------------------------------

function wire(reply = { ok: true, status: 200, body: "{}" }) {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const r = typeof reply === "function" ? reply(url) : reply;
    return { ok: r.ok, status: r.status, text: async () => r.body ?? "", json: async () => JSON.parse(r.body || "{}") };
  };
  return { seen, adapter: makeAccountAdapter({ url: "https://x.supabase.co/", key: "PUBLISHABLE", fetch }) };
}

test("the code exchange goes to the pkce endpoint with the secret, under the publishable key", async () => {
  const w = wire({ ok: true, status: 200, body: JSON.stringify(SESSION_REPLY) });
  await w.adapter.exchange("CODE", "VER");
  const c = w.seen[0];
  assert.equal(c.url, "https://x.supabase.co/auth/v1/token?grant_type=pkce");
  assert.deepEqual(c.body, { auth_code: "CODE", code_verifier: "VER" });
  assert.equal(c.headers.apikey, "PUBLISHABLE");
  assert.equal(c.headers.Authorization, "Bearer PUBLISHABLE");
});

test("calls about me carry my own token, so the server knows who is asking", async () => {
  const w = wire({ ok: true, status: 200, body: "[]" });
  await w.adapter.get("MYTOKEN");
  assert.equal(w.seen[0].url, "https://x.supabase.co/rest/v1/rpc/habit_account_get");
  assert.equal(w.seen[0].headers.Authorization, "Bearer MYTOKEN");
  assert.equal(w.seen[0].headers.apikey, "PUBLISHABLE");
});

test("no account row reads as null; a row comes back in the app's own names", async () => {
  assert.equal(await wire({ ok: true, status: 200, body: "[]" }).adapter.get("t"), null);
  const row = [{ trip_code: ROOM, member_id: A, name: "Ivan" }];
  assert.deepEqual(await wire({ ok: true, status: 200, body: JSON.stringify(row) }).adapter.get("t"), { code: ROOM, memberId: A, name: "Ivan" });
  // A row missing half its answer is nobody, not somebody half-known.
  assert.equal(await wire({ ok: true, status: 200, body: JSON.stringify([{ trip_code: ROOM }]) }).adapter.get("t"), null);
});

test("linking sends the room, the member and the name under the function's own parameter names", async () => {
  const w = wire({ ok: true, status: 200, body: '"linked"' });
  assert.equal(await w.adapter.link("T", { code: ROOM, memberId: A, name: "Ivan" }), "linked");
  assert.deepEqual(w.seen[0].body, { p_trip_code: ROOM, p_member_id: A, p_name: "Ivan" });
});

test("signing out ends this phone's session only, not every phone's", async () => {
  const w = wire({ ok: true, status: 204, body: "" });
  await w.adapter.logout("T");
  assert.equal(w.seen[0].url, "https://x.supabase.co/auth/v1/logout?scope=local");
});

test("a refused call carries its status and the server's reason", async () => {
  const w = wire({ ok: false, status: 400, body: JSON.stringify({ error_description: "Unsupported provider: provider is not enabled" }) });
  await assert.rejects(() => w.adapter.exchange("c", "v"), (err) => err.status === 400 && /provider is not enabled/.test(err.detail) && /400/.test(err.message));
  const none = wire({ ok: false, status: 502, body: "<html>bad gateway</html>" });
  await assert.rejects(() => none.adapter.get("t"), (err) => err.status === 502);
});

// ---------------------------------------------------------------------------

await Promise.all(pending);
if (failures.length) {
  for (const f of failures) console.error("✗ " + f.name + "\n  " + f.err.message);
  console.error("✗ signin: " + failures.length + " failed, " + passed + " passed");
  process.exit(1);
}
console.log("✓ signin: " + passed + " tests passed");
