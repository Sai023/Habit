// bridge.js — the web half of the HabitBridge contract with the Pause shell.
//
// Pause hosts this app in a WebView and injects a `PauseNative` object; this module installs the
// handlers Pause calls back into, and wraps the calls that go the other way. In a plain browser
// none of that exists, so every native call degrades to a no-op and the app stays fully usable —
// which is what makes the whole UI developable and testable in Chrome, with no APK in the loop.
//
// ---- The one rule ----
//
// Native emits OBSERVATIONS, never verdicts. It says "steps were 8412 at 14:20"; it never says
// "streak is 12" or "goal met". Every derived number comes from habits.js, on this side, from the
// shared log. That is what stops the Kotlin and the JavaScript drifting into two answers for the
// same question — and it means a new habit type usually needs no native change at all.
//
// Keep this surface small. Its size is what decides how often three phones need a signed release.

import { ingestSamples, logDiscrete, getState } from "./store.js";
import { todayFor } from "./ingest.js";
import { phoneRoute, readPhoneSettings } from "./settings.js";

let capabilities = {
  version: 0, healthConnect: false, native: false, video: false,
  // Whether openFocus() goes anywhere. False on a shell where Focus is still a tab of its
  // own, so the control is simply not drawn rather than drawn and inert.
  focusSettings: false,
  // Whether syncNow() goes anywhere. False on a shell that has no such method.
  manualSync: false,
  // The name of the app that fills Health Connect on this phone — "Samsung Health", "Fitbit" —
  // or "" where the shell has not seen one write yet, or there is no shell at all.
  //
  // A name rather than a flag because it is what a button has to say. It is also the honest shape
  // of the thing: this app reads a STORE that some other app fills, and the store falling behind is
  // the commonest reason a number looks wrong. Naming the filler is how that stops being a mystery.
  healthApp: "",
  // Hosted as a native tab rather than opened in a browser. Drives one thing only: the app stops
  // drawing its own bottom bar, because the shell is already drawing one.
  embedded: false,
  // Whether openFocusHours() goes anywhere (7.10 and later).
  focusHoursLink: false,
  // Whether openPhoneSetting() opens one page of the phone's settings by name (7.11 and later).
  settingsPages: false,
  // Whether the shell can send somebody to Google in the phone's browser and be told when they come
  // back (openSignIn, onSignInReturn, setIdentity). Google will not run in the embedded view.
  nativeGoogle: false,
};
/**
 * What the shell said about this phone the last time it announced itself (it re-announces on every
 * resume): whether Pause can watch, and today's minutes per slowed app. State rather than a
 * capability, so it lives apart from `capabilities`, and it is LOCAL: the app names in phoneToday
 * are what the sharing promise keeps on the phone, so they are drawn and never written to the log.
 * Null from a shell too old to send them, which is not the same as Pause being off. phoneHistory is
 * the same kind of thing, further back: totals by hour and over the week, for the charts.
 */
let shellNow = { pause: null, phoneToday: null, phoneHistory: null, phoneSettings: null, at: 0 };

/** The latest { pause, phoneToday, phoneHistory, phoneSettings, at } from the shell. See shellNow. */
export function shellToday() {
  return shellNow;
}

/** The pause status, cleaned: only an explicit false is "off". Pure, so the bridge test can hold it. */
export function readPause(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    accessibility: raw.accessibility !== false,
    usageAccess: raw.usageAccess === true,
    lastHeardAt: Number(raw.lastHeardAt) || 0,
  };
}

/** Today on the phone, cleaned: whole minutes, apps longest first, nothing that is not a number. */
export function readPhoneToday(raw) {
  if (!raw || typeof raw !== "object") return null;
  const n = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Math.round(Number(x))) : 0);
  const apps = Array.isArray(raw.apps)
    ? raw.apps
        .filter((a) => a && typeof a.name === "string")
        .map((a) => ({ name: a.name, minutes: n(a.minutes) }))
        .sort((a, b) => b.minutes - a.minutes)
    : [];
  return {
    source: raw.source === "usage" ? "usage" : "pause",
    minutes: n(raw.minutes),
    apps,
    breathingScreens: n(raw.breathingScreens),
    opens: n(raw.opens),
    walkedAway: n(raw.walkedAway),
  };
}

/** The record behind the Locked apps charts, cleaned: 24 hours of counts, or nothing at all. */
export function readPhoneHistory(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.hours) || raw.hours.length !== 24) return null;
  const n = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Math.round(Number(x))) : 0);
  const minute = (x) => Math.min(1439, n(x));
  const week = raw.week && typeof raw.week === "object" ? raw.week : {};
  const focus = raw.focus && typeof raw.focus === "object" ? raw.focus : {};
  return {
    hours: raw.hours.map(n),
    week: { reached: n(week.reached), opened: n(week.opened) },
    visitMinutes: n(raw.visitMinutes) || null,
    focus: { on: focus.on === true, start: minute(focus.start), end: minute(focus.end) },
  };
}

