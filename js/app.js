// app.js — bootstrap. Decides what the screen is looking at, and keeps it fresh.
//
// Three states, and only three:
//   ?demo=1     a generated three weeks, replayed through the real engine. Nothing is stored.
//   no group    onboarding: start a group, or join one.
//   otherwise   the device's own log, mirrored to the group's room.
//
// The demo path deliberately never touches IndexedDB. Looking at example data should not leave
// anything behind, and a review session should not be able to corrupt real history.

import { renderApp } from "./ui/dashboard.js";
import { demoState } from "./ui/demo.js";
import { dayKey, latestGoal, travelPeriod, addDays, groupDayHabit } from "./habits.js";
import { workoutLog } from "./workout.js";
import { windowsToRead } from "./vitals.js";
import { HABIT_DEFAULTS, PERIOD, MAX_BACKFILL_DAYS } from "./schema.js";
import { installBridge, caps, isNative, setSyncConfig, onAppResume, shellToday, openSignIn, setIdentity } from "./bridge.js";
import { V2_KEY, v2From, v2ToStore } from "./flags.js";
import { showProblem, showNote } from "./ui/problem.js";
import { watchForUpdates } from "./update.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY, GOOGLE_SIGN_IN } from "./config.js";
import {
  signInAvailable, outcomeNote, changedIdentity, cleanedAddress, NATIVE_REDIRECT,
  inviteToSignIn, askedFrom, askedAfterLater, askedAfterSignOut,
} from "./account.js";

const root = document.getElementById("app");
const params = new URLSearchParams(location.search);
const isDemo = params.get("demo") === "1";

// An invite tapped as a link: /i/<code>?i=<code> after vercel.json's redirect, or still /i/<code>
// with no query at all when a service worker already controlling this origin answered the
// navigation from its own cache before the redirect was ever reached (see service-worker.js's
// navigate handler) — checked here too so that path isn't silently dropped for a returning visitor.
const inviteParam = params.get("i")
  || (location.pathname.startsWith("/i/") ? location.pathname.slice(3) : null);

/**
 * Whether this device shows the new screens. They are the default: `?v2=0` chooses the current
 * screens and is remembered, `?v2=1` chooses the new ones again, and Settings (the menu on the
 * current screens) has the same switch for a phone with no address bar. See flags.js.
 */
function readV2() {
  let stored = null;
  try { stored = localStorage.getItem(V2_KEY); } catch { /* storage blocked: the address decides, else the new screens */ }
  const put = v2ToStore(location.search);
  if (put != null) { try { localStorage.setItem(V2_KEY, put); } catch { /* this session only */ } }
  return v2From(location.search, stored);
}

const ui = {
  v2: readV2(),
  tab: params.get("tab") || "today",
  sync: { state: "LOCAL_ONLY", queued: 0 },
  boardView: "week",
  // A sync the person asked for, still running. Separate from sync.state, which describes the
  // page's own connection and knows nothing about the shell reading a sensor.
  syncing: false,
};

let ctx = null;
let syncStarted = false;
// While onboarding is on screen it OWNS the root. Creating a group pushes events, the first pull
// merges them straight back, and the resulting "new data" callback would otherwise re-render the
// dashboard over the top of the share screen — losing the group code and setup code the user was
// meant to copy, in the second between them appearing and being read.
let onboarding = false;
// A joiner has nothing to bind to until the room's habits actually arrive, so the binding waits
// for the first successful pull rather than happening at join time.
let bindOnNextSync = false;
let pendingGoals = false;

/**
 * Which habit day a moment falls in.
 *
 * The zone and the start hour come off the first habit, not off meta — habits carry a PINNED zone
 * so that travel cannot move the boundary, and the day the group is judged on is the one their
 * habits agree about.
 */
function dayKeyAt(state, at) {
  const first = groupDayHabit(state);
  const tz = first?.tz || HABIT_DEFAULTS.tz;
  const startHour = first?.dayStartHour ?? HABIT_DEFAULTS.dayStartHour;
  return dayKey(at, tz, startHour);
}

function todayKey(state) {
  return dayKeyAt(state, Date.now());
}

function paint() {
  if (!ctx || onboarding) return;
  renderApp(root, {
    ...ctx, ...ui, now: Date.now(), embedded: caps().embedded,
    focusSettings: caps().focusSettings,
    manualSync: caps().manualSync,
    onScoring, onWorkout, onChooseProgram, onLevel, onWeekRow, onAwards,
    syncing: ui.syncing,
    onTab, onStart, onFixSync, onEditHabit, onEditGoals, onOpenHabits, onLog, onSchedule, onSeasons, onHabitDetail,
    onOpenSettings, onOpenFocus, onBoardCategory, onBoardView, onSyncNow, onTravel,
    onPauseOff: caps().settingsPages ? () => onPhoneSetting("accessibility") : null,
    onReorderMode, onReorder,
    // The v2 Today, behind its switch. `pause` is what the shell last said about Pause (null from
    // an older shell or a browser, which is not the same as off).
    v2: ui.v2, meIsTab: !!caps().meTab, pause: shellToday().pause, onScoreSheet, onVersus, onSeasonSheet, onCheer, onNudge,
    signInInvite: signInInviteForToday(),
  });
  updateSettings();
}

/** Arrange the habit cards on Today. A view preference: nothing is written to the shared log. */
function onReorderMode(on) {
  ui.reordering = !!on;
  paint();
}

/**
 * Keep a new card order. On this device only — and not even that in the demo, which stores nothing
 * (it still holds the order for the session, so the control can be tried).
 */
async function onReorder(ids) {
  ui.order = ids;
  if (!isDemo && ctx) {
    const { saveOrder } = await import("./ui/cardorder.js");
    saveOrder(ctx.me, ids);
  }
  paint();
}

/**
 * In the demo, every write is refused — and says so.
 *
 * Not silently: a button that does nothing reads as broken. And it cannot simply fall through to
 * the real store either, because the demo's state is generated rather than stored, so saving would
 * write against a group this browser has not joined and then bounce the reader out to onboarding.
 */
function demoBlocked() {
  if (!isDemo) return false;
  // showProblem, not alert: a WebView with no WebChromeClient swallows alert() entirely, so in
  // Pause this said nothing at all and a tap in demo mode simply appeared to do nothing.
  showProblem("This is example data. Start or join a real group to change anything.");
  return true;
}

/**
 * Nothing fails quietly.
 *
 * Every one of these handlers is an async function on a click, so a thrown error becomes an
 * unhandled rejection: no message, no console anybody is reading, and a button that does nothing.
 * Two separate bugs hid behind exactly that for a release — one of them a one-character argument
 * mismatch — and on a phone there is no console to check, so "it does nothing" was the entire bug
 * report available to the person using it.
 *
 * A wrapper rather than a try/catch in each: the ones people forget to write are the ones that
 * matter, and forgetting is the normal case.
 */
function guard(what, fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      console.error("[" + what + "]", err);
      if (recoverFromStaleModules(err)) return undefined;
      showProblem("Something went wrong opening " + what + ". " + (err && err.message ? err.message : err));
      return undefined;
    }
  };
}

/**
 * Half of the app is newer than the other half. Reload once and stop being.
 *
 * The service worker updates whenever any asset changes, and it claims open pages immediately so a
 * fix does not wait for every tab to close. The cost is that a page which has already evaluated
 * yesterday's modules can dynamically import today's — and where today's statically imports
 * something yesterday's does not export, that is a hard module error, not a graceful shortfall.
 *
 * The individual case is avoidable by not importing across that boundary, and the code no longer
 * does. This is for the next one, because the boundary is invisible at the point you write the
 * import and the failure only ever appears on a device that happened to be mid-update.
 *
 * Guarded by a one-shot flag: a reload loop is far worse than the error it is trying to clear.
 */
