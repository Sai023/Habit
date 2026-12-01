// settings.js — the one Settings screen: what is on it, and how it is searched. Pure, so tested.
//
// It replaces two screens, the phone's own Settings and the web ☰ menu. The page draws every row.
// What only the phone can change (slowed apps, Focus hours, notifications, Health Connect, backup)
// stays on the phone: those rows show the value the phone last sent, and open that one page of its
// settings over this screen.

import { METRIC } from "./schema.js";
import { habitRows, retiredRows, peopleRows } from "./groupv2.js";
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
  return f.start == null || f.end == null ? "On" : toClock(f.start) + "–" + toClock(f.end);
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

/** What search can also find: settings that live a step inside one of the rows. */
function insideRows(inApp) {
  const inside = (id, title, path, action, keywords = []) => ({ id, title, sub: "", value: null, path, action, keywords });
  const phone = (id, title, path, page, keywords) => inside(id, title, path, toPhone(page), keywords);
  const web = [
    inside("merge", "Merge two of the same person", "Group › People", { kind: "people" }, ["duplicate", "same person twice"]),
    inside("reminders", "Reminders", "Your habits › My goals", { kind: "goals" }, ["reminder", "notification", "nudge", "alarm"]),
    inside("shared-habit", "Edit a shared habit", "Your habits", { kind: "shared" }, ["rename habit", "edit habit", "delete habit", "retire habit", "change habit"]),
  ];
  if (!inApp) return web;
  const slowed = "Pause on this phone › Slowed apps";
  const health = "More › Health and sync";
  const backup = "More › Backup and restore";
  const advanced = "More › Advanced";
  return web.concat([
    phone("app-break", "Take a break from an app", slowed, "apps", ["pause an app", "snooze"]),
    phone("app-limit", "One app’s own daily limit", slowed, "apps", ["per app limit"]),
    phone("app-stop", "Stop slowing an app", slowed, "apps", ["unblock", "remove an app"]),
    phone("evening-time", "Check-in time", "Notifications", "notifications", ["reminder time", "when"]),
    phone("sync", "Sync now", health, "health", ["steps not updating", "not syncing", "refresh numbers", "update now"]),
    phone("sharing", "Sharing", health, "health", ["share my data", "privacy", "what the group sees"]),
    phone("battery", "Battery and background", health, "health", ["battery optimisation", "stops working"]),
    phone("refresh", "Refresh the group’s habits", health, "health", ["reload habits"]),
    phone("restore", "Restore from a file", backup, "backup", ["import", "load backup"]),
    phone("backup-share", "Share a copy", backup, "backup", ["send backup", "email backup"]),
    phone("adv-minutes", "Minutes a day, per app", advanced, "advanced", ["limit", "time per app"]),
    phone("adv-opens", "Opens a day, per app", advanced, "advanced", ["limit", "open limit"]),
    phone("adv-breathe", "Breathe for a few seconds", advanced, "advanced", ["breathing", "pause length", "wait"]),
    phone("adv-question", "Ask a gentle question", advanced, "advanced", ["why are you opening", "prompt"]),
    phone("adv-hold", "Hold to open, by default", advanced, "advanced", ["press and hold"]),
    phone("adv-exact", "Exact screen time", advanced, "advanced", ["usage access", "accurate minutes"]),
    phone("diagnostics", "Pause diagnostics", advanced, "advanced", ["debug", "logs", "report a problem", "share diagnostics"]),
    phone("record", "Record what Pause sees", advanced, "advanced", ["debug recording"]),
  ]);
}

/**
 * The whole screen: { sections: [{ id, title, rows }], status, index }.
 *
 * [caps] is bridge.js's caps(); [phone] is readPhoneSettings of what the phone last sent, or null;
 * [pause] is its Pause status. Outside the app there is nothing about the phone at all.
 */