const resumeListeners = new Set();
let onSyncResult = null;
let onChange = () => {};
let onReady = () => {};
let onNavigate = () => {};
let onSetBudget = () => {};
let onSettingsFromPhone = () => {};
let onSignInReturn = () => {};

/**
 * Run [fn] whenever the app is brought back to the front. Returns an unsubscribe.
 *
 * The signal is native — see HabitWebHost — because a retained WebView is not reliably told its
 * page became hidden. In a plain browser nothing ever calls it, which is correct: there is no
 * shell to be resumed, and visibilitychange is the equivalent the callers already use.
 */
export function onAppResume(fn) {
  resumeListeners.add(fn);
  return () => resumeListeners.delete(fn);
}

/** What the shell can actually do. Screens use this to hide controls that would do nothing. */
export function caps() {
  return { ...capabilities };
}
export function isNative() {
  return capabilities.native;
}

function nativeObj() {
  return typeof window !== "undefined" ? window.PauseNative : undefined;
}

/**
 * Install the handlers Pause calls. Safe to call in any browser — without a shell, nothing ever
 * invokes them.
 *
 * Everything crossing the bridge is a JSON string: Android's addJavascriptInterface can only pass
 * primitives, and a string that we parse here is both simpler and easier to version than a
 * hand-marshalled object.
 */
/**
 * How tall the shell says the page really is, in CSS pixels, or 0 if it has not said.
 *
 * Kept here rather than measured, because measuring is what fails. A WebView laid out at the wrong
 * size reports that wrong size through every API the page has — innerHeight, visualViewport,
 * documentElement all agree with one another and all of them are wrong. The shell is the only
 * thing that knows both the size it gave the view and the size the view took.
 */
let shellViewport = 0;
export function shellViewportHeight() {
  return shellViewport;
}

