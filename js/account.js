// account.js — signing in with Google, as decisions. Pure, so it is tested without a browser.
//
// ---- Why this exists ----
//
// There were no accounts. A person was whatever member id their phone minted, and the room code was
// the only key. So joining in the browser and then again in Pause made two people; being kicked and
// rejoining made a third; a reinstall made a fourth. Ivan reached three before anyone noticed.
//
// A Google account gives a person something that survives all of that. Signing in on a new phone
// asks the server "which member am I, in which room?" and the phone takes the answer, instead of
// minting another stranger.
//
// ---- What this file is, and is not ----
//
// It is the parts of that which are decisions: the address to send somebody to, how to read what
// comes back, and — the part that matters — what to DO with a sign-in given what this phone already
// holds. The network is account-adapter.js and the writing is signin.js; this file is the thing
// both of them were previously going to get wrong in the same way, so it is the one that is tested.
//
// It is deliberately NOT authorization for the room. Knowing the room code is still the key to the
// room (see supabase/schema.sql); a Google account only remembers who you are inside it.

/**
 * Whether this page offers Google sign-in at all. Off until the Supabase side is set up (config.js),
 * and off inside Pause until the shell can do Google's own sign-in: Google refuses to run its sign-in
 * inside an embedded WebView, so a button there would only ever show an error page.
 */
export function signInAvailable({ enabled, embedded, nativeGoogle }) {
  return !!enabled && (!embedded || !!nativeGoogle);
}

// ---- asking ------------------------------------------------------------------
//
// Signing in is what stops a person turning into two or three, and it only works for somebody who
// has done it. So Today asks — once in a quiet line, not a pop-up, because the app already opens on
// level-ups and notices and a question on top of those is how people learn to swipe everything away.
// It asks until it is answered or has been put off three times, and then it leaves it to Settings.

/** How many times the line asks: every "Not now" counts, and the third is the last. */
export const INVITE_ASKS = 3;
/** How long a "Not now" holds before the line comes back. */
export const INVITE_QUIET_MS = 3 * 86_400_000;

/**
 * What storage held about the asking, made safe: { count, last }. [count] is how many times the line
 * has been put off (0 to INVITE_ASKS) and [last] when, in ms. Anything else in storage — nothing, a
 * string, a negative number — reads as never asked.
 */
export function askedFrom(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const count = Number.isInteger(o.count) && o.count > 0 ? Math.min(o.count, INVITE_ASKS) : 0;
  const last = Number.isFinite(o.last) && o.last > 0 ? o.last : 0;
  return { count, last };
}

/**
 * Whether Today should invite this person to sign in with Google.
 *
 * Only where it can be answered ([available], which is false inside a Pause too old to open the
 * browser) and not for somebody who already has. Never asked: yes. Put off: not again for
 * INVITE_QUIET_MS. Put off INVITE_ASKS times: never again. A moment in the future is a clock that
 * was wrong and has since been put right, and it must not keep the line away for a year.
 */
export function inviteToSignIn({ available, signedIn, asked, now }) {
  if (!available || signedIn) return false;
  const a = askedFrom(asked);
  if (a.count >= INVITE_ASKS) return false;
  if (a.count === 0) return true;
  return a.last > now || now - a.last >= INVITE_QUIET_MS;
}

/** The asking after "Not now". */
export function askedAfterLater(asked, now) {
  return { count: Math.min(INVITE_ASKS, askedFrom(asked).count + 1), last: now };
}

/** Signing out is an answer: whoever did it on purpose is not asked again. */
export function askedAfterSignOut(now) {
  return { count: INVITE_ASKS, last: now };
}

/**
 * Where Pause's browser sends somebody back to: a link of the app's own, which its manifest hands
 * straight to the shell. The shell only ever opens a sign-in address that names exactly this (see
 * SignIn.kt there), so the two have to be spelled the same, here and there, and Supabase's redirect
 * allow-list has to hold it too.
 */
export const NATIVE_REDIRECT = "com.pause.breathe://auth";

/**
 * Where to send somebody to sign in. Supabase hosts the Google handshake and sends them back to
 * [redirectTo] with a one-time `code` in the address — never the tokens themselves, which would
 * otherwise sit in the browser history. [challenge] is the PKCE hash of a secret that stays on this
 * device, so a code lifted from the address is useless to anyone else.
 *
 * `prompt=select_account` because a phone usually holds several Google accounts, and silently
 * picking the first one is how somebody ends up linked to a work address they never meant to use.
 */
export function authorizeUrl({ supabaseUrl, redirectTo, challenge }) {
  const base = String(supabaseUrl || "").replace(/\/+$/, "");
  if (!base || !redirectTo || !challenge) return "";
  const q = new URLSearchParams({
    provider: "google",
    redirect_to: redirectTo,
    code_challenge: challenge,
    code_challenge_method: "s256",
    prompt: "select_account",
  });
  return base + "/auth/v1/authorize?" + q.toString();
}

/**
 * What a page address says about a sign-in that has just finished.
 *
 *   { kind: "code", code }       Google said yes; exchange this for a session.
 *   { kind: "error", message }   Google or Supabase said no (cancelled, provider off, wrong address).
 *   null                         this is not a sign-in coming back — an ordinary page load.
 *
 * Reads both the query and the fragment, because Supabase uses whichever the flow it ran uses and an
 * error is reported in either. A stray `code` on its own is NOT taken for ours unless the caller
 * says it was expecting one (`expecting`): another service's `?code=` must not start a sign-in.
 */
