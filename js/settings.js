// settings.js — the one Settings screen: what is on it, and how it is searched. Pure, so tested.
//
// It replaces two screens, the phone's own Settings and the web ☰ menu. The page draws every row.
// What only the phone can change (slowed apps, Focus hours, notifications, Health Connect, backup)
// stays on the phone: those rows show the value the phone last sent, and open that one page of its
// settings over this screen.

import { METRIC } from "./schema.js";
import { habitRows, peopleRows } from "./groupv2.js";
import { duplicateGroups } from "./roster.js";
import { habitHues } from "./habitcolour.js";
import { pauseAlert } from "./todayv2.js";
import { toClock } from "./ui/format.js";

/** The pages of its own settings a 7.11 phone can open by name. The phone's list matches this one. */
export const PHONE_PAGES = ["budget", "apps", "focusHours", "checkIn", "notifications", "name", "health", "backup", "advanced", "leave", "accessibility"];

const whole = (x) => (Number.isInteger(x) && x >= 0 ? x : null);
const minuteOfDay = (x) => (whole(x) != null && x < 1440 ? x : null);
const bool = (x) => (typeof x === "boolean" ? x : null);
const text = (x) => (typeof x === "string" && x.trim() ? x : null);
const part = (x) => (x && typeof x === "object" ? x : {});

/** What the phone says its own pages are set to, cleaned: anything unexpected reads as unsaid. */
export function readPhoneSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const hours = part(raw.focusHours);
  const evening = part(raw.eveningCheckIn);
  const status = part(raw.status);
  return {
    budgetMinutes: whole(raw.budgetMinutes),   // 0 is a budget switched off
    budgetHabit: text(raw.budgetHabit),
    apps: whole(raw.apps),
    checkInEvery: whole(raw.checkInEvery),     // 0 is off
    focusHours: bool(hours.on) == null ? null : { on: hours.on, start: minuteOfDay(hours.start), end: minuteOfDay(hours.end) },
    eveningCheckIn: bool(evening.on) == null ? null : { on: evening.on, at: minuteOfDay(evening.at) },
    groupMoments: bool(raw.groupMoments),
    name: text(raw.name),
    status: bool(status.ok) == null || !text(status.title)
      ? null
      : { ok: status.ok, title: status.title, sub: text(status.sub) || "", page: PHONE_PAGES.includes(status.page) ? status.page : "health" },
  };
}

/**
 * How to open one phone page on this app: by name from 7.11, otherwise the closest thing an older
 * one has. Null in a browser, or for a page nobody knows.
 */
export function phoneRoute(page, caps = {}) {
  if (!caps.embedded || !PHONE_PAGES.includes(page)) return null;
  if (caps.settingsPages) return { method: "openPhoneSetting", page };
  if (page === "budget" && caps.focusSettings) return { method: "openFocus" };
  if (page === "focusHours" && caps.focusHoursLink) return { method: "openFocusHours" };
  return { method: "openSettings" };
}

// ---- the rows ----------------------------------------------------------------

/** What people call a habit besides its name. */
const HABIT_WORDS = {
  [METRIC.STEPS]: ["walk", "walking"],
  [METRIC.SESSIONS]: ["gym", "workout", "training", "exercise"],
  [METRIC.SCREEN_MINUTES]: ["screen time", "phone use"],
  [METRIC.PUFFS]: ["vape", "vaping", "smoking", "nicotine", "puffs", "urges"],
  [METRIC.SLEEP]: ["rest"],
  [METRIC.AMOUNT]: ["money", "saving"],
  [METRIC.ACTIVE_CALORIES]: ["calories", "energy"],
  [METRIC.APP_OPENS]: ["app opens", "unlocks"],
};

const row = (id, title, sub, action, extra = {}) => ({ id, title, sub, value: null, keywords: [], action, ...extra });
const toPhone = (page) => ({ kind: "phone", page });
const onPhone = (id, title, sub, page, extra = {}) => row(id, title, sub, toPhone(page), extra);

