# Sign in with Google

*Why it exists, what is built, what is switched off, and what is left. Written when the web half
shipped (December 2026); how it works inside Pause is described at the end.*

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

To see which dashboard steps are done, and which are not, without signing anybody in:

```
node scripts/check-signin-setup.mjs
```

It is read-only and names the one thing to fix. It exists because a missed step does not fail loudly:
with `com.pause.breathe://auth` missing from the Redirect URLs, Supabase does not refuse the sign-in,
it quietly sends the browser to the website with `?code=` on the end, and the person ends up looking at
the web app in their browser instead of being taken back into Pause. That is easy to take for the app
breaking, and it is a setting, not a bug.

A wrong step looks right, too. Two addresses run together on one row are saved as one
(`https://habit-six-inky.vercel.app/com.pause.breathe://auth`), which shows in the list and matches
nothing. That is what was saved the first time (how the two got joined is not known: the dialog takes
one address per row): Pause's address goes on its own row.

## Asking people to sign in

Signing in only helps the people who do it, so Today asks. A phone that is in a group, can sign in
(here, or in a Pause new enough to open the browser) and has not, gets one quiet line above the dial:
"Sign in with Google — Saves your progress if you change phone." The line opens the Google account sheet, where
the reasons and the one button are. It is drawn with the teal dot, never the amber one: it is an
invitation, not a fault.

It is not a pop-up. The app already opens on level-ups and notices, and a question on top of those is
how people learn to swipe everything away. The cross ("Not now") puts it away for three days; put off
three times it stops for good, and Settings still has the row. Signing out on purpose is an answer too,
so it does not come back after that. What a phone has answered is kept on that phone (`signInAsked`),
so a reinstall asks again, which is when it is most worth asking. The rules are `inviteToSignIn` in
`js/account.js`, and the line is drawn by `js/ui/todayv2.js`. It is on the v2 Today only, not the
older screens, and never in the demo.

It does not merge anybody. A person who is already two or three people on the board is put back
together by the merge in Settings > Group > People (it offers itself when two members share a name);
signing in is what keeps it from happening again, and what lets a new phone come back as the same one.

## How it was tested

`test/account.test.mjs` (the decisions), `test/signin.test.mjs` (the joins, with storage and the
network faked), `e2e/signin.spec.mjs` (a real browser, with Supabase and Google answered by the test;
any request it did not expect fails the test, so nothing touches the live project).

## What a tester should still try by hand, once it is on

- A new phone: sign in, and land as the same member without a code.
- Ivan's case: sign in on a phone that has a stray member of its own, and read what it says.
- Cancel at Google, and sign out.
- A second Google account trying to link a member that is already linked.

## Pause

Google refuses to run its sign-in inside an embedded WebView, and the habit app lives in one inside
Pause. So there the sign-in goes **through the phone's browser** and comes back by a link of the
app's own. (An earlier plan was Android's Credential Manager; the browser route was chosen because it
needs no Google Play services, no new library and no second OAuth client tied to the app's signing
key. The cost is a short trip out to the browser and back.)

```
page  --openSignIn({url})-->  shell opens the browser at Supabase's /auth/v1/authorize
                              (provider=google, redirect_to=com.pause.breathe://auth, PKCE challenge)
browser: Google, then Supabase  -->  com.pause.breathe://auth?code=...
manifest hands the link to MainActivity  -->  PendingSignIn parks it  -->  tellSignInReturn
shell  --HabitBridge.onSignInReturn({search:"?code=..."})-->  page
page: signin.finish(search)  (exchanges the code with the secret only it holds)
page  --setIdentity({code, memberId, name})-->  shell   (only if the phone became somebody else)
```

- **The shell never sees a token.** It carries a one-time code that is worthless without the PKCE
  verifier, which stays in the page's storage. A link made up by another app exchanges for nothing.
- **Both doors are narrow** (`SignIn.kt`, tested in `SignInTest.kt`): the bridge opens only a Google
  `/auth/v1/authorize` address whose `redirect_to` is exactly `com.pause.breathe://auth`
  (`NATIVE_REDIRECT` in `js/account.js` must stay spelled the same), and a returning link is rebuilt
  as a bare `?code=` or `?error=`.
- **Why `setIdentity` exists.** The shell keeps its own member id for syncing with no page open and
  hands it to the page at every start, where it wins on WHO (`identityAction` "rebind"). Without
  `setIdentity` a sign-in that switched the phone to a different member would be quietly undone the
  next time the app opened. The shell follows only inside its own room, and clears what it had pushed
  as the old member so the next sync sends it again as the new one.
- **The page holds the return until boot is done**, so the shell's own handover cannot land on top of
  the sign-in.
- Announced as `nativeGoogle` by `announceReady`; an older shell does not, so older shells never show
  the button.
- The announcement can come AFTER the page has started (a slow phone, a cold start). Until it does, the
  page takes itself for a plain browser, so what a phone can do is worked out again whenever the shell
  announces (`reconsiderAccount` in `js/app.js`), and the sign-in is built for the route the shell has
  announced, not the one the page guessed first. Read once at start, the answer was wrong for the whole
  session: the shell was never asked to open the browser (the page tried to take its own view to
  Google, which refuses), and an older Pause was offered a Google button that could only fail. The
  browser tests announce late on purpose, in both directions.

### What is not covered

A **fresh install of Pause still needs an invite or setup code** to get into the room, because the
app deliberately holds no Supabase project in it (`HabitSetup`). After that join, signing in with
Google fixes *who* the phone is (switch to the member the account already has). The member minted by
that join stays in the room as a stray with the same name; merge it from People (the merge offer for
same-name duplicates). Restoring with no invite at all would mean building the project's public URL
and key into the app, which is a separate decision.

### Needs a phone

Only a real handset can show the browser leg: Google's page, the return link opening the app (and not
the browser staying on the web page), and the app resuming where it was. Everything either side of
that is tested.

One slice of it was checked on an emulator (Pause 7.13 on Android 14, Chrome): a web page that answers
with a server redirect to `com.pause.breathe://auth?code=…`, after a real tap, opens Pause's
`MainActivity` through the manifest filter and the app does not crash. That is the same hop Supabase
makes after Google. It does not cover Google's own page, or any browser other than Chrome.

A browser that has visited the web app before can also show an old copy of it on the first load after
a long gap (the service worker serves what it cached, then updates in the background). If a tester
lands on the website and it looks like an earlier version of the app, that is the cache, and a second
load shows the current one.