export function parseCallback(search, hash, expecting = false) {
  const q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  const h = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const get = (k) => q.get(k) || h.get(k) || "";

  const error = get("error") || get("error_code");
  if (error && expecting) {
    const why = get("error_description") || error;
    return { kind: "error", message: String(why).replace(/\+/g, " ") };
  }
  const code = get("code");
  if (code && expecting) return { kind: "code", code };
  return null;
}

/** The address with a finished sign-in's leftovers taken out, so a refresh does not replay it. */
export function cleanedAddress(pathname, search, hash) {
  const q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  for (const k of ["code", "error", "error_code", "error_description"]) q.delete(k);
  const s = q.toString();
  const h = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  for (const k of ["error", "error_code", "error_description"]) h.delete(k);
  const f = h.toString();
  return (pathname || "/") + (s ? "?" + s : "") + (f ? "#" + f : "");
}

// ---- PKCE ---------------------------------------------------------------------

const b64url = (bytes) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A fresh secret, 43 characters, from the platform's random source. Taken as bytes for tests. */
export function newVerifier(bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))) {
  return b64url(bytes);
}

/** The S256 hash of a verifier, the way the OAuth spec writes it. */
export async function challengeFor(verifier, subtle = globalThis.crypto.subtle) {
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

// ---- the session ---------------------------------------------------------------

/**
 * What a sign-in gives back, kept to the few things this app uses, or null for anything that is not
 * one. `expires_at` arrives in seconds; it is stored in milliseconds so every comparison here is
 * against Date.now() and nothing has to remember which unit it holds.
 */
export function sessionFrom(json, now = Date.now()) {
  if (!json || typeof json !== "object") return null;
  const accessToken = typeof json.access_token === "string" ? json.access_token : "";
  const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token : "";
  const user = json.user && typeof json.user === "object" ? json.user : {};
  const userId = typeof user.id === "string" ? user.id : "";
  if (!accessToken || !refreshToken || !userId) return null;

  const seconds = Number(json.expires_at);
  const lasts = Number(json.expires_in);
  const expiresAt = Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : now + (Number.isFinite(lasts) && lasts > 0 ? lasts * 1000 : 3600_000);

  const meta = user.user_metadata && typeof user.user_metadata === "object" ? user.user_metadata : {};
  return {
    accessToken, refreshToken, expiresAt, userId,
    email: typeof user.email === "string" ? user.email : "",
    name: String(meta.full_name || meta.name || ""),
  };
}

/** True when the access token is gone or about to be, so ask for a new one before using it. */
export function needsRefresh(session, now = Date.now(), skewMs = 60_000) {
  return !session || !session.accessToken || session.expiresAt - skewMs <= now;
}

// ---- what to do ---------------------------------------------------------------

/**
 * The decision, and the reason this file exists. Given what the server says about this Google
 * account and what THIS phone already holds, what should signing in do?
 *
 *   restore      the account is already somebody in a room and this phone has no room: become them.
 *   switch       same room, but this phone has been posting as somebody else: become the account's
 *                person. The same call identityAction makes for the shell, and for the same reason.
 *   linked       already exactly this person on this phone. Nothing to do.
 *   other-room   the account is in one room and this phone is in another. Refused, never repointed:
 *                moving somebody to a different group without asking is worse than saying no.
 *   link         the account is nobody yet and this phone is somebody: remember it for next time.
 *   empty        the account is nobody and this phone is nobody. Signed in, waiting to start or join
 *                a group, which will then be linked.
 *
 * [server] is { code, memberId, name } or null. [local] is { code, memberId } with code null for a
 * phone that has never joined anything.
 */
export function accountAction(server, local) {
  const held = (local && local.code) || null;
  if (server && server.code && server.memberId) {
    if (!held) return "restore";
    if (held !== server.code) return "other-room";
    return local.memberId === server.memberId ? "linked" : "switch";
  }
  return held ? "link" : "empty";
}

/**
 * What the server's answer to "link me" means. Anything but a plain yes is "taken", including a
 * reply nobody expected: not being sure you are somebody is the same as not being them.
 */
export function linkResult(reply) {
  return reply === "linked" ? "linked" : "taken";
}

// ---- the words ------------------------------------------------------------------

/**
 * What to tell the person, for each way a sign-in can end. Plain, and says what happens next —
 * several of these end with somebody holding their phone in front of a friend, wondering.
 */
export function outcomeNote(outcome) {
  const o = outcome || {};
  const who = o.email ? " as " + o.email : "";
  switch (o.kind) {
    case "restored": return "Signed in" + who + ". Welcome back" + (o.name ? ", " + o.name : "") + ".";
    case "switched": return "Signed in" + who + ". This phone now uses your saved progress" + (o.name ? " as " + o.name : "") + ".";
    case "linked": return "Signed in" + who + ". Your progress is now saved to your Google account.";
    case "already": return "Signed in" + who + ". Your account was already linked.";
    case "signed-in": return "Signed in" + who + ". Start or join a group and it's linked automatically.";
    case "taken": return "That Google account can't be linked: someone else already uses it for this person in the group.";
    case "other-room": return "That Google account belongs to a different group than this phone is in, so nothing changed.";
    case "cancelled": return "Sign-in cancelled.";
    case "expired": return "That sign-in timed out. Try once more.";
    case "error": return o.message ? "Couldn't sign in: " + o.message : "Couldn't sign in. Try again.";
    default: return "";
  }
}

/** True for the outcomes that left this phone pointing at a group it did not point at before. */
export function changedIdentity(outcome) {
  return !!outcome && (outcome.kind === "restored" || outcome.kind === "switched");
}