const duration = (minutes) => {
  const h = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return h ? h + "h" + (rest ? " " + rest + "m" : "") : rest + "m";
};
const onOff = (x) => (x == null ? null : x ? "On" : "Off");
const budgetValue = (m) => (m == null ? null : m ? duration(m) : "Off");
const everyValue = (m) => (m == null ? null : m ? m + " min" : "Off");
function hoursValue(f) {
  if (!f) return null;
  if (!f.on) return "Off";
  if (f.start == null || f.end == null) return "On";
  // The same time at both ends is not a window: the phone treats it as the whole day.
  return f.start === f.end ? "All day" : toClock(f.start) + "–" + toClock(f.end);
}
function eveningValue(e) {
  if (!e) return null;
  if (!e.on) return "Off";
  return e.at == null ? "On" : toClock(e.at);
}

/** The line at the top: the first thing wrong on the phone, or that nothing is. Never a guess. */
function statusOf(set, pause) {
  const off = pauseAlert(pause, { tracksPause: true });
  if (off) return { ok: false, title: off.title, sub: off.sub, action: toPhone("accessibility") };
  const s = set && set.status;
  return s ? { ok: s.ok, title: s.title, sub: s.sub, action: toPhone(s.page) } : null;
}

/**
 * What search can also find: settings that live a step inside one of the rows. [habits] is how many
 * the group has: with none there is nothing to set goals on.
 */
function insideRows(inApp, habits) {
  const inside = (id, title, path, action, keywords = [], sub = "") => ({ id, title, sub, value: null, path, action, keywords });
  const phone = (id, title, path, page, keywords, sub) => inside(id, title, path, toPhone(page), keywords, sub);
  const goals = "Your habits › My goals";
  const goal = (id, title, keywords) => inside(id, title, goals, { kind: "goals" }, keywords);
  const web = [
    inside("merge", "Merge two of the same person", "Group › People", { kind: "people" }, ["duplicate", "same person twice"]),
    ...(habits > 0 ? [
      inside("reminders", "Reminders", goals, { kind: "goals" },
        ["reminder", "notification", "nudge", "alarm", "remind me", "stop reminders", "workout reminder", "weekly reminder", "monthly reminder"]),
      goal("goal-visibility", "What the group sees",
        ["privacy", "private", "visibility", "who can see", "who can see my steps", "who can see my numbers", "hide my numbers", "show my numbers", "progress only", "just a tick"]),
      goal("goal-source", "How a habit is counted",
        ["i log it", "my watch", "goal buddy counts it", "track automatically", "tracking source", "manual", "automatic", "log by hand"]),
      goal("goal-optout", "Opt in or out of a habit", ["opt out", "opt in", "skip a habit", "stop tracking", "not doing", "pause a habit", "turn off a habit"]),
    ] : []),
  ];
  if (!inApp) return web;
  const slowed = "Pause on this phone › Slowed apps";
  const health = "More › Health and sync";
  const backup = "More › Backup and restore";
  const advanced = "More › Advanced";
  return web.concat([
    phone("pause-on", "Turn Pause on in Android", "Pause on this phone", "accessibility",
      ["accessibility", "accessibility service", "pause not working", "pause is off", "pause isn't watching", "pause stopped", "turn pause on", "enable pause", "apps not slowing", "android switch"],
      "Android’s switch that lets Pause slow apps"),
    phone("app-break", "Take a break from an app", slowed, "apps", ["pause an app", "snooze"]),
    phone("app-limit", "One app’s own daily limit", slowed, "apps", ["per app limit"]),
    phone("app-stop", "Stop slowing an app", slowed, "apps", ["unblock", "remove an app"]),
    phone("evening-time", "Check-in time", "Notifications", "notifications", ["reminder time", "when"]),
    phone("sync", "Sync now", health, "health", ["steps not updating", "not syncing", "refresh numbers", "update now"]),
    phone("sharing", "Sharing", health, "health", ["share my data", "privacy", "what the group sees"]),
    phone("battery", "Battery and background", health, "health",
      ["battery optimisation", "battery optimization", "stops working", "keeps stopping", "app keeps stopping", "pause keeps stopping", "background"]),
    phone("refresh", "Refresh the group’s habits", health, "health", ["reload habits"]),
    phone("restore", "Restore from a file", backup, "backup", ["import", "load backup"]),
    phone("backup-share", "Share a copy", backup, "backup", ["send backup", "email backup"]),
    phone("adv-minutes", "Minutes a day, per app", advanced, "advanced", ["limit", "time per app"]),
    phone("adv-opens", "Opens a day, per app", advanced, "advanced", ["limit", "open limit"]),
    phone("adv-breathe", "Breathe for a few seconds", advanced, "advanced", ["breathing", "pause length", "wait"]),
    phone("adv-question", "Ask a gentle question", advanced, "advanced", ["why are you opening", "prompt", "reflection", "reflect", "question"]),
    phone("adv-hold", "Hold to open, by default", advanced, "advanced", ["press and hold", "hold button", "long press"]),
    phone("adv-exact", "Exact screen time", advanced, "advanced", ["usage access", "accurate minutes"]),
    phone("diagnostics", "Pause diagnostics", advanced, "advanced", ["debug", "logs", "send logs", "share logs", "report a problem", "share diagnostics"]),
    phone("record", "Record what Pause sees", advanced, "advanced", ["debug recording"]),
  ]);
}