export function settingsModel({ state, me, today, caps = {}, phone = null, pause = null }) {
  const inApp = !!caps.embedded;
  const set = inApp ? phone : null;
  const from = (key) => (set ? set[key] : null);
  const hues = habitHues(state);
  const retired = retiredRows(state);
  const people = peopleRows(state, me);
  const twice = duplicateGroups([...state.members.values()]).length > 0;

  const habits = habitRows(state, me, today).map((h) => row("habit:" + h.habitId, h.name, h.sub, { kind: "goal", habitId: h.habitId }, {
    value: h.status, off: h.status !== "In", hue: hues.get(h.habitId), where: "Your habits · your goal",
    keywords: HABIT_WORDS[(state.habits.get(h.habitId) || {}).metric] || [],
  }));

  const sections = [];
  const section = (id, title, list) => sections.push({ id, title, rows: list.filter(Boolean) });

  section("habits", "Your habits", [
    row("goals", "My goals", "Your targets and reminders", { kind: "goals" }, { keywords: ["target", "goal", "my number"] }),
    ...habits,
    row("add-habit", "Add a habit", "For the whole group", { kind: "habit-new" }, { keywords: ["new habit", "create habit", "track something"] }),
    retired.length
      ? row("retired", "Retired habits", "History kept; bring one back", { kind: "retired" }, { value: String(retired.length), keywords: ["deleted", "removed", "bring back"] })
      : null,
  ]);

  if (inApp) {
    section("pause", "Pause on this phone", [
      onPhone("budget", "Daily budget", from("budgetHabit") ? "Your " + from("budgetHabit") + " goal" : "Across all your slowed apps", "budget",
        { value: budgetValue(from("budgetMinutes")), keywords: ["screen time limit", "limit", "time limit", "locked apps"] }),
      onPhone("apps", "Slowed apps", "Pause asks you to breathe before these open", "apps",
        { value: from("apps") == null ? null : String(from("apps")), keywords: ["block apps", "add an app", "instagram", "tiktok", "youtube", "social media"] }),
      onPhone("focusHours", "Focus hours", "Slowed apps don’t open at all in this window", "focusHours",
        { value: hoursValue(from("focusHours")), keywords: ["bedtime", "night", "quiet", "schedule", "do not disturb", "sleep time"] }),
      onPhone("checkIn", "Check in every", "How long one sitting lasts before Pause asks again", "checkIn",
        { value: everyValue(from("checkInEvery")), keywords: ["sitting", "time check"] }),
    ]);
    section("notifications", "Notifications", [
      onPhone("evening", "Evening check-in", "Only if something is still open", "notifications",
        { value: eveningValue(from("eveningCheckIn")), keywords: ["notification", "reminder", "nudge"] }),
      onPhone("moments", "Group moments", "When a friend wins a streak medal", "notifications",
        { value: onOff(from("groupMoments")), keywords: ["notification"] }),
    ]);
  }

  section("group", "Group", [
    row("people", "People", twice ? "Someone looks to be here twice" : "Everyone in the group", { kind: "people" },
      { value: String(people.length), keywords: ["members", "who is in"] }),
    row("invite", "Invite a friend", "With the invite code or link", { kind: "invite" }, { keywords: ["add someone", "join code", "link"] }),
    inApp ? onPhone("name", "Your name", "As the group sees it", "name", { value: from("name"), keywords: ["nickname", "rename me", "display name"] }) : null,
  ]);

  section("season", "Season and travel", [
    row("travel", "Travel mode", "Book days off ahead", { kind: "travel" }, { keywords: ["holiday", "vacation", "sick", "days off", "away", "trip"] }),
    row("seasons", "Seasons", "Standings, all time and the schedule", { kind: "seasons" }, { keywords: ["leaderboard", "standings", "reset"] }),
    row("scoring", "How scoring works", "Your own day as the example", { kind: "scoring" }, { keywords: ["points", "rules", "score", "xp"] }),
  ]);

  section("more", "More", [
    inApp ? onPhone("health", "Health and sync", "Steps, sleep and sharing with the group", "health",
      { keywords: ["samsung health", "health connect", "watch", "permissions", "sleep", "steps", "heart rate"] }) : null,
    inApp ? onPhone("backup", "Backup and restore", "This phone’s Pause settings, counts and slowed apps", "backup",
      { keywords: ["export", "save a copy", "file", "new phone"] }) : null,
    inApp ? onPhone("advanced", "Advanced", "Per-app limits, the breathing screen and diagnostics", "advanced",
      { keywords: ["breathe", "breathing", "diagnostics"] }) : null,
    inApp && !caps.meTab ? row("me", "Me (preview)", "Your level, awards and runs", { kind: "me" }) : null,
    row("screens", "Back to the current screens", "The screens as they were before the preview", { kind: "screens" },
      { keywords: ["old design", "old screens", "previous version", "classic", "preview", "new screens"] }),
  ]);

  if (inApp) section("leave", null, [onPhone("leave", "Leave group…", "", "leave", { danger: true, keywords: ["sign out", "log out", "quit"] })]);

  const index = sections
    .flatMap((s) => s.rows.map((r) => ({ ...r, path: r.where || s.title || "Group", depth: 0 })))
    .concat(insideRows(inApp).map((e) => ({ ...e, depth: 1 })));

  return { sections, status: inApp ? statusOf(set, pause) : null, index };
}

// ---- search ------------------------------------------------------------------

const stem = (w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** Lower case, no punctuation, plural endings off: "Check-in", "limits" and "app’s" all just match. */
const words = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);
const phrase = (s) => words(s).join(" ");
const wordScore = (list, word, same, starts) => (list.includes(word) ? same : list.some((w) => w.startsWith(word)) ? starts : 0);

/** How well one entry answers the search; 0 when any typed word is nowhere in it. */
function score(entry, tokens, query) {
  const title = words(entry.title);
  const keywords = entry.keywords.flatMap(words);
  const sub = words(entry.sub);
  const path = words(entry.path);
  let total = 0;
  for (const t of tokens) {
    const best = Math.max(wordScore(title, t, 8, 6), wordScore(keywords, t, 5, 4), wordScore(sub, t, 2, 2), wordScore(path, t, 1, 1));
    if (!best) return 0;
    total += best;
  }
  const name = title.join(" ");
  if (name === query) total += 100;
  else if (name.startsWith(query)) total += 50;
  else if (name.includes(query)) total += 20;
  const said = entry.keywords.map(phrase);
  if (said.includes(query)) total += 40;
  else if (said.some((k) => k.includes(query))) total += 10;
  return total;
}

/** The entries that answer [query], best first; a row before something inside a row on a tie. */
export function searchSettings(index, query) {
  const tokens = words(query);
  if (!tokens.length) return [];
  const asked = tokens.join(" ");
  return index
    .map((entry, at) => ({ entry, at, points: score(entry, tokens, asked) }))
    .filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points || a.entry.depth - b.entry.depth || a.at - b.at)
    .map((x) => x.entry);
}