function recoverFromStaleModules(err) {
  const message = String((err && err.message) || err || "");
  const isModuleSkew = /does not provide an export|dynamically imported module|Importing a module script failed/i
    .test(message);
  if (!isModuleSkew) return false;
  try {
    if (sessionStorage.getItem("reloaded-for-skew")) return false;
    sessionStorage.setItem("reloaded-for-skew", String(Date.now()));
  } catch {
    return false; // no session storage means no way to stop a loop, so do not start one
  }
  showProblem("Finishing an update…");
  location.reload();
  return true;
}

// The same net, under everything that never went through guard(). A phone has no console, so an
// error nobody surfaces is an error nobody can report.
if (typeof window !== "undefined") {
  window.addEventListener("unhandledrejection", (e) => {
    console.error("[unhandled]", e.reason);
    if (recoverFromStaleModules(e.reason)) return;
    showProblem("Something went wrong: " + (e.reason && e.reason.message ? e.reason.message : e.reason));
  });
}

/**
 * Hand off to the shell's settings sheet, and say so if there is nothing to hand off to.
 *
 * This was silently dead for a release. The bridge call failed on an argument-count mismatch, the
 * failure was swallowed, and the button did nothing at all — which is indistinguishable from a
 * button nobody wired up. It reports now, and so does everything else that can fail.
 */
const onOpenSettings = guard("settings", async () => {
  const { openSettings } = await import("./bridge.js");
  if (!openSettings()) {
    showProblem("Couldn't open settings from here. Open Goal Buddy directly.");
  }
});

/**
 * Hand off to the shell's screen-time controls.
 *
 * The control that calls this is only drawn when caps().focusSettings says the shell has somewhere
 * to send it, so reaching here and failing means the shell changed underneath a page that was
 * already open — which is exactly what a mid-session update does.
 */
const onOpenFocus = guard("focus", async () => {
  const { openFocus } = await import("./bridge.js");
  if (!openFocus()) {
    showProblem("Couldn't open screen-time settings from here.");
  }
});

/** Settings at Focus hours, from the Locked apps charts. */
const onOpenFocusHours = guard("focus hours", async () => {
  const { openFocusHours } = await import("./bridge.js");
  if (!openFocusHours()) {
    showProblem("Couldn't open Focus hours from here.");
  }
});

/**
 * Read the sensors and push, now.
 *
 * Two halves, and both are needed. The shell re-reads Health Connect and pushes to the room; this
 * page then has to pull what was pushed, because a reading taken on this very device still travels
 * out to the server and back before the card can show it. Doing only the first leaves somebody
 * watching an unchanged number for the fifteen seconds until the next poll and concluding, fairly,
 * that the button does nothing.
 */
const onSyncNow = guard("sync", async () => {
  if (ui.syncing) return;
  ui.syncing = true;
  paint();
  try {
    const { requestSync, openHealthApp } = await import("./bridge.js");
    const message = await requestSync();
    const sync = await import("./sync.js");
    await sync.flush();
    await refresh();
    // The shell's own words, including the figure it just read off the sensor — which is the only
    // thing that can settle whether a stale number is this app's fault or the watch's.
    // Offered beside the reading rather than instead of it, and offered whether or not the data
    // looks stale, because there is no threshold worth inventing here: the note says how old the
    // provider's last write is, and how long is too long is the reader's call on the day. What the
    // app must not do is imply that syncing again would help — this button is the only thing that
    // makes Samsung Health hand over anything new, and the sync we just ran cannot.
    const provider = caps().healthApp;
    if (message) {
      showNote(message, provider ? { label: "Open " + provider, onClick: openHealthApp } : null);
    } else showProblem("Couldn't reach the app's sync from here.");
  } finally {
    ui.syncing = false;
    paint();
  }
});

/** Today's session from the program this member follows. */
const onWorkout = guard("workout", async () => {
  if (demoBlocked()) return;
  const { programFor } = await import("./workout.js");
  const program = programFor(ctx.state, ctx.me);
  if (!program) return onChooseProgram();
  const { openWorkoutSheet } = await import("./ui/workoutsheet.js");
  // The Workouts habit, for the v2 hub's week and pace: the weekly sessions habit this person runs.
  const { METRIC } = await import("./schema.js");
  const { isTracking } = await import("./habits.js");
  const habit = [...ctx.state.habits.values()].find((h) => h.metric === METRIC.SESSIONS && isTracking(ctx.state, h, ctx.me, ctx.today)) || null;
  openWorkoutSheet(document.body, {
    state: ctx.state, program, me: ctx.me, today: ctx.today,
    onDone: () => refresh(),
    onChooseProgram,
    onHistory,
    v2: ui.v2,
    habit,
  });
});

/** Every workout, one by one — the log the hub's training block adds up, whole, from the hub. */
const onHistory = guard("history", async () => {
  const { openWorkoutHistory } = await import("./ui/workouthistory.js");
  openWorkoutHistory(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today,
    onExercise,
    onDone: () => {},
    v2: ui.v2,
  });
});

/**
 * One workout, as its own sheet. The second step of the walk from the Workouts landing: the
 * list there opens this, back returns there, and an exercise in it opens the third step.
 */
const onOpenWorkout = guard("workout detail", async (day, sessionId) => {
  const { openWorkoutHistory } = await import("./ui/workouthistory.js");
  openWorkoutHistory(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today,
    openAt: { day, sessionId }, standalone: true,
    onExercise,
    onDone: () => {},
    v2: ui.v2,
  });
});

/** One exercise over months — the third step. A row there opens the workout it came from. */
const onExercise = guard("exercise", async (exerciseId) => {
  const { openExerciseSheet } = await import("./ui/exercisesheet.js");
  openExerciseSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today, exerciseId,
    onOpenWorkout,
    onDone: () => {},
    v2: ui.v2,
  });
});

/** Pick which program to follow. Two to choose from, and the choice is one event. */
const onChooseProgram = guard("program", async () => {
  if (demoBlocked()) return;
  const { openProgramSheet } = await import("./ui/programsheet.js");
  openProgramSheet(document.body, {
    state: ctx.state, me: ctx.me,
    onDone: () => refresh(),
    v2: ui.v2,
  });
});

/** The rules of the game, on one screen, with the reader's own day as the worked example. */
const onScoring = guard("scoring", async () => {
  const { openScoringSheet } = await import("./ui/scoringsheet.js");
  openScoringSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today, onDone: () => {}, v2: ui.v2,
  });
});

/** One person's week, itemised: the days as bars and every habit as a count. */
const onWeekRow = guard("week", async (row) => {
  const { openWeekSheet } = await import("./ui/weeksheet.js");
  openWeekSheet(document.body, { row, ctx, onDone: () => {}, v2: ui.v2 });
});

/** The v2 Season sheet, from the Board's Season chip: standings, all time, the seasons, the schedule. */
const onSeasonSheet = guard("the season", async () => {
  const { openSeasonV2Sheet } = await import("./ui/seasonv2sheet.js");
  openSeasonV2Sheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today,
    onSeasons, onSchedule: isDemo ? null : onSchedule, onDone: () => {},
  });
});