export function installBridge({
  onData, onReady: ready, onNavigate: navigate, onSetBudget: setBudget, onPhoneSettings: phoneSettings,
  onSignInReturn: signInReturn,
} = {}) {
  if (typeof window === "undefined") return;
  onChange = onData || (() => {});
  onReady = ready || (() => {});
  onNavigate = navigate || (() => {});
  onSetBudget = setBudget || (() => {});
  onSettingsFromPhone = phoneSettings || (() => {});
  onSignInReturn = signInReturn || (() => {});

  window.HabitBridge = {
    /**
     * Somebody has come back from Google in the phone's browser: { search } is the address's query,
     * already cleaned to a bare `?code=…` or `?error=…` by the shell. Handed to the page to finish
     * the sign-in it started, which is the only thing that holds the secret the code is useless without.
     */
    onSignInReturn(json) {
      const { search } = safeParse(json) || {};
      if (typeof search === "string" && search) onSignInReturn(search);
    },

    /**
     * The phone's settings on their own (7.11): a moment after announcing, once it has worked out
     * the status line, and when one of its settings pages closes.
     */
    onPhoneSettings(json) {
      const settings = readPhoneSettings(safeParse(json));
      if (!settings) return;
      shellNow = { ...shellNow, phoneSettings: settings };
      onSettingsFromPhone();
    },

    /**
     * Sent once, as soon as the WebView is live. Tells us what this build of Pause supports — and,
     * when the shell has already been set up, hands over the identity it is using.
     *
     * That handover is the important part. A WebView is a brand-new browsing context with its own
     * empty database, so without it, opening this inside Pause for the first time would run the
     * device through onboarding again and mint a SECOND member id for a person the shell has
     * already been posting as. That is the two-of-you-on-the-leaderboard bug the setup code was
     * built to prevent, arrived at from the opposite direction.
     */
    onBridgeReady(json) {
      const info = safeParse(json) || {};
      capabilities = {
        version: Number(info.version) || 0,
        healthConnect: !!info.healthConnect,
        embedded: !!info.embedded,
        // Whether openVideo() opens a player. A shell that has one keeps the page's trust boundary
        // intact: the video plays in a WebView of its own with no bridge attached, rather than in
        // an iframe inside this one, where every frame can see PauseNative.
        video: !!info.video,
        // Every field the shell announces has to be read out HERE. This object is rebuilt whole on
        // each announcement rather than merged, so a capability the shell sends and this line does
        // not name is silently dropped and reads as false forever — which is indistinguishable
        // from a shell too old to have the feature, and therefore invisible.
        focusSettings: !!info.focusSettings,
        manualSync: !!info.manualSync,
        healthApp: typeof info.healthApp === "string" ? info.healthApp : "",
        // Running with nobody watching: the shell loaded this page in the background to read a
        // fresh summary. Nothing that needs a person — a celebration, an update prompt — may
        // happen, and nothing may be marked as seen.
        headless: !!info.headless,
        // The shell's third tab is this page's Me (7.9 and later). Before that, Me is reached from
        // the menu and needs its own way back.
        meTab: !!info.meTab,
        focusHoursLink: !!info.focusHoursLink,
        settingsPages: !!info.settingsPages,
        nativeGoogle: !!info.nativeGoogle,
        native: true,
      };
      // Not capabilities: what the phone is doing now. Read here for the same reason as above, or
      // they are dropped. See shellNow.
      shellNow = {
        pause: readPause(info.pause), phoneToday: readPhoneToday(info.phoneToday),
        phoneHistory: readPhoneHistory(info.phoneHistory),
        phoneSettings: readPhoneSettings(info.phoneSettings), at: Date.now(),
      };
      onReady(info.setup || null);
      onChange();
    },

    /** What a manual sync found. Handed to whoever asked for one. */
    onSyncResult(json) {
      const { message } = safeParse(json) || {};
      const fn = onSyncResult;
      onSyncResult = null;   // one answer per request; a stale handler must not fire later
      if (fn) fn(message || "");
    },

    /**
     * The shell's tab bar was tapped. Embedded, Today and Board are native destinations, so
     * navigation arrives from outside rather than from a bar this app drew.
     */
    onNavigate(json) {
      const to = safeParse(json) || {};
      if (to.tab) onNavigate(to.tab);
    },

    /**
     * Pause's settings changed the daily budget: { minutes }. It is the Locked apps goal, so the
     * page writes it the way My goal does (see budget.js) and the next summary carries it back.
     */
    onSetBudget(json) {
      const { minutes } = safeParse(json) || {};
      if (Number.isFinite(Number(minutes))) onSetBudget(Number(minutes));
    },

    /** A batch of readings: { source, samples: [{ metric, start, end, value, externalId }] }. */
    onSensorData(json) {
      const batch = safeParse(json);
      if (!batch) return;
      ingestSamples(batch).then((written) => { if (written.length) onChange(); })
        .catch((e) => console.warn("[bridge] ingest failed:", e));
    },

    /**
     * Something discrete happened in the shell — usually the breathe screen resolving into
     * "resisted" or "gave in". `outcome` decides the value, so the native side never has to know
     * what the habit's target is.
     */
    onLocalEvent(json) {
      const e = safeParse(json);
      if (!e || !e.habitId) return;
      (async () => {
        const state = await getState();
        const habit = state.habits.get(e.habitId);
        if (!habit) return;
        const day = e.day || todayFor(habit, e.ts || Date.now());
        const amount = e.outcome === "resisted" ? 0 : 1;
        await logDiscrete(e.habitId, day, e.amount != null ? e.amount : amount, e.source || "pause");
        onChange();
      })().catch((err) => console.warn("[bridge] local event failed:", err));
    },
  };

  // The shell calls this every time the app is brought to the front.
  //
  // Fanned out rather than owned by one caller: two separate things want it — checking for a new
  // build, and re-deriving today's numbers — and the first module to load would otherwise take the
  // global and silently deny it to the second.
  window.onShellResume = () => {
    for (const fn of resumeListeners) {
      // One bad listener must not stop the others. This runs on every app open, so a throw here
      // would be a permanent and invisible loss of whatever was registered after it.
      try { fn(); } catch (err) { console.warn("[bridge] resume listener failed:", err); }
    }
  };

  // A shell that was already up before this script parsed needs a nudge to re-announce itself.
  const n = nativeObj();
  // The shell calls this on every layout change. A CSS variable as well as a value, so styling
  // can use it without every component having to ask.
  window.onShellViewport = (height) => {
    const h = Number(height) || 0;
    if (h <= 0) return;
    shellViewport = h;
    // Published on the window as well as held here, and that is not belt-and-braces — it is what
    // lets a lazily-loaded module read it WITHOUT importing this one. A dynamic import can be
    // served from a different service-worker generation than the page that requests it, so a
    // static import across that boundary is a hard module error rather than a missing feature.
    // A global is absent on an old build; an export that does not exist takes the screen down.
    window.__shellViewport = h;
    document.documentElement.style.setProperty("--shell-vh", h + "px");
  };

  // The shell calls this when the system back button is pressed and setSheetOpen(true) was the
  // last thing this page said. Closes whichever sheet is on top — see js/ui/sheet.js, which is
  // the only thing that sets `.sheet-layer.__close`. No return value: the shell already knows a
  // sheet was open, and finds out it closed the same way it always does, from setSheetOpen(false).
  window.onShellBack = () => {
    const layers = document.querySelectorAll(".sheet-layer");
    const top = layers[layers.length - 1];
    if (top && top.__close) top.__close();
  };

  if (n && typeof n.requestReady === "function") { try { n.requestReady(); } catch { /* ignore */ } }
}

