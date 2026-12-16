// signin.spec.mjs — signing in with Google, in a real browser, with Supabase answered by the test.
//
// The decisions are tested in test/account.test.mjs and the joins in test/signin.test.mjs. This is
// the part only a browser can show: that the button is where somebody would look, that the redirect
// out and the one back through the address bar land in the right place, that the page really does
// become the person the server says it is, and that a one-time code in the address is spent once.
//
// NOTHING here touches the live project. Every request to Supabase is answered by this file, and a
// request it was not expecting fails the test — so a bug that sent the real thing somewhere real
// would show up as a red test and not as a row in somebody's database. Google itself is stood in for
// by the authorize address answering with a redirect straight back.

import { test, expect } from "@playwright/test";

const SUPABASE = "https://yoydjgkvumxbaxzfbwvp.supabase.co";
const ROOM = "HABIT-43M9UU";
const IVAN = "11111111-2222-4333-8444-555555555555";

// A service worker would answer config.js from its cache and the switch below would never flip.
test.use({ serviceWorkers: "block" });

let errors;
let requests;
let unexpected;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "apikey, authorization, content-type, x-client-info",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
const json = (body, status = 200) => ({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

const SESSION = () => ({
  access_token: "AT-FAKE", refresh_token: "RT-FAKE", token_type: "bearer", expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: "u-ivan", email: "ivan@example.com", user_metadata: { full_name: "Ivan" } },
});

/**
 * Stand in for Supabase and for Google. [account] is what habit_account_get answers (null for an
 * account that is nobody yet); [back] is where "Google" sends the browser after the authorize hop.
 */
async function stub(page, { account = null, back = "/?code=FAKECODE", on = true } = {}) {
  {
    // Set the switch for this page only, in whichever direction the test wants, so these tests
    // say the same thing whether or not the shipped config has it on.
    await page.route("**/js/config.js", async (route) => {
      const res = await route.fetch();
      const text = (await res.text()).replace(/GOOGLE_SIGN_IN = (true|false)/, `GOOGLE_SIGN_IN = ${on}`);
      await route.fulfill({ response: res, body: text });
    });
  }
  await page.route(SUPABASE + "/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    requests.push({ path: url.pathname + url.search, body, auth: req.headers().authorization || "" });

    if (url.pathname === "/auth/v1/authorize") {
      return route.fulfill({ status: 302, headers: { location: new URL(back, "http://localhost:5174").href } });
    }
    if (url.pathname === "/auth/v1/token") return route.fulfill(json(SESSION()));
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204, headers: CORS });
    if (url.pathname === "/rest/v1/rpc/habit_account_get") {
      return route.fulfill(json(account ? [{ trip_code: account.code, member_id: account.memberId, name: account.name }] : []));
    }
    if (url.pathname === "/rest/v1/rpc/habit_account_link") {
      // Like the real thing: once linked, the next question gets the row.
      account = { code: body.p_trip_code, memberId: body.p_member_id, name: body.p_name };
      return route.fulfill(json("linked"));
    }
    if (url.pathname === "/rest/v1/rpc/pull_events") return route.fulfill(json([]));
    if (url.pathname === "/rest/v1/rpc/push_events") return route.fulfill(json(0));
    unexpected.push(req.method() + " " + url.pathname);
    return route.fulfill(json({ message: "not expected in this test" }, 599));
  });
}

test.beforeEach(async ({ page }) => {
  errors = [];
  requests = [];
  unexpected = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.setViewportSize({ width: 365, height: 627 });
});