/** Your level: where you stand, what the next one asks, and the titles. The v2 layer when v2 is on. */
const onLevel = guard("level", async () => {
  if (ui.v2) {
    const { openLevelV2Sheet } = await import("./ui/awardsv2sheet.js");
    openLevelV2Sheet(document.body, { state: ctx.state, me: ctx.me, today: ctx.today, onDone: () => {} });
    return;
  }
  const { openLevelSheet } = await import("./ui/levelsheet.js");
  openLevelSheet(document.body, { state: ctx.state, me: ctx.me, today: ctx.today, onDone: () => {} });
});

/** The awards case (v2): the medal held now, the four streak medals, each habit's own four. */
const onAwards = guard("awards", async () => {
  const { openAwardsSheet } = await import("./ui/awardsv2sheet.js");
  openAwardsSheet(document.body, { state: ctx.state, me: ctx.me, today: ctx.today, onDone: () => {} });
});

const AWARD_SEEN = (memberId) => "award-seen:" + memberId;
function awardsSeen(memberId) {
  try { return new Set(JSON.parse(localStorage.getItem(AWARD_SEEN(memberId)) || "[]")); } catch { return new Set(); }
}
function markAwardSeen(memberId, key) {
  try {
    const seen = [...awardsSeen(memberId), key].slice(-40);
    localStorage.setItem(AWARD_SEEN(memberId), JSON.stringify(seen));
  } catch { /* unavailable: it may show again, which is the lenient way to be wrong */ }
}

/**
 * The v2 moments: a level reached, then a streak medal won, each once, on the first paint after
 * the day that earned it closed. One at a time, and never over another sheet.
 */
async function celebrateV2() {
  if (!ctx || ctx.demo || document.querySelector(".sheet-layer")) return;
  const [{ lifetime }, { seenLevel, markSeen, levelUpDue }, { awards }, { dueAward, awardKey }, sheets] = await Promise.all([
    import("./levels.js"), import("./ui/levelsheet.js"), import("./awards.js"), import("./awardsv2.js"), import("./ui/awardsv2sheet.js"),
  ]);
  const life = lifetime(ctx.state, ctx.me, ctx.today);
  const from = seenLevel(ctx.me);
  if (levelUpDue(ctx.me, life.level)) {
    markSeen(ctx.me, life.level);
    sheets.openLevelMoment(document.body, { level: life.level, from, onDone: () => celebrateV2().catch(() => {}) });
    return;
  }
  const tier = dueAward(awards(ctx.state, ctx.me, ctx.today).major, ctx.today, awardsSeen(ctx.me));
  if (!tier) return;
  markAwardSeen(ctx.me, awardKey(tier));
  sheets.openAwardMoment(document.body, { tier, onSeeAll: () => onAwards(), onDone: () => {} });
}

/**
 * A level reached overnight is celebrated on the first paint that sees it — once, and never over
 * another sheet, which would be a fanfare behind a form.
 *
 * Never headless. A background read of the engine shares this page's localStorage, so if it
 * marked the level as seen, the person would open the app to nothing — after a notification
 * that promised them a celebration.
 */
async function celebrateLevelUp() {
  if (!ctx || ctx.demo || onboarding || caps().headless || document.querySelector(".sheet-layer")) return;
  if (ui.v2) {
    try { await celebrateV2(); } catch (err) { console.warn("[moment]", err); }
    return;
  }
  try {
    const [{ lifetime }, { levelUpDue, openLevelSheet }] = await Promise.all([
      import("./levels.js"), import("./ui/levelsheet.js"),
    ]);
    const life = lifetime(ctx.state, ctx.me, ctx.today);
    if (!levelUpDue(ctx.me, life.level)) return;
    openLevelSheet(document.body, { state: ctx.state, me: ctx.me, today: ctx.today, celebrate: true, onDone: () => {} });
  } catch (err) {
    console.warn("[level]", err);
  }
}

/**
 * The shell asked for the level celebration — somebody tapped the notification.
 *
 * The ask can arrive before the page has state (a cold start from the shade), so it is kept
 * until the first refresh, which calls back here. Shown even if the first paint already
 * celebrated it: the notification promised a celebration and a tap on it must produce one, not
 * a screen that already moved on. Idempotent while a level sheet is open.
 */
let levelAsked = false;

/** A screen Pause's Settings asked the page to open ("group" or "invite"), kept until it can. */
let pageAsked = null;
function openAskedPage() {
  if (!pageAsked || !ctx || onboarding || caps().headless) return;
  // The group is in Settings now, so with that already open there is nothing more to open.
  if (pageAsked === "group" && settingsScreen) { pageAsked = null; return; }
  if (document.querySelector(".sheet-layer")) return; // something is open; try on the next refresh
  const what = pageAsked;
  pageAsked = null;
  if (what === "group") onOpenHabits();
  else if (what === "invite") onInvite();
}
async function showLevelIfAsked() {
  if (!levelAsked || !ctx || onboarding || caps().headless) return;
  if (document.querySelector(".sheet-layer .lv")) { levelAsked = false; return; }
  if (document.querySelector(".sheet-layer")) return; // another sheet is up; try again next paint
  levelAsked = false;
  try {
    if (ui.v2) {
      const [{ lifetime }, { markSeen }, { openLevelMoment }] = await Promise.all([
        import("./levels.js"), import("./ui/levelsheet.js"), import("./ui/awardsv2sheet.js"),
      ]);
      const level = lifetime(ctx.state, ctx.me, ctx.today).level;
      markSeen(ctx.me, level);
      openLevelMoment(document.body, { level, from: level - 1, onDone: () => {} });
      return;
    }
    const { openLevelSheet } = await import("./ui/levelsheet.js");
    openLevelSheet(document.body, { state: ctx.state, me: ctx.me, today: ctx.today, celebrate: true, onDone: () => {} });
  } catch (err) {
    console.warn("[level]", err);
  }
}

/** Fold one member id into another — the same person on two ids. See mergeMember. */
const onMergeMember = guard("merge member", async (fromId, intoId) => {
  if (demoBlocked()) return;
  const { mergeMember } = await import("./store.js");
  if (await mergeMember(fromId, intoId)) await refresh();
});

/** Type a number in — the only way half these habits ever get a value. */
async function onLog(habitOrId) {
  if (demoBlocked()) return;
  // An id as well as a habit. The habit sheet's Log button handed over habit.habitId, and the log
  // sheet read .metric off a string: an unhandled rejection, so the button simply did nothing.
  const habit = typeof habitOrId === "string" ? ctx.state.habits.get(habitOrId) : habitOrId;
  if (!habit) return;
  const { openLogSheet } = await import("./ui/logsheet.js");
  // Mounted on <body>, not on the app root. A sync landing mid-entry repaints the root, and
  // anything living inside it would vanish with the number half typed.
  openLogSheet(document.body, {
    state: ctx.state, habit, me: ctx.me, today: ctx.today,
    onSaved: () => refresh(),
    v2: ui.v2, now: Date.now(),
  });
}

/**
 * Everything that is not Today or Board is a sheet now.
 *
 * These were full-screen takeovers that owned the root and hid the tab bar, which is workable in a
 * browser and wrong inside a native shell: the shell's bar stays on screen regardless, so a web
 * screen that assumed it had the whole window left the app looking like two apps arguing over one
 * viewport.
 *
 * They mount on <body> rather than the app root, because a sync landing mid-edit repaints the root
 * and would take the form with it — the bug already found and fixed once in the log sheet.
 */
