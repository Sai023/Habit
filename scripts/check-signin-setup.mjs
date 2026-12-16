// check-signin-setup.mjs — is the Supabase dashboard set up for "Sign in with Google"?
//
//   node scripts/check-signin-setup.mjs            # exit 1 if any step is missing
//   node scripts/check-signin-setup.mjs <site>     # if the site is not https://habit-six-inky.vercel.app
//
// The dashboard half of Google sign-in is a handful of manual steps (see "Dashboard steps" at the foot
// of supabase/accounts.sql), and a missed one does not fail loudly. A redirect address that was never
// saved sends the browser to the website instead of back into Pause, which looks exactly like the app
// breaking. This asks the project, with the public key the page already ships, which steps are done.
//
// READ-ONLY. It signs nobody in and writes nothing:
//   * the project's public auth settings (is the Google provider on?);
//   * the three account functions, called without signing in, which must REFUSE (that they exist and
//     refuse is the pass; answering would be the failure);
//   * a verification link with a token that cannot be real. Supabase answers one of those by sending
//     the browser to the redirect address it was given, if that address is on the allow-list, and to
//     the Site URL if it is not. Which of the two it chose is the whole test. (The state in a real
//     Google sign-in is opaque, so the allow-list cannot be read out of that.)

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../js/config.js";
import { NATIVE_REDIRECT } from "../js/account.js";

const SITE = (process.argv[2] || "https://habit-six-inky.vercel.app").replace(/\/+$/, "");
const headers = { apikey: SUPABASE_ANON_KEY };

const problems = [];
const ok = (what) => console.log("  [ok]      " + what);
const missing = (what, fix) => {
  problems.push(what);
  console.log("  [MISSING] " + what);
  console.log("            " + fix);
};

/**
 * Where Supabase sends the browser after a link it cannot verify, when asked to go to [target].
 * The "token" is not one, so nothing is verified, signed in, or changed.
 */
async function whereTo(target) {
  const url = `${SUPABASE_URL}/auth/v1/verify?token=not-a-real-token&type=magiclink&redirect_to=${encodeURIComponent(target)}`;
  const res = await fetch(url, { headers, redirect: "manual" });
  return res.headers.get("location") || "";
}

/** The part of a Location before the error that Supabase appends after a # or ?. */
const base = (location) => location.split(/[#?]/)[0];

async function checkProvider() {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers });
  const settings = res.ok ? await res.json() : null;
  if (settings && settings.external && settings.external.google === true) ok("the Google provider is switched on");
  else missing(
    "the Google provider is off",
    "Supabase > Authentication > Sign In / Providers > Google: switch on, paste the Client ID and secret, Save.",
  );
}

async function checkSql() {
  const calls = [
    ["habit_account_get", {}],
    ["habit_account_link", { p_trip_code: "x", p_member_id: "x", p_name: "x" }],
    ["habit_account_unlink", {}],
  ];
  const absent = [];
  const open = [];
  for (const [name, args] of calls) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(args),
    });
    if (res.status === 404) absent.push(name);
    else if (res.status !== 401 && res.status !== 403) open.push(`${name} (${res.status})`);
  }
  if (absent.length) missing(
    "the account functions are not there: " + absent.join(", "),
    "Supabase > SQL Editor > paste supabase/accounts.sql > Run.",
  );
  else if (open.length) missing(
    "an anonymous caller was not refused by: " + open.join(", "),
    "Re-run supabase/accounts.sql: its grant and revoke lines are what keep these to signed-in people.",
  );
  else ok("the three account functions exist and refuse anyone who has not signed in");
}

async function checkAddresses() {
  // A target that cannot be on any list: whatever comes back is the Site URL.
  const site = base(await whereTo("https://not-on-the-list.invalid/"));
  if (site.replace(/\/+$/, "") === SITE) ok("the Site URL is " + SITE);
  else missing(
    `the Site URL is ${site || "not answering"}, not ${SITE}`,
    `Supabase > Authentication > URL Configuration > Site URL: ${SITE}`,
  );

  const web = `${SITE}/`;
  if (base(await whereTo(web)) === web) ok(`${web} is allowed as a sign-in return (the website's own)`);
  else missing(
    `${web} is not allowed as a sign-in return`,
    `Supabase > Authentication > URL Configuration > Redirect URLs > Add URL: ${web}`,
  );

  // The one a Pause sign-in comes back by. Without it Supabase quietly sends the browser to the
  // website with ?code= on the end, and the app is never told.
  if (base(await whereTo(NATIVE_REDIRECT)) === NATIVE_REDIRECT) ok(`${NATIVE_REDIRECT} is allowed as a sign-in return (Pause's own)`);
  else missing(
    `${NATIVE_REDIRECT} is not allowed as a sign-in return, so Pause cannot be returned to`,
    `Supabase > Authentication > URL Configuration > Redirect URLs > Add URL: ${NATIVE_REDIRECT}  (then Save).\n` +
    "            Add it on its own. The box is one line, so two addresses pasted together become one wrong\n" +
    `            address: a row that starts with ${SITE}/ and ends with ${NATIVE_REDIRECT} is that, so\n` +
    "            delete it and add this one alone.",
  );
}

console.log(`Google sign-in setup on ${new URL(SUPABASE_URL).host}`);
try {
  await checkProvider();
  await checkSql();
  await checkAddresses();
} catch (err) {
  console.log("\nCould not reach the project: " + (err && err.message ? err.message : err));
  process.exit(2);
}

if (problems.length) {
  console.log(`\n${problems.length} step${problems.length === 1 ? "" : "s"} still to do.`);
  process.exit(1);
}
console.log("\nEverything the dashboard needs is in place.");
