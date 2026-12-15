// signin.js — signing in with Google, end to end, with every outside thing passed in.
//
// account.js decides; account-adapter.js talks to the server; this joins them and does the writing:
// start a sign-in, finish one when the browser comes back, and reconcile the Google account with
// whoever this phone already is. Everything it touches — storage, the network, the clock, the
// address bar, the phone's identity — arrives as a parameter, so the whole of it runs in a test.
//
// The two tokens a sign-in produces are kept on this phone, in the same place as the group code and
// for the same reason (the page needs them again later, to link or to refresh). They are only ever
// sent to the sign-in service and to the three account functions, and signing out deletes them.
//
// ---- The rule that decides everything ----
//
// Signing in must never silently change WHO a phone is, except where there is nobody to change. A
// phone with no group becomes the account's person (restore). A phone already in the account's room
// as somebody else is told so and becomes them (switch) — the person pressed "sign in", so that is
// what they asked for. A phone in a DIFFERENT room is left exactly as it was. And the background
// check that runs at startup (`quiet`) is only ever allowed to LINK: it must not move anyone.

import {
  authorizeUrl, parseCallback, newVerifier, challengeFor, sessionFrom, needsRefresh,
  accountAction, linkResult,
} from "./account.js";

const VERIFIER_KEY = "authVerifier";
const SESSION_KEY = "authSession";
/** How long a started sign-in is good for. Google's own pages take a minute at most. */
const VERIFIER_LIFE_MS = 15 * 60_000;