async function showGoals(firstRun = false, focus = null) {
  const [{ getState, identity }, { openGoalsSheet }] = await Promise.all([
    import("./store.js"), import("./ui/goals.js"),
  ]);
  const state = await getState();
  // Nothing to set targets for yet. The dashboard's own empty state offers the same thing, so a
  // slow first pull is not a dead end.
  if (!state.habits.size) return refresh();
  const { memberId } = await identity();
  openGoalsSheet(document.body, {
    state, me: memberId, firstRun, focus,
    // Given so the focused panel can offer "Edit the shared habit →" — the demoted, group-affecting
    // way in that a habit tap used to land on directly.
    onEditHabit,
    onDone: () => refresh(),
    v2: ui.v2,
  });
}

// `focus` is a habitId when the person tapped one habit (its personal panel), or absent for the
// whole "your goals" list. Guarded because some callers wire it straight to an onclick.
function onEditGoals(focus = null) {
  if (demoBlocked()) return;
  showGoals(false, typeof focus === "string" ? focus : null);
}

async function onEditHabit(habitId) {
  if (demoBlocked()) return;
  const { openEditorSheet } = await import("./ui/editor.js");
  openEditorSheet(document.body, {
    state: ctx.state,
    me: ctx.me,
    today: ctx.today,
    habitId: habitId || null, // null means new
    onDone: () => refresh(),
    v2: ui.v2,
  });
}

/** The one Settings screen while it is open, so new values reach it: a sync, a save, the phone. */
let settingsScreen = null;
let settingsOpening = false;

function settingsData() {
  return {
    state: ctx.state, me: ctx.me, today: ctx.today, caps: caps(),
    phone: shellToday().phoneSettings, pause: shellToday().pause,
    account: accountState,
  };
}

function updateSettings() {
  if (!settingsScreen || !ctx) return;
  // This runs at the end of every repaint, so Settings going wrong must never take the app with it.
  try { settingsScreen.update(settingsData()); } catch (err) { console.warn("[settings]", err); }
}

/** One page of the phone's own settings, opened over this screen. */
const onPhoneSetting = guard("phone settings", async (page) => {
  const { openPhoneSetting } = await import("./bridge.js");
  if (!openPhoneSetting(page)) showProblem("Couldn't open that from here. Open Goal Buddy directly.");
});

/**
 * v2: one Settings screen for the group, this phone and the app. It opens in the demo too, where
 * each change inside it is refused on its own, the same as anywhere else.
 */
async function openSettingsScreen() {
  if (!ctx || settingsScreen || settingsOpening) return;
  settingsOpening = true;
  try {
    const { openSettingsSheet } = await import("./ui/settingssheet.js");
    settingsScreen = openSettingsSheet(document.body, {
      data: settingsData(),
      actions: {
        goals: onEditGoals, invite: onInvite, merge: onMergeMember,
        travel: onTravel, seasons: onSeasons, scoring: onScoring,
        screens: () => onToggleV2(false), me: () => onTab("me"), phone: onPhoneSetting, account: onAccount,
      },
      onClosed: () => { settingsScreen = null; refresh(); },
    });
  } finally {
    settingsOpening = false;
  }
}

/** The menu: the v2 Settings screen, or the current screens' habit list and goals. */
const onOpenHabits = guard("menu", async () => {
  if (ui.v2) { await openSettingsScreen(); return; }
  if (demoBlocked()) return;
  const { openHabitsSheet } = await import("./ui/habitsheet.js");
  openHabitsSheet(document.body, {
    state: ctx.state,
    me: ctx.me,
    today: ctx.today,
    embedded: caps().embedded,
    onEditHabit,
    onEditGoals,
    onOpenSettings,
    onInvite,
    onMergeMember,
    v2On: ui.v2,
    onToggleV2,
    // Inside Pause the shell draws the tabs, and Me is not one of them until 7.9.
    onOpenMe: ui.v2 && caps().embedded && !caps().meTab ? () => onTab("me") : null,
    onClosed: () => refresh(),
  });
});

/** Switch the v2 Today on or off on this device. A view preference: nothing reaches the log. */
function onToggleV2(on) {
  ui.v2 = !!on;
  ui.reordering = false;
  try { localStorage.setItem(V2_KEY, ui.v2 ? "1" : "0"); } catch { /* this session only */ }
  paint();
  // The shell's third tab follows this switch (Insights, or Me), so it hears about it now.
  if (ctx && !ctx.demo) tellShellSummary(ctx.state, ctx.me);
}

/** The v2 Board's layer for one other person: you against them, habit by habit. */
const onVersus = guard("the comparison", async (memberId) => {
  const { openVersusSheet } = await import("./ui/versussheet.js");
  openVersusSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today, memberId,
    // Shown in the demo too, where pressing it says it is example data (onCheer is demo-guarded).
    onWeekRow, onCheer, onDone: () => {},
  });
});

/** Cheer somebody for one thing on one day. Social only; it reaches them on their next sync. */
const onCheer = guard("the cheer", async (to, day, about) => {
  if (demoBlocked()) return;
  const { cheer } = await import("./store.js");
  await cheer(to, day, about);
  await refresh();
});

/** Nudge somebody about what is still open for them today. One per pair per day. */
const onNudge = guard("the nudge", async (to, habitIds) => {
  if (demoBlocked()) return;
  const { nudge } = await import("./store.js");
  await nudge(to, ctx.today, habitIds || []);
  await refresh();
});

/** The v2 score sheet: why today's number is what it is, one meter per habit. */
const onScoreSheet = guard("the score", async () => {
  const { openScoreSheet } = await import("./ui/scoresheet.js");
  openScoreSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today, now: Date.now(),
    onLog: ctx.demo ? null : onLog, onScoring, onDone: () => {},
  });
});

/** One habit, a layer deeper: the run, the window, and what happened in each period of it. */
const onHabitDetail = guard("habit detail", async (habitId) => {
  const habit = ctx.state.habits.get(habitId);
  if (!habit) return;
  const { openHabitDetail } = await import("./ui/habitdetail.js");
  openHabitDetail(document.body, {
    state: ctx.state, habit, me: ctx.me, today: ctx.today,
    onLog, onEdit: onEditHabit, onGoals: onEditGoals,
    // The Workouts habit's detail carries the program: today's session, and the log under a button.
    onWorkout: isDemo ? null : onWorkout, onChooseProgram: isDemo ? null : onChooseProgram, onHistory,
    onOpenWorkout,
    // The v2 layer, with the phone's own minutes for the screen-time habit (local, never logged).
    v2: ui.v2, phoneToday: shellToday().phoneToday, phoneHistory: shellToday().phoneHistory, now: Date.now(),
    onOpenFocus: caps().focusSettings && !isDemo ? onOpenFocus : null,
    onOpenFocusHours: caps().focusHoursLink && !isDemo ? onOpenFocusHours : null,
    onDone: () => refresh(),
  });
});

/** Days off. Booked ahead, never backwards — see travelsheet.js. */
const onTravel = guard("travel", async () => {
  if (demoBlocked()) return;
  const { openTravelSheet } = await import("./ui/travelsheet.js");
  openTravelSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today,
    onDone: () => refresh(),
    v2: ui.v2,
  });
});

/**
 * The code to hand somebody so they can join.
 *
 * Its own screen rather than a line on the onboarding one, because inviting is something you do
 * whenever somebody new turns up — and the only code that stayed findable afterwards was the setup
 * code, which is the one that must never be sent.
 */