// ---- Web → Native ----------------------------------------------------------
// Each of these is a no-op without a shell. They return false so a caller can tell the difference
// between "done" and "there was nobody to ask", and show the browser fallback instead.

/**
 * Call into the shell, tolerating either arity.
 *
 * Android's addJavascriptInterface throws when the argument count does not match the Kotlin
 * method, and it throws in a way nothing notices: the caller is usually an async click handler, so
 * the rejection is swallowed and the button simply does nothing. That is exactly what happened to
 * the settings button — `openSettings()` takes no parameter in Kotlin, every other method takes a
 * JSON string, and this sent one to all of them.
 *
 * The retry is not defensive padding. The two halves of this bridge ship on completely different
 * cycles: the web app deploys in a minute and the shell needs a signed APK on three phones, so
 * they are ALWAYS temporarily out of step with each other, in both directions. A call that works
 * against either arity is the difference between that being a non-event and being a dead button
 * for however long the APK takes.
 */
function call(name, payload) {
  const n = nativeObj();
  if (!n || typeof n[name] !== "function") return false;
  const json = typeof payload === "string" ? payload : JSON.stringify(payload);
  try {
    n[name](json);
    return true;
  } catch (withArg) {
    try {
      n[name]();
      return true;
    } catch (bare) {
      console.warn("[bridge] " + name + " failed with and without a payload:", withArg, bare);
      return false;
    }
  }
}

/**
 * Hand the shell what its background job needs to sync without a WebView: the room, who this
 * device is, where to push, and just enough of each habit to work out which day a reading belongs
 * to. Deliberately no targets and no streak rules — the shell reports what it saw and never
 * decides whether a day was a success, so the two sides cannot disagree about it.
 *
 * Sending it from here rather than compiling it into the APK means pointing the group at a
 * different Supabase project never needs a signed release on three phones.
 */
export function setSyncConfig({
  groupCode, memberId, supabaseUrl, supabaseKey, habits, quietUntil = 0, workouts = [],
}) {
  return call("setSyncConfig", {
    groupCode, memberId, supabaseUrl, supabaseKey,
    // The timed workouts of the last few days, with each exercise's windows, so the shell can
    // read the watch's heart rate and calories for exactly those minutes and write them back as
    // vitals. See vitals.js windowsToRead for why several days rather than the last one.
    workouts: (workouts || []).map((w) => ({
      sessionId: w.sessionId, day: w.day, start: w.start, end: w.end,
      exercises: (w.exercises || []).map((x) => ({ id: x.id, spans: x.spans })),
    })),
    // When reminders resume, or 0. A verdict rather than a fact: the shell cannot see exemptions
    // and must never have to — it just does not ring before this instant.
    quietUntil,
    habits: (habits || []).map((h) => ({
      habitId: h.habitId, metric: h.metric, tz: h.tz, dayStartHour: h.dayStartHour,
      // The schedule travels with the habit so the shell can raise the alarm on the right days
      // without holding a second opinion about which days those are.
      //
      // BOTH day lists, and that is not belt-and-braces. `days` is which days a habit is SCORED
      // on and it is the right answer for a daily habit; `remindDays` only exists for one judged
      // over something longer, where there are no scored days to borrow — "three workouts a week"
      // is silent about which three on purpose. HabitReminder reads `remindDays.ifEmpty { days }`.
      // Sending only `days` meant a weekly habit fell through to [1..7] and nudged every morning,
      // which is the exact behaviour remindDays was added to stop.
      name: h.name || "", days: h.days || [],
      // The cadence, so the shell knows which habits the one evening prompt is FOR. Everything
      // daily is nudged together at 8pm; weekly and monthly carry their own alarm instead, and a
      // person with only those should not be prompted nightly to update nothing.
      period: h.period || "day",
      remindAt: h.remindAt ?? null, remindDays: h.remindDays || [],
    })),
  });
}

