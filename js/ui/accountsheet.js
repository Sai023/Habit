// accountsheet.js — the Google account, as Settings shows it: signed out, or who you are signed in as.
//
// Small on purpose. What signing in DOES is signin.js and what it decides is account.js; this only
// says, in two plain screens, what it is for and offers the one button that fits the state.
//
// The same words are said where a person first meets it (onboarding), so that "Google account" never
// has to be explained twice and never sounds like something the group can see: it is how this phone
// finds out who you are, and the group never sees the address.

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";

/** The line that sells it, once, in the words a person would use. */
export const WHY = "Sign in with Google and your progress is saved to your account. If you change phone or reinstall the app, "
  + "sign in again and everything is as you left it. No codes to copy, and you won't appear twice on the board.";

/**
 * [status] is signin.status(): { signedIn, email }. [onSignIn] starts the redirect, [onSignOut]
 * forgets this phone's session. Both are the app's, so a failure surfaces where every other one does.
 */
export function openAccountSheet(host, { status, onSignIn, onSignOut, onClosed, v2 = true, browser = false } = {}) {
  const sheet = openSheet(host, { onClose: () => { if (onClosed) onClosed(); }, variant: v2 ? "v2" : null });
  const signedIn = !!(status && status.signedIn);

  const parts = [
    layerHeader({
      title: "Google account",
      sub: signedIn ? "Signed in" + (status.email ? " as " + status.email : "") : "Saves your progress if you change phone",
      onClose: () => sheet.close(), grabber: false,
    }),
    el("p.sheet-now", signedIn
      ? "This phone is connected to your Google account. Sign in on any other phone and you will pick up where you left off."
      : WHY),
    // A plain line, not the amber box: that style is for warnings, and this is only a reassurance.
    el("p.sheet-now", signedIn
      ? "Signing out only forgets the sign-in on this phone. You stay in the group, and your history stays where it is."
      : "Only your email address is used, to tell the app it is you. The group never sees it."
        // Inside Pause, Google cannot open in the app itself, so the way out and back is said up front.
        + (browser ? " Google opens in your browser for a moment, then brings you back here." : "")),
    el("div.sheet-actions",
      signedIn
        ? el("button.ghost", { onclick: async () => { sheet.close(); await onSignOut(); } }, "Sign out on this phone")
        : el("button.tap", { onclick: () => { sheet.close(); onSignIn(); } }, "Continue with Google")),
  ];
  if (v2) sheet.paint(el("div.v2g.inv-v2", parts));
  else sheet.paint(parts);
  return sheet;
}