const onInvite = guard("invite", async () => {
  if (demoBlocked()) return;
  const { openInviteSheet } = await import("./ui/invitesheet.js");
  const { identity } = await import("./store.js");
  const { code } = await identity();
  openInviteSheet(document.body, { groupCode: code, onClosed: () => refresh(), v2: ui.v2 });
});

/**
 * Every season the group has run, how they run, and the way to change that.
 *
 * Not demo-blocked: it writes nothing. The demo can read its own seasons, and the schedule
 * button inside it is refused on its own terms.
 */
const onSeasons = guard("seasons", async () => {
  const { openSeasonsSheet } = await import("./ui/seasonssheet.js");
  openSeasonsSheet(document.body, {
    state: ctx.state, me: ctx.me, today: ctx.today,
    onSchedule,
    onDone: () => refresh(),
    v2: ui.v2,
  });
});

/**
 * Put seasons on a schedule: a new one on the same day every month, on its own.
 *
 * Offered first, because the alternative — remembering to press a button on the right morning —
 * is the thing that left the board on "Season over". The sheet still offers starting one by hand,
 * which falls through to the old form below.
 */
const onSchedule = guard("schedule", async () => {
  if (demoBlocked()) return;
  const [{ scheduleSheet }, { scheduleSeasons }, { seasonProgress, seasonSchedule }, { addDays }] =
    await Promise.all([
      import("./ui/schedulesheet.js"), import("./store.js"), import("./season.js"), import("./habits.js"),
    ]);

  const where = seasonProgress(ctx.state, ctx.today);
  const rule = seasonSchedule(ctx.state);
  // The day after the running season ends, when it has an end still ahead — the natural first day
  // for a group that wants to finish what it is playing.
  const running = !!(where && where.end && !where.ended);
  const after = running ? addDays(where.end, 1) : null;
  const chosen = await scheduleSheet(document.body, {
    today: ctx.today, after, every: rule ? rule.every : null, running, v2: ui.v2,
  });
  if (!chosen) return;
  if (chosen.byHand) { await onNewSeason(); return; }

  await scheduleSeasons(chosen.from, chosen.day);
  await refresh();
});

/**
 * Draw a line under the standings, by hand.
 *
 * Starts on the next Monday rather than today, because a season that begins mid-week opens with a
 * week half of which was played under the old one — and the first thing anybody would ask about
 * the new table is why week one looks odd.
 *
 * Says plainly what survives. "Reset" is a word people have learned to read as "lose everything",
 * and the whole point of this is that it only clears the scoreboard.
 */
const onNewSeason = guard("season", async () => {
  if (demoBlocked()) return;
  const [{ seasonSheet }, { startNewSeason }, { periodStart, isoWeekKey, addDays }, { seasonTally }] =
    await Promise.all([
      import("./ui/seasonsheet.js"), import("./store.js"), import("./habits.js"),
      import("./season.js"),
    ]);

  // The next week boundary — which is TODAY when today is already a Monday.
  //
  // This was `+ 7` unconditionally, so somebody starting a season on a Monday was offered the
  // Monday after it: the option that says "week one starts clean" meant "nothing happens for a
  // week". It is the default in the sheet, so it is the one most likely to be taken, and it is
  // exactly the day somebody sets up a season on.
  const thisMonday = periodStart(isoWeekKey(ctx.today), "week");
  const monday = thisMonday === ctx.today ? thisMonday : addDays(thisMonday, 7);
  const { weeks } = seasonTally(ctx.state, [...ctx.state.members.keys()], ctx.today);

  const chosen = await seasonSheet(document.body, { monday, today: ctx.today, weeks, v2: ui.v2 });
  if (!chosen) return;

  await startNewSeason(chosen.from, chosen.weeks);
  await refresh();
});

/** Which slice of the board is showing. Kept in `ui` so it survives a sync repaint. */
function onBoardCategory(category) {
  ui.boardCategory = category;
  paint();
}

/**
 * Which of the board's three views is showing: this week, all time, or the case.
 *
 * A string rather than the boolean it replaced, because there are three now — and a second boolean
 * is how a two-way switch quietly becomes a state machine nobody meant to write. Kept in `ui` so a
 * sync repaint does not bounce somebody back to the week.
 */
function onBoardView(view) {
  ui.boardView = view;
  paint();
}

/**
 * Show [tab]. The tabs share one page, so a different one would open wherever the last had been
 * scrolled to: it starts at its top instead. Naming the tab already on screen leaves it where it is.
 */
function showTab(tab) {
  const changed = tab !== ui.tab;
  ui.tab = tab;
  paint();
  if (changed) window.scrollTo(0, 0);
}

function onTab(tab) {
  const url = new URL(location.href);
  url.searchParams.set("tab", tab);
  history.replaceState(null, "", url); // survives a reload without stacking history entries
  showTab(tab);
}


async function onStart() {
  ctx = null;
  await showOnboard();
}

/**
 * The bridge between the symptom and the diagnosis.
 *
 * The symptom is seen here — a row on the board with nothing in it — and the cause is always on
 * somebody's phone. When that phone is THIS one and Pause is hosting us, the shell now has a real
 * answer to the question, worked out from whether Android has actually been running the sync
 * rather than guessed at. Sending someone to it beats repeating a list of things it might be.
 *
 * For anybody else's row there is nothing to open, so the advice stays advice. It no longer says
 * "watch", which was a guess that a screen-time habit makes plainly wrong.
 */
function onFixSync(row) {
  if (row.memberId === ctx?.me && caps().embedded) {
    onPhoneSetting("health");
    return;
  }
  const who = row.memberId === ctx?.me ? "Your" : (row.name || "Their") + "'s";
  showProblem(
    who + " phone hasn't reported this week. "
    + "On that phone, in Goal Buddy: open Settings, then Health and sync, and read what it says. "
    + "It is usually battery optimisation putting the app to sleep — on Samsung, check "
    + "Settings \u2192 Battery \u2192 Background usage limits and make sure Goal Buddy is not sleeping.",
  );
}

/**
 * Keep what is on screen true, without being asked.
 *
 * ---- The two ways a screen goes stale ----
 *
 * `ctx.today` is worked out once, when the state is loaded. Leave the app open past the day
 * boundary — which people do, because the boundary is four in the morning and the last thing many
 * of them check is the vape count — and every card, the streak line and the time-left note all go
 * on describing yesterday. Nothing looks broken. It is just quietly wrong, which is worse.
 *
 * The other is arriving with numbers that were fetched hours ago: opening the app is exactly the
 * moment somebody looks at their step count, and it is the moment least likely to be covered by a
 * background job Android may not be running at all.
 *
 * So: re-derive on the way back in, and hold a timer to the next boundary while the app is open.
 * Both end in the same `refresh()`, which is cheap — a replay of the local log, no network.
 */