test.afterEach(() => {
  expect(unexpected, "requests this test did not expect").toEqual([]);
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

const asked = (path) => requests.filter((r) => r.path.startsWith(path));
const note = (page) => page.locator(".problem");

/** What this phone believes about itself, read from its own storage. */
async function held(page) {
  return page.evaluate(async () => {
    const { db } = await import("/js/db.js");
    return { code: await db.getMeta("groupCode"), memberId: await db.getMeta("memberId"), name: await db.getMeta("name"), session: await db.getMeta("authSession") };
  });
}

// ---------------------------------------------------------------------------

test("with sign-in off, nothing about Google is on the first screen", async ({ page }) => {
  await stub(page, { on: false });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start a group" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Google/ })).toHaveCount(0);
  await expect(page.locator("main")).toContainText("No accounts");
});

test("a new phone signs in and is the person the account says it is, with no code pasted", async ({ page }) => {
  await stub(page, { account: { code: ROOM, memberId: IVAN, name: "Ivan" } });
  await page.goto("/");
  await expect(page.locator("main")).not.toContainText("No accounts");
  await page.getByRole("button", { name: /Continue with Google/ }).click();

  // Out to Google and back, and the first screen is gone: this phone is somebody now.
  await expect(page.getByRole("button", { name: "Start a group" })).toHaveCount(0);
  await expect(note(page)).toContainText("ivan@example.com");
  await expect(note(page)).toContainText("Welcome back, Ivan");

  const me = await held(page);
  expect(me.code).toBe(ROOM);
  expect(me.memberId, "the member id comes from the server, not a freshly minted one").toBe(IVAN);
  expect(me.name).toBe("Ivan");
  expect(me.session.email).toBe("ivan@example.com");

  // It asked who it was, with its own token, and never claimed to be anybody.
  expect(asked("/rest/v1/rpc/habit_account_get")[0].auth).toBe("Bearer AT-FAKE");
  expect(asked("/rest/v1/rpc/habit_account_link")).toHaveLength(0);
  // The one-time code was exchanged with the secret that stayed on this phone, and then spent.
  const exchange = asked("/auth/v1/token");
  expect(exchange).toHaveLength(1);
  expect(exchange[0].body.auth_code).toBe("FAKECODE");
  expect(exchange[0].body.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(new URL(page.url()).searchParams.has("code"), "the code is taken out of the address").toBe(false);
  // And it went on to read the room it was put in.
  expect(asked("/rest/v1/rpc/pull_events")[0].body.p_code).toBe(ROOM);

  // A refresh must not try the same code again.
  await page.reload();
  await expect(page.getByRole("button", { name: "Start a group" })).toHaveCount(0);
  expect(asked("/auth/v1/token")).toHaveLength(1);
});

test("the address sent to Google carries a challenge and never the secret", async ({ page }) => {
  await stub(page, { account: null });
  let authorize = null;
  page.on("request", (r) => { if (r.url().includes("/auth/v1/authorize")) authorize = new URL(r.url()); });
  await page.goto("/");
  await page.getByRole("button", { name: /Continue with Google/ }).click();
  await expect(note(page)).toContainText("Signed in");

  expect(authorize.searchParams.get("provider")).toBe("google");
  expect(authorize.searchParams.get("redirect_to")).toBe("http://localhost:5174/");
  expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
  expect(authorize.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(authorize.searchParams.has("code_verifier")).toBe(false);
  // Signed in but nobody yet: it says what happens next, and links nothing.
  await expect(note(page)).toContainText("Start or join a group");
  expect(asked("/rest/v1/rpc/habit_account_link")).toHaveLength(0);
  await expect(page.getByRole("button", { name: "Start a group" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Signed in as ivan@example.com");
});

test("somebody else's ?code= in the address is not exchanged", async ({ page }) => {
  await stub(page);
  await page.goto("/?code=not-ours");
  await expect(page.getByRole("button", { name: "Start a group" })).toBeVisible();
  expect(asked("/auth/v1/token")).toHaveLength(0);
});

test("cancelling at Google puts you back where you were, saying so", async ({ page }) => {
  await stub(page, { back: "/?error=access_denied&error_description=User+cancelled" });
  await page.goto("/");
  await page.getByRole("button", { name: /Continue with Google/ }).click();
  await expect(note(page)).toContainText("cancelled");
  await expect(page.getByRole("button", { name: "Start a group" })).toBeVisible();
  expect(asked("/auth/v1/token")).toHaveLength(0);
  expect(new URL(page.url()).search).toBe("");
});

/** A phone that is already in a group, as Ivan's are: one habit, one person, nothing queued to send. */
async function seedMember(page, memberId) {
  await page.goto("/?demo=1");
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.evaluate(async ({ room, memberId }) => {
    const { db } = await import("/js/db.js");
    const S = await import("/js/schema.js");
    const at = Date.UTC(2026, 9, 1, 4);
    await db.setMeta("groupCode", room);
    await db.setMeta("memberId", memberId);
    await db.setMeta("name", "Ivan");
    const E = (spec, n) => ({ eventId: "s" + n, ts: at + n, seq: n, author: memberId, ...spec });
    await db.addEvent(E(S.ev.member(memberId, "Ivan"), 1));
    await db.addEvent(E(S.ev.habit("steps", { name: "Steps", tz: "Africa/Johannesburg", scored: true, period: S.PERIOD.DAY, metric: S.METRIC.STEPS, direction: S.AT_LEAST, target: 10000 }), 2));
  }, { room: ROOM, memberId });
}

test("an existing member links their Google account from Settings, and nothing about who they are changes", async ({ page }) => {
  const mine = "99999999-8888-4777-8666-555555555555";
  await stub(page, { account: null });
  await seedMember(page, mine);
  await page.goto("/");
  await expect(page.locator(".v2-dial")).toBeVisible();

  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("[data-setting='google']").click();
  await expect(page.getByRole("heading", { name: "Google account" })).toBeVisible();
  await page.getByRole("button", { name: "Continue with Google" }).click();

  await expect(note(page)).toContainText("saved to your Google account");
  const link = asked("/rest/v1/rpc/habit_account_link");
  expect(link).toHaveLength(1);
  expect(link[0].body).toEqual({ p_trip_code: ROOM, p_member_id: mine, p_name: "Ivan" });
  expect((await held(page)).memberId, "linking must not change who the phone is").toBe(mine);
});

test("a signed-in phone shows who, and signing out forgets it here only", async ({ page }) => {
  const mine = "99999999-8888-4777-8666-555555555555";
  await stub(page, { account: { code: ROOM, memberId: mine, name: "Ivan" } });
  await seedMember(page, mine);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("[data-setting='google']").click();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(note(page)).toContainText("already linked");

  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator("[data-setting='google']")).toContainText("Signed in");
  await page.locator("[data-setting='google']").click();
  await expect(page.locator(".sheet-layer").last()).toContainText("ivan@example.com");
  await page.getByRole("button", { name: "Sign out on this phone" }).click();

  await expect(note(page)).toContainText("Signed out");
  expect((await held(page)).session).toBeNull();
  expect((await held(page)).memberId, "signing out leaves the person alone").toBe(mine);
  // It told the service, for this phone only.
  expect(asked("/auth/v1/logout")[0].path).toContain("scope=local");
});

// ---- Inside Pause ----------------------------------------------------------------------------
//
// Google will not run in Pause's embedded view, so the shell opens it in the phone's browser and the
// browser comes back to the app by a link of its own. A real WebView cannot be had here, so the shell
// is stood in for: it announces what the real one announces, records what it is asked, and answers
// the way MainActivity does when the link comes back — by calling onSignInReturn.

test("inside Pause: the browser opens from the shell, the app's own link finishes it, and the shell is told who the phone became", async ({ page }) => {
  const mine = "99999999-8888-4777-8666-555555555555";
  await stub(page, { account: { code: ROOM, memberId: IVAN, name: "Ivan" } });
  // A phone that is already in the room, as the shell's phone is; the stand-in shell comes after, so
  // the seeding page itself is not "inside Pause".
  await seedMember(page, mine);
  await page.addInitScript(({ room, mine }) => {
    window.__shell = [];
    window.PauseNative = new Proxy({}, {
      has: () => true,
      get: (_, name) => {
        if (typeof name !== "string") return undefined;
        if (name === "requestReady") {
          return () => setTimeout(() => window.HabitBridge.onBridgeReady(JSON.stringify({
            version: 1, embedded: true, nativeGoogle: true,
            setup: { url: "https://yoydjgkvumxbaxzfbwvp.supabase.co", key: "k", code: room, memberId: mine, name: "Ivan" },
          })), 0);
        }
        return (json) => window.__shell.push([name, json ? JSON.parse(json) : null]);
      },
    });
  }, { room: ROOM, mine });

  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("[data-setting='google']").click();
  await expect(page.locator(".sheet-layer").last()).toContainText("opens in your browser");
  await page.getByRole("button", { name: "Continue with Google" }).click();

  // Handed to the shell, not navigated to: the page stays where it is.
  // The page writes its secret and hashes it first, so the call lands a moment after the click.
  await expect.poll(() => page.evaluate(() => window.__shell.some((c) => c[0] === "openSignIn")), { message: "the shell was asked to open the browser" }).toBe(true);
  const opened = await page.evaluate(() => window.__shell.find((c) => c[0] === "openSignIn"));
  const url = new URL(opened[1].url);
  expect(url.pathname).toBe("/auth/v1/authorize");
  expect(url.searchParams.get("redirect_to")).toBe("com.pause.breathe://auth");
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(asked("/auth/v1/authorize")).toHaveLength(0);

  // The browser is back: the shell calls the page with the cleaned query.
  await page.evaluate(() => window.HabitBridge.onSignInReturn(JSON.stringify({ search: "?code=FAKECODE" })));
  await expect(note(page)).toContainText("ivan@example.com");

  const exchange = asked("/auth/v1/token");
  expect(exchange).toHaveLength(1);
  expect(exchange[0].body.auth_code).toBe("FAKECODE");
  expect(exchange[0].body.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);

  // The account says Ivan is a different member from the one this phone was: it becomes him...
  expect((await held(page)).memberId).toBe(IVAN);
  // ...and the shell is told, or its copy would win again at the next start.
  const told = await page.evaluate(() => window.__shell.filter((c) => c[0] === "setIdentity"));
  expect(told).toHaveLength(1);
  expect(told[0][1]).toEqual({ code: ROOM, memberId: IVAN, name: "Ivan" });
});

test("inside Pause: a link coming back that this page never asked for exchanges nothing", async ({ page }) => {
  await stub(page, { account: null });
  await seedMember(page, "99999999-8888-4777-8666-555555555555");
  await page.addInitScript(() => {
    window.PauseNative = new Proxy({}, {
      has: () => true,
      get: (_, name) => (name === "requestReady"
        ? () => setTimeout(() => window.HabitBridge.onBridgeReady(JSON.stringify({
          version: 1, embedded: true, nativeGoogle: true,
          setup: { url: "https://x", key: "k", code: "HABIT-43M9UU", memberId: "99999999-8888-4777-8666-555555555555", name: "Ivan" },
        })), 0)
        : () => {}),
    });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await page.evaluate(() => window.HabitBridge.onSignInReturn(JSON.stringify({ search: "?code=SOMEONE-ELSES" })));
  await page.waitForTimeout(300);
  expect(asked("/auth/v1/token"), "no sign-in was started here, so nothing is exchanged").toHaveLength(0);
});

// ---- The invitation on Today -----------------------------------------------------------------
//
// Signing in is what stops a person becoming two or three, so Today asks, once, in a quiet line. The
// decisions (when, how often, never after sign-out) are tested in test/account.test.mjs; this is the
// part a browser shows: the line is there for the phone that should get it, it opens the right sheet,
// "Not now" puts it away across a reload, and nothing is asked of a phone that has answered or cannot.

const MINE = "99999999-8888-4777-8666-555555555555";
const invite = (page) => page.locator(".v2-invite-main");
const DAY_MS = 86_400_000;

/** The sign-in asking as this phone holds it, and a way to wind it back as if days had passed. */
const askedNow = (page) => page.evaluate(async () => (await import("/js/db.js")).db.getMeta("signInAsked", null));
const daysLater = (page, days) => page.evaluate(async (ms) => {
  const { db } = await import("/js/db.js");
  const a = await db.getMeta("signInAsked", null);
  await db.setMeta("signInAsked", { ...a, last: a.last - ms });
}, days * DAY_MS);

/**
 * The shell, stood in for as above, announcing (or not) that it can open the browser for Google, and
 * [delayMs] after the page has started: a slow phone or a cold start announces late, and the page has
 * already made up its mind about what this phone can do by then. Everything the page asks of it is
 * kept in window.__shell, and window.__announced says when it has spoken.
 */
async function standInShell(page, { nativeGoogle, delayMs = 0 }) {
  await page.addInitScript(({ room, mine, nativeGoogle, delayMs }) => {
    window.__shell = [];
    window.__announced = false;
    window.PauseNative = new Proxy({}, {
      has: () => true,
      get: (_, name) => {
        if (typeof name !== "string") return undefined;
        if (name === "requestReady") {
          return () => setTimeout(() => {
            window.HabitBridge.onBridgeReady(JSON.stringify({
              version: 1, embedded: true, ...(nativeGoogle ? { nativeGoogle: true } : {}),
              setup: { url: "https://x", key: "k", code: room, memberId: mine, name: "Ivan" },
            }));
            window.__announced = true;
          }, delayMs);
        }
        return (json) => {
          let arg = null;
          try { arg = json ? JSON.parse(json) : null; } catch { arg = json; }
          window.__shell.push([name, arg]);
        };
      },
    });
  }, { room: ROOM, mine: MINE, nativeGoogle, delayMs });
}

test("a phone in a group that has not signed in is invited from Today, and the line opens the Google sheet", async ({ page }) => {
  await stub(page, { account: null });
  await seedMember(page, MINE);
  await page.goto("/");
  await expect(page.locator(".v2-dial")).toBeVisible();

  await expect(invite(page)).toContainText("Sign in with Google");
  await expect(invite(page)).toContainText("Saves your progress if you change phone.");
  // An invitation, not a fault: the amber dot is for faults.
  await expect(page.locator(".v2-line.is-invite")).toHaveClass(/is-nudge/);

  await invite(page).click();
  await expect(page.getByRole("heading", { name: "Google account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  // Looking is not answering: nothing was sent anywhere and nothing was recorded as put off.
  expect(asked("/auth/v1/authorize")).toHaveLength(0);
  expect(await askedNow(page)).toBeNull();
});

test("'Not now' puts the line away across a reload, brings it back after three days, and stops after the third", async ({ page }) => {
  await stub(page, { account: null });
  await seedMember(page, MINE);
  await page.goto("/");
  await expect(invite(page)).toBeVisible();

  await page.getByRole("button", { name: "Not now" }).click();
  await expect(invite(page)).toHaveCount(0);
  expect((await askedNow(page)).count).toBe(1);
  await page.reload();
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page), "still away after a reload").toHaveCount(0);

  await daysLater(page, 3);
  await page.reload();
  await expect(invite(page), "back on the third day").toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  expect((await askedNow(page)).count).toBe(2);

  await daysLater(page, 3);
  await page.reload();
  await expect(invite(page)).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  expect((await askedNow(page)).count).toBe(3);

  await daysLater(page, 400);
  await page.reload();
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page), "put off three times is the end of it").toHaveCount(0);
  // Settings still has it, for whoever changes their mind.
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator("[data-setting='google']")).toBeVisible();
});

test("signing in takes the line away, and signing out on purpose does not bring it back", async ({ page }) => {
  await stub(page, { account: { code: ROOM, memberId: MINE, name: "Ivan" } });
  await seedMember(page, MINE);
  await page.goto("/");
  await expect(invite(page)).toBeVisible();

  await invite(page).click();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(note(page)).toContainText("already linked");
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page), "signed in: nothing left to ask").toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("[data-setting='google']").click();
  await page.getByRole("button", { name: "Sign out on this phone" }).click();
  await expect(note(page)).toContainText("Signed out");
  await expect(invite(page), "signed out on purpose is an answer").toHaveCount(0);
  await page.reload();
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page)).toHaveCount(0);
});

test("nobody is invited where it would lead nowhere: switch off, the demo, or a Pause too old to open the browser", async ({ page }) => {
  // The switch off.
  await stub(page, { account: null, on: false });
  await seedMember(page, MINE);
  await page.goto("/");
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page)).toHaveCount(0);

  // The demo, which is example data and has nobody to sign in.
  await page.goto("/?demo=1");
  await expect(page.locator(".v2-dial")).toBeVisible();
  await expect(invite(page)).toHaveCount(0);
});