export function makeSignIn({
  meta, adapter, identity, adopt, supabaseUrl, redirectTo, navigate,
  now = Date.now, verifier = newVerifier, challenge = challengeFor,
}) {
  async function saveSession(json) {
    const session = sessionFrom(json, now());
    if (!session) return null;
    await meta.set(SESSION_KEY, session);
    return session;
  }

  /** A usable access token, refreshing it first if it is nearly out. Null when signed out. */
  async function freshToken() {
    const s = await meta.get(SESSION_KEY);
    if (!s) return null;
    if (!needsRefresh(s, now())) return s.accessToken;
    try {
      const next = await saveSession(await adapter.refresh(s.refreshToken));
      if (!next) throw Object.assign(new Error("unreadable refresh"), { status: 400 });
      return next.accessToken;
    } catch (err) {
      // The service said the refresh token is no good (used, revoked, expired): signed out for real.
      // Anything else — no network, a 500 — is not the person's fault, so keep the session and say nothing.
      if (err && [400, 401, 403].includes(err.status)) { await meta.set(SESSION_KEY, null); return null; }
      throw err;
    }
  }

  async function reconcile({ quiet = false } = {}) {
    let token;
    try { token = await freshToken(); } catch (err) { return { kind: "error", message: err.message }; }
    if (!token) return { kind: "signed-out" };

    const session = await meta.get(SESSION_KEY);
    const email = (session && session.email) || "";
    let server;
    try { server = await adapter.get(token); } catch (err) { return { kind: "error", message: err.detail || err.message }; }

    const local = await identity();
    const action = accountAction(server, local);

    // The startup check may only remember somebody. Moving a phone to a different person belongs to
    // a person pressing a button, never to a page load.
    if (quiet && action !== "link") return { kind: action === "linked" ? "already" : "skipped", email };

    switch (action) {
      case "restore":
      case "switch": {
        const done = await adopt({ code: server.code, memberId: server.memberId, name: server.name });
        if (!done) return { kind: "other-room", email };
        return { kind: action === "restore" ? "restored" : "switched", email, name: server.name };
      }
      case "linked": return { kind: "already", email };
      case "other-room": return { kind: "other-room", email };
      case "link": {
        let reply;
        try {
          reply = await adapter.link(token, { code: local.code, memberId: local.memberId, name: local.name });
        } catch (err) { return { kind: "error", message: err.detail || err.message }; }
        return { kind: linkResult(reply) === "linked" ? "linked" : "taken", email };
      }
      default: return { kind: "signed-in", email };
    }
  }

  return {
    /** Send the browser off to Google. Never resolves in a way that matters: the page is leaving. */
    async start() {
      const v = verifier();
      await meta.set(VERIFIER_KEY, { v, at: now() });
      const url = authorizeUrl({ supabaseUrl, redirectTo, challenge: await challenge(v) });
      if (!url) throw new Error("Sign-in isn't set up on this page.");
      // A shell that cannot open the browser says so with false, and a sign-in that goes nowhere
      // must not look like one that is working.
      if (navigate(url) === false) {
        await meta.set(VERIFIER_KEY, null);
        throw new Error("Couldn't open the browser to sign in.");
      }
    },

    /**
     * The page has loaded: is this a sign-in coming back? Null for an ordinary load. Otherwise the
     * outcome, which is the same shape reconcile returns. A `?code=` is only ours if a sign-in was
     * actually started here — some other service's code in the address must not be exchanged.
     */
    async finish(search, hash) {
      const pending = await meta.get(VERIFIER_KEY);
      const parsed = parseCallback(search, hash, !!pending);
      if (!parsed) return null;
      // Single use, even when it goes wrong: a failed attempt must not leave a secret lying about.
      await meta.set(VERIFIER_KEY, null);

      if (parsed.kind === "error") {
        return /access_denied|cancel/i.test(parsed.message) ? { kind: "cancelled" } : { kind: "error", message: parsed.message };
      }
      if (!pending || !pending.v || now() - pending.at > VERIFIER_LIFE_MS) return { kind: "expired" };

      let json;
      try { json = await adapter.exchange(parsed.code, pending.v); } catch (err) {
        return err && err.status === 400 ? { kind: "expired" } : { kind: "error", message: (err && (err.detail || err.message)) || "unknown" };
      }
      if (!(await saveSession(json))) return { kind: "error", message: "the sign-in service sent something unexpected" };
      return reconcile();
    },

    /** Pause's native Google sign-in hands over an ID token instead of a redirect. Same end. */
    async withIdToken(idToken, nonce) {
      let json;
      try { json = await adapter.idToken(idToken, nonce); } catch (err) {
        return { kind: "error", message: (err && (err.detail || err.message)) || "unknown" };
      }
      if (!(await saveSession(json))) return { kind: "error", message: "the sign-in service sent something unexpected" };
      return reconcile();
    },

    reconcile,

    /** At startup and after joining: link a signed-in phone that is not linked yet. Moves nobody. */
    ensureLinked: () => reconcile({ quiet: true }),

    /** { signedIn, email, name } — what Settings shows. Reads storage only; never the network. */
    async status() {
      const s = await meta.get(SESSION_KEY);
      return s ? { signedIn: true, email: s.email || "", name: s.name || "" } : { signedIn: false, email: "", name: "" };
    },

    /** Forget this phone's session. The server's record of who you are is left alone. */
    async signOut() {
      const s = await meta.get(SESSION_KEY);
      await meta.set(SESSION_KEY, null);
      await meta.set(VERIFIER_KEY, null);
      if (s) { try { await adapter.logout(s.accessToken); } catch { /* the local half is what matters */ } }
      return true;
    },
  };
}

/**
 * The real thing, on this page. Imports lazily so a page that never signs in never loads any of it.
 *
 * [native] is how it goes inside Pause: `{ open, redirectTo }`. Google will not run in the embedded
 * view, so the address goes to the shell to open in the phone's browser, and the browser comes back
 * to the app by a link of its own (redirectTo) rather than to this page's address.
 */
export async function browserSignIn({ native = null } = {}) {
  const [{ db }, store, config, { makeAccountAdapter }] = await Promise.all([
    import("./db.js"), import("./store.js"), import("./config.js"), import("./account-adapter.js"),
  ]);
  return makeSignIn({
    meta: { get: (k) => db.getMeta(k, null), set: (k, v) => db.setMeta(k, v) },
    adapter: makeAccountAdapter({ url: config.SUPABASE_URL, key: config.SUPABASE_ANON_KEY }),
    identity: store.identity,
    adopt: store.adoptIdentity,
    supabaseUrl: config.SUPABASE_URL,
    // The page's own address, with nothing after it: it is what has to be on Supabase's allow-list.
    redirectTo: native ? native.redirectTo : location.origin + "/",
    navigate: native ? (url) => native.open(url) : (url) => location.assign(url),
  });
}