function watchTheClock() {
  let timer = null;

  function schedule() {
    clearTimeout(timer);
    if (!ctx) return;
    const ms = msUntilDayChange(ctx.state);
    // Recomputed after every fire rather than repeated, so a clock change, a flight or the end of
    // daylight saving is absorbed instead of accumulating.
    timer = setTimeout(tick, Math.min(ms, MAX_TIMER_MS));
  }

  // The wake is cheap on purpose. A long timer is not honoured reliably, so this one re-arms every
  // half hour — and a full replay of the log on each of those, for an app somebody left open, is a
  // cost with nothing to show for it. Comparing two day strings is not.
  function tick() {
    if (!ctx) return;
    // Not in the demo. Its state is generated, not stored, so refresh() finds no group and shows
    // onboarding over it — which is how "look around with example data" ended at midnight, and at
    // every foreground, on a screen asking you to start a group.
    if (isDemo) return;
    if (todayKey(ctx.state) !== ctx.today) refresh().catch(() => {});
    else schedule();
  }

  function catchUp() {
    // Cheap enough to run unconditionally: it is a replay of a log already in memory. Guarded only
    // against running before the first load has finished — and against the demo, for the reason
    // above; onData has carried the same guard all along.
    if (ctx && !isDemo) refresh().catch(() => {});
  }

  onAppResume(catchUp);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") catchUp();
  });

  return { schedule };
}

/** A setTimeout longer than this is not reliably honoured, so the timer wakes and re-arms. */
const MAX_TIMER_MS = 30 * 60 * 1000;

/** Milliseconds until the habit day rolls over, by the group's timezone and start hour. */
function msUntilDayChange(state) {
  const now = Date.now();
  const today = todayKey(state);
  // Walk forward in coarse steps and then refine, rather than doing timezone arithmetic by hand:
  // the boundary is a wall-clock hour in a named zone, and reconstructing that from an offset is
  // exactly the sum that breaks twice a year.
  let lo = 0;
  let hi = 26 * 60 * 60 * 1000;
  const changedBy = (ms) => dayKeyAt(state, now + ms) !== today;
  if (!changedBy(hi)) return hi;
  while (hi - lo > 30_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (changedBy(mid)) hi = mid; else lo = mid;
  }
  return Math.max(30_000, hi);
}

const clock = watchTheClock();

async function refresh() {
  // The demo is generated, not stored, so there is nothing to reload: repaint and stop. Without
  // this, closing a habit sheet in the demo read the real (empty) store and dropped the reader
  // onto onboarding mid-tour.
  if (isDemo) { paint(); return; }
  const { getState, identity } = await import("./store.js");
  const { db } = await import("./db.js");
  const { memberId, code } = await identity();
  if (!code) { await showOnboard(); return; }
  if (onboarding) return; // the share screen is still being read; do not paint over it

  const state = await getState();
  ctx = { state, events: await db.allEvents(), me: memberId, today: todayKey(state), demo: false };
  paint();
  if (budgetWaiting != null) {
    const minutes = budgetWaiting;
    budgetWaiting = null;
    saveBudget(minutes).catch((err) => console.warn("[budget]", err));
  }
  clock.schedule();
  tellShell(state, memberId, code);
  tellShellSummary(state, memberId);
  if (levelAsked) showLevelIfAsked();
  else if (pageAsked) openAskedPage();
  else celebrateLevelUp();
}

let lastSummary = "";

/**
 * Keep the shell's copy of today's answers current.
 *
 * Sent on every refresh rather than on a timer: the shell's Home and Insights are native and open
 * without this app running at all, so the last thing it was told has to be the truth as of the
 * last time anybody looked. Guarded by a signature, because a repaint is not news.
 */
/**
 * Pause's settings set a new daily budget. It is the Locked apps goal, so it is saved as one —
 * carrying the reminder and sharing choices of the last goal (budget.js) — and the refresh sends
 * the shell a summary with the new number. Nothing in the demo, and nothing without the habit.
 */
let budgetWaiting = null;
async function saveBudget(minutes) {
  // The shell hands a budget over as soon as the page can hear, which can be before the group has
  // loaded. Held until the first refresh has a state to write it against.
  if (!ctx) { budgetWaiting = minutes; return; }
  if (ctx.demo) return;
  const [{ budgetGoal }, { setGoals }] = await Promise.all([import("./budget.js"), import("./store.js")]);
  const entry = budgetGoal(ctx.state, ctx.me, ctx.today, minutes);
  if (!entry) return;
  await setGoals([entry]);
  await refresh();
}

async function tellShellSummary(state, memberId) {
  if (!isNative()) return;
  try {
    const [{ buildSummary, summarySignature }, { setSummary }] = await Promise.all([
      import("./summary.js"), import("./bridge.js"),
    ]);
    // Whether this page is showing the v2 screens, so the shell can make its third tab Me.
    const summary = { ...buildSummary(state, memberId, todayKey(state)), v2: !!ui.v2 };
    const signature = summarySignature(summary);
    if (signature === lastSummary) return;
    lastSummary = signature;
    setSummary(summary);
  } catch (err) {
    // Never let a display nicety take the dashboard down with it.
    console.warn("[summary]", err);
  }
}

let lastShellConfig = "";

/**
 * Keep the shell's copy of the habit list current.
 *
 * The shell reports screen time on a thirty-minute schedule with no WebView open, which means it
 * needs to know a screen-time habit exists WITHOUT anybody visiting a settings screen to tell it.
 * Until this, it learned the list only when its own settings sheet was opened: you could add the
 * habit here, watch it appear on the board, and it would never once be reported.
 *
 * Sent on every refresh rather than on save, because habits also arrive by sync — somebody else
 * adding one on their phone has to reach this phone's worker too, and there is no save on this
 * device for that. It is a cheap local write, and the signature check keeps it to genuine changes.
 */
/**
 * When this phone should nudge ME about a habit.
 *
 * Reminders used to live on the habit itself, which every device replays — so the group shared one
 * alarm clock. Setting yours for six in the morning set everybody's, silently, and the last person
 * to open the editor won. They live on the per-member goal now.
 *
 * The habit is still read as a fallback, and has to be: every reminder set before this change is
 * sitting on a habit_def row in a log that is append-only and replayed by three phones. Dropping
 * to null would switch off every reminder anybody had, at once, on an upgrade. It resolves to the
 * personal one the moment that person touches the control.
 */
function reminderFor(state, memberId, habit) {
  // A daily habit never carries one. The shell already raises a single evening prompt covering
  // everything daily — "go and update your day" — and an alarm per habit on top of it is six
  // notifications a night for six habits, which is how somebody ends up silencing the channel.
  //
  // Suppressed here rather than only hidden in the UI, because reminders set on daily habits by
  // the old editor are sitting in the log and would otherwise keep firing beside the 8pm one.
  if (habit.period === PERIOD.DAY) return { remindAt: null, remindDays: [] };

  const goal = latestGoal(state, habit.habitId, memberId);
  // undefined, not null: nobody has answered yet. null is somebody answering "no reminder", and it
  // has to beat the fallback or switching one off would re-inherit the group's old time.
  if (goal && goal.remindAt !== undefined) {
    return { remindAt: goal.remindAt, remindDays: goal.remindDays || [] };
  }
  return { remindAt: habit.remindAt ?? null, remindDays: habit.remindDays || [] };
}

/**
 * The instant reminders should start again, or 0.
 *
 * Travel turns notifications off, and the shell must not be the thing that decides that — it would
 * need to know what an exemption is, and the whole seam between these two halves is that the web
 * owns verdicts. So this is a verdict, expressed as a time: the start of the first day that is not
 * exempt.
 *
 * Sent as an instant rather than a date because the shell's alarm arithmetic is in milliseconds,
 * and a date would make it re-derive a day boundary the engine has already worked out.
 */