/**
 * Hand the shell the day's answers, already worked out.
 *
 * The shell caches this and draws its own Home and Insights from it, so those screens can show
 * every habit rather than only the screen-time ones Pause measures itself — without Kotlin ever
 * deciding what a hit is. Verdicts come from habits.js or they come from two places.
 */
export function setSummary(summary) {
  return call("setSummary", summary);
}

/**
 * Ask the shell to open its habit settings.
 *
 * Only meaningful embedded, where settings is a sheet rather than a tab. In a browser there is
 * nobody to ask and this reports false, which is why the control is only drawn when embedded.
 */
export function openSettings() {
  return call("openSettings", {});
}

/**
 * Open the screen-time controls: which apps get slowed, the goal, and the limits.
 *
 * Gated on caps().focusSettings rather than on being embedded. Those controls were a tab in every
 * shell up to this one, and a shell that still has the tab has no sheet to open — so an older
 * phone that picks up this build must not be offered a button that does nothing.
 */
export function openFocus() {
  return call("openFocus", {});
}

/** Settings at Focus hours. Only offered where caps().focusHoursLink is true. */
export function openFocusHours() {
  return call("openFocusHours", {});
}

/**
 * One page of the phone's own settings, opened over this screen (7.11): Slowed apps, Focus hours,
 * Health and sync and so on. An older app opens the closest it can — see phoneRoute. False in a
 * browser, where there is no phone to ask.
 */
export function openPhoneSetting(page) {
  const route = phoneRoute(page, caps());
  if (!route) return false;
  return route.method === "openPhoneSetting" ? call("openPhoneSetting", { page }) : call(route.method, {});
}

/**
 * Ask the shell to read its sensors and push, now, whatever its throttles think.
 *
 * Resolves with what the shell found — including the figure it just read — because somebody taps
 * this when a number looks wrong, and only the reading THIS DEVICE took can settle whether the
 * fault is here or upstream in the watch.
 *
 * Resolves with null if the shell cannot be asked, so the caller can say so rather than spin.
 */
export function requestSync() {
  return new Promise((resolve) => {
    onSyncResult = resolve;
    if (!call("syncNow", {})) { onSyncResult = null; resolve(null); return; }
    // A shell that takes the call and never answers must not leave a spinner running for ever.
    setTimeout(() => { if (onSyncResult === resolve) { onSyncResult = null; resolve(null); } }, 20000);
  });
}

/**
 * Open the app that writes into Health Connect — Samsung Health on a Galaxy.
 *
 * The thing worth being clear about: this is not a nicety beside requestSync(), it is the half of
 * the job requestSync() cannot do. A sync re-reads Health Connect, which is a store somebody else
 * fills on their own schedule; no API on either side of this bridge can make them fill it. Bringing
 * that app to the foreground is what makes it reconcile — and is the real reason first connecting
 * it appears to pull everything instantly, because granting the permission opens it.
 */
export function openHealthApp() {
  return call("openHealthApp", {});
}

/**
 * Open Google's sign-in in the phone's own browser. Only where caps().nativeGoogle is true. Returns
 * false when there is nobody to ask, so the caller can say so rather than leave a button doing nothing.
 */
export function openSignIn(url) {
  return call("openSignIn", { url });
}

/**
 * Tell the shell who this phone has just become, after a sign-in changed it. The shell keeps its own
 * copy of the member id for syncing with no page open, and it wins over this page's at every start,
 * so without this a sign-in would be quietly undone the next time the app opened.
 */
export function setIdentity({ code, memberId, name }) {
  return call("setIdentity", { code, memberId, name: name || "" });
}

/** Play a video in the shell's own player. Only offered where caps().video is true. */
export function openVideo({ id, title }) {
  return call("openVideo", { id, title });
}

/**
 * Tell the shell whether a sheet is open right now — see js/ui/sheet.js, which is the one place
 * that calls this. Lets the system back button close the sheet instead of leaving the app; a shell
 * without the method just never asks for it back, which is the same as today.
 */
export function setSheetOpen(open) {
  return call("setSheetOpen", { open: !!open });
}

function safeParse(json) {
  if (json && typeof json === "object") return json;
  try { return JSON.parse(json); } catch { return null; }
}

/**
 * Keep the screen on while a workout runs — and let it go when it ends.
 *
 * A set is thirty seconds of not looking at the phone, and a screen that has gone dark by the
 * time you reach for Done costs a tap and a stamp that is late by however long the unlock took.
 * The shell holds the window flag; a browser gets a wake lock where one exists. Either way it
 * is released on Finish, Back and close, so a phone is never left burning by a sheet.
 */
let wakeLock = null;
export async function keepScreenOn(on) {
  if (call("keepScreenOn", { on: !!on })) return;
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
