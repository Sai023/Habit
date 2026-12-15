# Sign in with Google

*Why it exists, what is built, what is switched off, and what is left. Written when the web half
shipped (December 2026); the Pause half is described at the end so it can be picked up cold.*

## Why

There were no accounts. A person was whatever member id their phone minted, and the room code was
the only key. So joining in the browser and again in Pause made two people, being kicked and
rejoining made a third, and a reinstall made a fourth. Ivan had three.

A Google account is something a person already has that survives all of that. Signing in on a new
phone asks the server "which member am I, in which room?" and the phone takes the answer instead of
minting a stranger.

## What it is not

It is **not authorization for the room.** `push_events` / `pull_events` are untouched: knowing the room
code is still the whole key, and nothing checks that an event's `author` is the caller (see the
SECURITY NOTE in `supabase/schema.sql`). A signed-in friend can still write as another member, exactly
as a code holder always could. Closing that is separate work.

It also does not delete or move anything. The member id is the same one the events already carry.

## The pieces

| File | What it does |
|---|---|
| `supabase/accounts.sql` | One table (`habit_accounts`, one row per Google account) and three functions: `habit_account_get`, `habit_account_link`, `habit_account_unlink`. Run by hand. Ends with the dashboard steps. |
| `js/account.js` | Pure decisions: the sign-in address, reading the redirect back, PKCE, the session, and **`accountAction`**, the one decision that says what a sign-in does to a phone. |
| `js/account-adapter.js` | Plain `fetch` to Supabase's `/auth/v1` and the three functions. |
| `js/signin.js` | Joins them: start, finish, reconcile, link, refresh, sign out. Everything outside it is a parameter, so it is tested without a browser. |
| `js/ui/accountsheet.js`, `js/ui/onboard.js`, `js/settings.js` | The screens: Settings → Account → Google account; "Continue with Google" on the first screen and after joining. |
| `js/config.js` | `GOOGLE_SIGN_IN`, **false** until the dashboard steps are done. |

## The rule that decides everything

Signing in must never silently change *who a phone is*, except where there is nobody to change.

| The account says | This phone is | Result |
|---|---|---|
| somebody in room R | in no group | **restore** — become them |
| somebody in room R | in R as someone else | **switch** — become them (the person pressed the button) |
| somebody in room R | already them | nothing |
| somebody in room R | in another room | **refused**, phone left as it was |
| nobody yet | somebody | **link** — remember it |
| nobody yet | nobody | wait; link once a group is started or joined |

The check that runs at every start (`ensureLinked`) may only **link**. It never moves anyone.

A member in a room can belong to one Google account only. A second account trying to link the same
member is told `taken`.

## Turning it on

1. Do the "Dashboard steps" at the foot of `supabase/accounts.sql` (Google Cloud OAuth client, the
   Google provider in Supabase, the redirect URLs, and run the SQL).
2. Set `GOOGLE_SIGN_IN = true` in `js/config.js`, run `npm run build:sw`, ship.

Until then there is no Google button anywhere and the app is exactly as it was.

## How it was tested

`test/account.test.mjs` (the decisions), `test/signin.test.mjs` (the joins, with storage and the
network faked), `e2e/signin.spec.mjs` (a real browser, with Supabase and Google answered by the test;
any request it did not expect fails the test, so nothing touches the live project).

## What a tester should still try by hand, once it is on

- A new phone: sign in, and land as the same member without a code.
- Ivan's case: sign in on a phone that has a stray member of its own, and read what it says.
- Cancel at Google, and sign out.
- A second Google account trying to link a member that is already linked.

## Pause (not built yet)

Google refuses to run its sign-in inside an embedded WebView, so the button is hidden in Pause
(`signInAvailable` needs `caps().nativeGoogle`). To build it:

1. In the Pause shell, use Android's Credential Manager "Sign in with Google" with the **Web** client
   ID, and a per-sign-in nonce, to get a Google ID token.
2. Hand the token and nonce to the page over `HabitBridge`; the page calls `signin.withIdToken(token,
   nonce)`, which already exists and ends in the same `reconcile`.
3. Add the Android OAuth client (package `com.pause.breathe` and the signing key's SHA-1) in Google
   Cloud, and put its client ID in Supabase's Google provider under "Authorized Client IDs".
4. The shell keeps its own member id (`HabitPrefs`) and is the one that posts events from the phone.
   When the page adopts a different identity (`adoptIdentity`), the shell must be told, exactly as for
   a setup code. That handover is the part to read first.