function quietUntil(state, memberId, today) {
  const away = travelPeriod(state, memberId, today);
  if (!away) return 0;
  const habit = groupDayHabit(state);
  const tz = (habit && habit.tz) || HABIT_DEFAULTS.tz;
  const startHour = habit ? habit.dayStartHour : HABIT_DEFAULTS.dayStartHour;
  // The morning after the last day away. dayStartHour is the app's midnight, so a 4am day start
  // means reminders resume at 4am rather than at a calendar midnight nothing else uses.
  return Date.parse(addDays(away.to, 1) + "T00:00:00Z") + startHour * 3600_000
    - tzOffsetMs(tz, away.to);
}

/** How far the pinned zone is ahead of UTC on a given day, so a day key can become an instant. */
function tzOffsetMs(tz, day) {
  const probe = new Date(day + "T12:00:00Z");
  const local = new Date(probe.toLocaleString("en-US", { timeZone: tz }));
  const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  return local.getTime() - utc.getTime();
}

function tellShell(state, memberId, code) {
  if (!isNative()) return;
  const habits = [...state.habits.values()].map((h) => ({
    habitId: h.habitId, metric: h.metric, tz: h.tz, dayStartHour: h.dayStartHour,
    name: h.name || "", days: h.days || [], period: h.period,
    ...reminderFor(state, memberId, h),
  }));
  const quiet = quietUntil(state, memberId, ctx.today);
  // The timed workouts the phone should read the watch for — see vitals.js.
  const workouts = windowsToRead(workoutLog(state, memberId, ctx.today), ctx.today, addDays, MAX_BACKFILL_DAYS);
  const signature = code + "|" + memberId + "|" + quiet + "|" + JSON.stringify(habits) + "|" + JSON.stringify(workouts);
  if (signature === lastShellConfig) return;
  lastShellConfig = signature;
  setSyncConfig({
    groupCode: code, memberId, supabaseUrl: SUPABASE_URL, supabaseKey: SUPABASE_ANON_KEY, habits,
    quietUntil: quiet, workouts,
  });
}

// ---- Google sign-in ----------------------------------------------------------------------------
//
// Off until config.js says so, and off inside Pause until the shell can sign in with Google itself
// (Google will not run its sign-in in an embedded WebView). Where it is off nothing below runs, and
// no screen mentions it. See account.js for the decisions and signin.js for the doing.

const googleOn = () => signInAvailable({ enabled: GOOGLE_SIGN_IN, embedded: caps().embedded, nativeGoogle: caps().nativeGoogle });

let signer = null;
let signerFor = "";
async function signIn() {
  // How to sign in depends on whether this is Pause, and the shell can say so after the page has
  // started (a slow phone announces late). One built before that would take this view to Google, which
  // refuses to run in it, so it is built again when the answer changes rather than kept.
  const route = caps().embedded ? "pause" : "browser";
  if (!signer || signerFor !== route) {
    const { browserSignIn } = await import("./signin.js");
    // Inside Pause the sign-in opens in the phone's browser and comes back to the app by its own link.
    signer = await browserSignIn({ native: route === "pause" ? { open: openSignIn, redirectTo: NATIVE_REDIRECT } : null });
    signerFor = route;
  }
  return signer;
}

/** What Settings and onboarding show about the account: { available, signedIn, email }. */
let accountState = { available: false, signedIn: false, email: "" };
async function refreshAccountState() {
  if (isDemo || !googleOn()) { accountState = { available: false, signedIn: false, email: "" }; return accountState; }
  const status = await (await signIn()).status();
  // Read before `available` turns true, so a phone that has put the line off never sees it for the
  // length of one first paint.
  if (!inviteLoaded) { inviteLoaded = true; inviteAsked = askedFrom(await storedAsked()); }
  accountState = { available: true, signedIn: status.signedIn, email: status.email };
  return accountState;
}

// ---- asking people to sign in ----
//
// Today carries one quiet line that asks, and account.js decides when (see inviteToSignIn). What
// this phone has answered is kept on this phone, like the sign-in itself: a reinstall asks again,
// which is the moment it is most worth asking.

const INVITE_KEY = "signInAsked";
let inviteAsked = { count: 0, last: 0 };
let inviteLoaded = false;

async function storedAsked() {
  const { db } = await import("./db.js");
  return db.getMeta(INVITE_KEY, null);
}

async function keepAsked(next) {
  inviteAsked = next;
  const { db } = await import("./db.js");
  await db.setMeta(INVITE_KEY, next);
}

/** What the v2 Today needs to draw the line, or null while there should not be one. */
function signInInviteForToday() {
  if (!ctx || ctx.demo || !ui.v2) return null;
  const ask = inviteToSignIn({
    available: accountState.available, signedIn: accountState.signedIn, asked: inviteAsked, now: Date.now(),
  });
  return ask ? { onOpen: onAccount, onLater: onInviteLater } : null;
}

/** "Not now": the line goes, and comes back in a few days, up to a point. */
const onInviteLater = guard("the sign-in line", async () => {
  await keepAsked(askedAfterLater(inviteAsked, Date.now()));
  paint();
});

/** What to say about a sign-in that has finished, in the colour that fits how it went. */
function tellOutcome(outcome) {
  const text = outcomeNote(outcome);
  if (!text) return;
  const bad = ["error", "taken", "expired", "other-room"].includes(outcome.kind);
  if (bad) showProblem(text); else showNote(text);
}

/**
 * The page has just loaded: is this somebody coming back from Google? Runs before anything is
 * drawn, because a restored identity changes whether there is a group to show at all. The check on
 * the address is only to avoid opening storage on every ordinary load.
 */