/**
 * The whole screen: { sections: [{ id, title, rows }], status, index }.
 *
 * [caps] is bridge.js's caps(); [phone] is readPhoneSettings of what the phone last sent, or null;
 * [pause] is its Pause status. Outside the app there is nothing about the phone at all.
 * [account] is { available, signedIn } for Google sign-in, or null where there is none.
 */
export function settingsModel({ state, me, today, caps = {}, phone = null, pause = null, account = null }) {
  const inApp = !!caps.embedded;
  const set = inApp ? phone : null;
  const from = (key) => (set ? set[key] : null);
  const hues = habitHues(state);
  const people = peopleRows(state, me);
  const twice = duplicateGroups([...state.members.values()]).length > 0;

  const habits = habitRows(state, me, today).map((h) => row("habit:" + h.habitId, h.name, h.sub, { kind: "goal", habitId: h.habitId }, {
    value: h.status, off: h.status !== "In", hue: hues.get(h.habitId), where: "Your habits · your goal",
    keywords: HABIT_WORDS[(state.habits.get(h.habitId) || {}).metric] || [],
  }));

  const sections = [];
  // A section with nothing in it is not kept: a heading over nothing is worse than no heading.
  const section = (id, title, list) => {
    const rows = list.filter(Boolean);
    if (rows.length) sections.push({ id, title, rows });
  };

  // Your habits are here to set YOUR goal on (and to opt in or out of). Adding, retiring and bringing
  // back the group's habits are not offered: what the group tracks is the group's to settle.
  section("habits", "Your habits", [
    // With no habits there is nothing to set a goal on, and the goals screen would not open.
    habits.length
      ? row("goals", "My goals", "Your targets and reminders", { kind: "goals" }, { keywords: ["target", "goal", "my number", "change target", "how many"] })
      : null,
    ...habits,
  ]);

  if (inApp) {
    section("pause", "Pause on this phone", [
      onPhone("budget", "Daily budget", from("budgetHabit") ? "Your " + from("budgetHabit") + " goal" : "Across all your slowed apps", "budget",
        { value: budgetValue(from("budgetMinutes")), keywords: ["screen time limit", "limit", "time limit", "locked apps"] }),
      onPhone("apps", "Slowed apps", "Pause asks you to breathe before these open", "apps",
        { value: from("apps") == null ? null : String(from("apps")), keywords: ["block apps", "add an app", "instagram", "tiktok", "youtube", "social media"] }),
      onPhone("focusHours", "Focus hours", "Slowed apps don’t open at all in this window", "focusHours",
        { value: hoursValue(from("focusHours")), keywords: ["bedtime", "bed time", "night", "quiet", "schedule", "do not disturb", "sleep time", "focus mode", "block at night"] }),
      onPhone("checkIn", "Check in every", "How long one sitting lasts before Pause asks again", "checkIn",
        { value: everyValue(from("checkInEvery")), keywords: ["sitting", "time check"] }),
    ]);
    section("notifications", "Notifications", [
      onPhone("evening", "Evening check-in", "Only if something is still open", "notifications",
        { value: eveningValue(from("eveningCheckIn")), keywords: ["notification", "reminder", "nudge", "mute", "silence", "stop notifications", "daily reminder", "8pm"] }),
      onPhone("moments", "Group moments", "When a friend wins a streak medal", "notifications",
        { value: onOff(from("groupMoments")), keywords: ["notification", "mute", "silence"] }),
    ]);
  }

  // Only where Google sign-in is on and can run (account.available); everywhere else this section
  // is empty and, like any empty section, not drawn.
  section("account", "Account", [
    account && account.available
      ? row("google", "Google account", account.signedIn ? "Your progress is saved to your account" : "Saves your progress if you change phone", { kind: "account" },
        {
          value: account.signedIn ? "Signed in" : "Not set up", off: !account.signedIn,
          keywords: ["sign in", "login", "log in", "gmail", "google", "email", "new phone", "reinstall", "lost my phone", "switch phone", "account", "sign out", "log out"],
        })
      : null,
  ]);

  section("group", "Group", [
    row("people", "People", twice ? "Someone looks to be here twice" : "Everyone in the group", { kind: "people" },
      { value: String(people.length), keywords: ["members", "who is in"] }),
    row("invite", "Invite a friend", "With the invite code or link", { kind: "invite" },
      { keywords: ["add someone", "add a friend", "join code", "link", "share link", "invite code", "invite link"] }),
    inApp ? onPhone("name", "Your name", "As the group sees it", "name", { value: from("name"), keywords: ["nickname", "rename me", "display name"] }) : null,
  ]);

  section("season", "Season and travel", [
    row("travel", "Travel mode", "Book days off ahead", { kind: "travel" }, { keywords: ["holiday", "vacation", "sick", "days off", "away", "trip"] }),
    row("seasons", "Seasons", "Standings, all time and the schedule", { kind: "seasons" },
      { keywords: ["leaderboard", "standings", "reset", "start a season", "new season", "season schedule", "schedule", "end of season"] }),
    row("scoring", "How scoring works", "Your own day as the example", { kind: "scoring" }, { keywords: ["points", "rules", "score", "xp", "calculated", "worked out"] }),
  ]);

  section("more", "More", [
    inApp ? onPhone("health", "Health and sync", "Steps, sleep and sharing with the group", "health",
      { keywords: ["samsung health", "health connect", "watch", "permissions", "sleep", "steps", "heart rate", "steps wrong", "wrong steps", "missing steps", "steps not matching", "watch not syncing", "sleep missing"] }) : null,
    inApp ? onPhone("backup", "Backup and restore", "This phone’s Pause settings, counts and slowed apps", "backup",
      { keywords: ["export", "save a copy", "file", "new phone", "transfer", "move to a new phone", "data", "save my data"] }) : null,
    inApp ? onPhone("advanced", "Advanced", "Per-app limits, the breathing screen and diagnostics", "advanced",
      { keywords: ["breathe", "breathing", "diagnostics"] }) : null,
    inApp && !caps.meTab ? row("me", "Me (preview)", "Your level, awards and runs", { kind: "me" }) : null,
    row("screens", "Back to the current screens", "The screens as they were before the preview", { kind: "screens" },
      { keywords: ["old design", "old screens", "previous version", "classic", "preview", "new screens"] }),
  ]);

  if (inApp) {
    section("leave", null, [onPhone("leave", "Leave group…", "", "leave",
      { danger: true, keywords: ["sign out", "log out", "quit", "delete my account", "delete my data", "forget me", "remove me", "unsubscribe", "stop sharing"] })]);
  }

  const index = sections
    .flatMap((s) => s.rows.map((r) => ({ ...r, path: r.where || s.title || "Group", depth: 0 })))
    .concat(insideRows(inApp, habits.length).map((e) => ({ ...e, depth: 1 })));

  return { sections, status: inApp ? statusOf(set, pause) : null, index };
}