test("inside an older Pause there is no line, and inside one that can open the browser there is", async ({ browser }) => {
  for (const [nativeGoogle, shown] of [[false, false], [true, true]]) {
    const context = await browser.newContext({ viewport: { width: 365, height: 627 }, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await stub(page, { account: null });
      await seedMember(page, MINE);
      await standInShell(page, { nativeGoogle });
      await page.goto("/");
      await expect(page.locator(".v2-dial")).toBeVisible();
      if (shown) await expect(invite(page)).toBeVisible();
      else {
        await page.waitForTimeout(300);
        await expect(invite(page), "a Pause that cannot open the browser must not offer a sign-in").toHaveCount(0);
      }
    } finally {
      await context.close();
    }
  }
});

test("a Pause that announces itself after the page has started is still invited, and signs in through the browser", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 365, height: 627 }, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await stub(page, { account: null });
    await seedMember(page, MINE);
    await standInShell(page, { nativeGoogle: true, delayMs: 1500 });
    await page.goto("/");
    await expect(page.locator(".v2-dial")).toBeVisible();
    await page.waitForFunction(() => window.__announced === true);

    await expect(invite(page)).toBeVisible();
    await invite(page).click();
    // It knows it is inside Pause now, so it says the browser is coming...
    await expect(page.locator(".sheet-layer").last()).toContainText("opens in your browser");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    // ...and it hands the address to the shell, instead of taking this view to Google, which refuses it.
    await expect.poll(() => page.evaluate(() => window.__shell.some((c) => c[0] === "openSignIn"))).toBe(true);
    expect(asked("/auth/v1/authorize"), "this page must not have been sent to Google itself").toHaveLength(0);
  } finally {
    await context.close();
  }
});

test("a Pause too old to sign in that announces itself late is not offered Google once it has", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 365, height: 627 }, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await stub(page, { account: null });
    await seedMember(page, MINE);
    await standInShell(page, { nativeGoogle: false, delayMs: 1500 });
    await page.goto("/");
    await expect(page.locator(".v2-dial")).toBeVisible();
    await page.waitForFunction(() => window.__announced === true);

    await expect(invite(page), "Google would refuse to run in that view, so nothing should lead there").toHaveCount(0);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.locator("[data-setting='google']")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