async function finishSignIn() {
  if (isDemo || !googleOn()) return;
  if (!/[?&#](code|error)=/.test(location.search + location.hash)) return;
  try {
    const outcome = await (await signIn()).finish(location.search, location.hash);
    if (!outcome) return;
    // Taken out of the address so a refresh does not try the same one-time code again.
    history.replaceState(null, "", cleanedAddress(location.pathname, location.search, location.hash));
    if (changedIdentity(outcome)) lastShellConfig = "";
    tellOutcome(outcome);
  } catch (err) {
    console.warn("[sign-in]", err);
    showProblem("Couldn't finish signing in. " + (err && err.message ? err.message : err));
  }
}

/**
 * Pause's browser has come back from Google with `?code=…` (or `?error=…`): finish the sign-in this
 * page started. Held until boot is done, because the shell hands over its own idea of who this phone
 * is during boot and a sign-in that landed first would be overwritten by it.
 */
let bootDone = false;
let returnedSearch = null;
async function finishNativeSignIn(search) {
  if (isDemo || !googleOn()) return;
  try {
    const s = await signIn();
    const outcome = await s.finish(search, "");
    if (!outcome) return;
    if (changedIdentity(outcome)) {
      // The shell keeps its own copy of who this phone is and wins over this page at every start, so
      // it has to be told, or the next launch would quietly undo what was just done.
      const { identity } = await import("./store.js");
      const me = await identity();
      setIdentity({ code: me.code, memberId: me.memberId, name: me.name });
      lastShellConfig = "";
    }
    await refreshAccountState();
    paint();
    tellOutcome(outcome);
    if (changedIdentity(outcome)) { await refresh(); await startSync(); }
    updateSettings();
  } catch (err) {
    console.warn("[sign-in]", err);
    showProblem("Couldn't finish signing in. " + (err && err.message ? err.message : err));
  }
}

/**
 * The shell can announce itself after the page has asked what this phone can do (a slow phone, a cold
 * start), and what it can do is part of what it says: open Google in the browser, or nothing at all.
 * Asked once at start-up, the answer stayed wrong for the whole session: no sign-in line and no Google
 * row in Settings on a Pause that could use them, and both on one too old to, where Google refuses to
 * run. So when an announcement changes the answer, it is asked again.
 */
async function reconsiderAccount() {
  if (isDemo || !bootDone || accountState.available === googleOn()) return;
  await refreshAccountState();
  if (accountState.available) await linkQuietly();
  paint();
  updateSettings();
}

/**
 * A phone that is signed in and in a group, but not yet linked, gets linked. Quiet: this can only
 * ever remember who somebody is, never move a phone to somebody else, so it needs no question.
 */
async function linkQuietly() {
  if (isDemo || !googleOn()) return;
  try {
    const s = await signIn();
    if (!(await s.status()).signedIn) return;
    const outcome = await s.ensureLinked();
    // Said once, when it first goes wrong, rather than on every start of the app.
    if (outcome.kind === "taken") tellOutcome(outcome);
    await refreshAccountState();
  } catch (err) {
    console.warn("[sign-in]", err);
  }
}

/** What onboarding needs to draw its Google buttons, or null where there are none. */
async function googleOffer() {
  if (!googleOn()) return null;
  const state = await refreshAccountState();
  const s = await signIn();
  return { ...state, start: guard("sign-in", () => s.start()) };
}

const onAccount = guard("account", async () => {
  if (demoBlocked()) return;
  const s = await signIn();
  const status = await s.status();
  const { openAccountSheet } = await import("./ui/accountsheet.js");
  openAccountSheet(document.body, {
    status, v2: ui.v2, browser: caps().embedded,
    onSignIn: guard("sign-in", () => s.start()),
    onSignOut: guard("sign-out", async () => {
      await s.signOut();
      // Done on purpose, so the line does not turn up again the next morning.
      await keepAsked(askedAfterSignOut(Date.now()));
      await refreshAccountState();
      paint();
      updateSettings();
      showNote("Signed out on this phone.");
    }),
  });
});

async function showOnboard() {
  const { renderOnboard } = await import("./ui/onboard.js");
  const { decodeInvite } = await import("./setup-code.js");
  onboarding = true;
  // decodeInvite returns null for anything malformed — a stale, truncated or tampered link falls
  // back to the ordinary welcome screen rather than throwing.
  const invite = inviteParam ? decodeInvite(inviteParam) : null;
  renderOnboard(root, {
    initialJoinCode: invite ? invite.code : undefined,
    google: await googleOffer(),
    onComplete: async (opts = {}) => {
      if (opts.bindAfterSync) { bindOnNextSync = true; pendingGoals = true; }
      // Sync starts while the share screen is still up, so the group exists on the server by the
      // time anyone acts on the code — but the screen stays put until they say they are done.
      await startSync();
      // A signed-in person who has just started or joined a group is somebody now: link them.
      await linkQuietly();
      if (!opts.done) return;
      onboarding = false;
      // A joiner picks their habits and targets next. By the time they have read the two codes the
      // first pull has almost always landed, so the list is there to choose from.
      await refresh();
      // Dashboard first, then the sheet over it — a sheet floating over nothing reads as an error.
      if (pendingGoals) { pendingGoals = false; await showGoals(true); }
    },
  });
}

/** Wire up the cloud once. Safe to call again — re-pointing at a room is all that repeats. */
async function startSync() {
  const { cloudConfigured } = await import("./config.js");
  if (!cloudConfigured()) return;

  const [{ makeSupabaseAdapter }, sync, store] = await Promise.all([
    import("./sync-adapter.js"), import("./sync.js"), import("./store.js"),
  ]);

  if (!syncStarted) {
    sync.onStatus((s) => { ui.sync = s; paint(); });
    sync.setOnData(async () => {
      if (bindOnNextSync) {
        bindOnNextSync = false;
        await store.ensureBindings(); // now the room's habits are here, declare how I feed them
      }
      await refresh();
    });
    sync.startSyncTriggers();
    syncStarted = true;
  }
  sync.configureCloud(makeSupabaseAdapter(), await store.currentCode());
}

/** Embedded, the shell draws the tab bar, so this app must stop drawing its own. */
function applyEmbedded() {
  if (caps().embedded) document.body.classList.add("embedded");
}

async function boot() {
  let handover = null;
  let announce;
  const announced = new Promise((resolve) => { announce = resolve; });

  installBridge({
    onData: () => { if (!isDemo) refresh(); },
    // The phone announces again when one of its settings pages closes, with the new values; the
    // demo does not repaint on that, so the open Settings screen is told directly.
    onReady: (setup) => {
      handover = setup; applyEmbedded(); announce(); updateSettings();
      reconsiderAccount().catch((err) => console.warn("[sign-in]", err));
    },
    onSetBudget: (minutes) => { saveBudget(minutes).catch((err) => console.warn("[budget]", err)); },
    onPhoneSettings: () => updateSettings(),
    onSignInReturn: (search) => {
      if (bootDone) finishNativeSignIn(search); else returnedSearch = search;
    },
    onNavigate: (tab) => {
      // Not a tab: the shell is handing over a notification tap. See showLevelIfAsked.
      if (tab === "level") { levelAsked = true; showLevelIfAsked(); return; }
      // Pause's Settings handing over to the page's own screens (7.9): the group, and an invite.
      // Held until there is a group to show if the page has only just loaded.
      if (tab === "group" || tab === "invite") { pageAsked = tab; openAskedPage(); return; }
      ui.reordering = false;
      showTab(tab);
    },
  });

  // Pull down on Today to sync.
  //
  // Installed once, for the life of the page, rather than per paint — the listeners are on the
  // document and re-registering them on every render is how you end up with four syncs per swipe.
  // Whether the gesture is live right now is answered by canPull instead, at the start of each
  // drag, which is also the only moment it is a fair question to ask.
  const { installPullToRefresh } = await import("./ui/pulltorefresh.js");
  installPullToRefresh({
    onRefresh: () => onSyncNow(),
    canPull: () => (
      ui.tab === "today"
      && caps().manualSync
      && !ui.syncing
      && !isDemo
      // Arranging cards is a drag of its own; a pull at the top must not take it for a sync.
      && !ui.reordering
      // Sheets do their own dragging, and a sheet open over Today is not Today.
      && !document.querySelector(".sheet-layer")
    ),
  });

  if (isDemo) {
    ctx = { ...demoState(), demo: true };
    ui.sync = { state: "LOCAL_ONLY", queued: 0 };
    paint();
    return;
  }

  // Give the shell a moment to announce itself before deciding whether this device needs
  // onboarding — it may be about to hand over an identity that makes that question moot. In a
  // plain browser nothing ever answers, so the wait is capped rather than open-ended.
  await Promise.race([announced, new Promise((resolve) => setTimeout(resolve, 400))]);
  if (handover) {
    const { adoptIdentity } = await import("./store.js");
    await adoptIdentity(handover);
  }

  await finishSignIn();
  await refreshAccountState();
  await refresh();
  await startSync();
  await linkQuietly();
  bootDone = true;
  // An announcement that landed after the account was read but before boot finished.
  await reconsiderAccount().catch((err) => console.warn("[sign-in]", err));
  if (returnedSearch) { const search = returnedSearch; returnedSearch = null; await finishNativeSignIn(search); }
}

// Before boot, and outside it. If a bad build is what stopped the app starting, the machinery
// that can replace that build has to be running regardless of whether boot got anywhere.
watchForUpdates();

boot().catch((err) => {
  console.error("[app] boot failed:", err);
  root.textContent = "Something went wrong starting up. Reload to try again.";
});