// ---- search ------------------------------------------------------------------

const stem = (w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** Lower case, no accents: "Café", "ÉTUDE" and "app’s" all become plain letters. */
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/[’']/g, "");
const spokenWords = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** No punctuation, plural endings off: "Check-in" and "limits" just match "check in" and "limit". */
const words = (s) => spokenWords(s).map(stem);
const phrase = (s) => words(s).join(" ");

/**
 * The words a question is made of that name no setting: "how do I turn off notifications" is about
 * notifications. Left out of a search, unless there is nothing else in it ("how" finds How scoring
 * works). They still count in the whole phrase, so "check in every" is still an exact match.
 */
const FILLER = new Set([
  "a", "an", "the", "to", "of", "and", "or", "in", "at", "on", "off", "for", "with", "my", "me", "i", "we", "you", "it",
  "is", "are", "do", "does", "can", "could", "should", "how", "where", "what", "want", "need", "please",
  "turn", "set", "change", "edit", "switch", "show", "hide", "find", "enable", "disable",
]);

/** Whether [a] and [b] are the same word but for one letter added, dropped, changed or swapped. */
function within1(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i += 1;
  if (i === la || i === lb) return true;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

/**
 * How one typed word lines up with a list of an entry's words: whole word, start of a word, or, for
 * a longer word, a slip of the finger (a four letter word could be any other, so it is not guessed).
 */
function wordScore(list, word, same, starts, near) {
  if (list.includes(word)) return same;
  if (list.some((w) => w.startsWith(word))) return starts;
  if (word.length < 5) return 0;
  return list.some((w) => within1(word, w) || (w.length > word.length && within1(word, w.slice(0, word.length)))) ? near : 0;
}

const fieldsOf = (entry) => ({ title: words(entry.title), keywords: entry.keywords.flatMap(words), sub: words(entry.sub), path: words(entry.path) });
const partScore = (f, t) => Math.max(wordScore(f.title, t, 8, 6, 4), wordScore(f.keywords, t, 5, 4, 3), wordScore(f.sub, t, 2, 2, 1), wordScore(f.path, t, 1, 1, 1));

/** What a query comes to: the words that must match, and the whole phrase for exact-title bonuses. */
function asked(query) {
  const spoken = spokenWords(query);
  const all = spoken.map(stem);
  const wanted = spoken.filter((w) => !FILLER.has(w)).map(stem);
  return { tokens: [...new Set(wanted.length ? wanted : all)], phrase: all.join(" ") };
}

/** How well one entry answers the search; 0 when any typed word is nowhere in it. */
function score(entry, tokens, whole) {
  const f = fieldsOf(entry);
  let total = 0;
  for (const t of tokens) {
    const best = partScore(f, t);
    if (!best) return 0;
    total += best;
  }
  const name = f.title.join(" ");
  if (name === whole) total += 100;
  else if (name.startsWith(whole)) total += 50;
  else if (name.includes(whole)) total += 20;
  const said = entry.keywords.map(phrase);
  if (said.includes(whole)) total += 40;
  else if (said.some((k) => k.includes(whole))) total += 10;
  return total;
}

/** A name made of symbols or an emoji has no words to match, so it is matched as written. */
function matchAsWritten(index, query) {
  const raw = fold(query).trim();
  return raw ? index.filter((e) => fold(e.title).includes(raw)) : [];
}

/**
 * The entries that answer [query], best first; a row before something inside a row on a tie. Every
 * word typed has to be in the entry, give or take a slip of the finger.
 */
export function searchSettings(index, query) {
  const { tokens, phrase: whole } = asked(query);
  if (!tokens.length) return matchAsWritten(index, query);
  return index
    .map((entry, at) => ({ entry, at, points: score(entry, tokens, whole) }))
    .filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points || a.entry.depth - b.entry.depth || a.at - b.at)
    .map((x) => x.entry);
}

/**
 * For when nothing has every word: what has some of them, the most of them first. A single word
 * either matches or it does not, so this is only ever something for two or more. Only a title or an
 * everyday word counts here: a description that happens to say "daily" is not a near miss for
 * "daily budget".
 */
export function searchClosest(index, query, limit = 6) {
  const { tokens } = asked(query);
  if (tokens.length < 2) return [];
  return index
    .map((entry, at) => {
      const f = fieldsOf(entry);
      const parts = tokens.map((t) => Math.max(wordScore(f.title, t, 8, 6, 4), wordScore(f.keywords, t, 5, 4, 3)));
      return { entry, at, hits: parts.filter(Boolean).length, points: parts.reduce((a, b) => a + b, 0) };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.points - a.points || a.entry.depth - b.entry.depth || a.at - b.at)
    .slice(0, limit)
    .map((x) => x.entry);
}
