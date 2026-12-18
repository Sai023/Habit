// dashboard.js — the frame around the screens: which one is showing, and the header and tab bar.
//
// The screens themselves are drawn elsewhere (todayv2.js, boardv2.js, me.js). What is left here is
// the choosing between them, the plain header that the empty states wear, the empty states
// themselves, and the tab bar. Every number comes from the engine; nothing is computed here.

import { el, render } from "../dom.js";
import { isTracking } from "../habits.js";
import { lifetime } from "../levels.js";
import { levelMark } from "./levelmark.js";
import { todayV2, hasTodayV2 } from "./todayv2.js";
import { boardV2 } from "./boardv2.js";
import { meV2 } from "./me.js";
import * as fmt from "./format.js";

// Three destinations. Today and Board, and Me: the long view (level, awards, the weekly line). Habits
// used to be a destination of their own, a list people consult while setting something up and then
// leave alone for weeks; it is part of Settings now. Inside Pause the shell draws its own bar, and Me
// is its third tab.
const TABS = [
  { id: "today", label: "Today", glyph: "◉" },
  { id: "board", label: "Board", glyph: "♛" },
  { id: "me", label: "Me", glyph: "●" },
];

export function renderApp(root, ctx) {
  const grouped = ctx.state.members.size > 0;
  // Me and the Board both need a group to measure against, and Me needs the person in it. A stale
  // ?tab=me falls back to Today rather than to a blank screen.
  const me = ctx.tab === "me" && grouped && ctx.state.members.has(ctx.me);
  const board = ctx.tab === "board" && grouped;
  const today = !me && !board && hasTodayV2(ctx);
  // The three screens draw their own header. The empty states have nothing to put in a dial, so they
  // wear the plain one below.
  const drawn = me || board || today;
  render(root,
    drawn ? null : header(ctx),
    el("main.main" + (drawn ? ".is-v2" : ""),
      me ? meV2(ctx)
        : board ? boardV2(ctx, { beacon: seasonBeacon(ctx), offBoard: offBoardNote(ctx) })
        : today ? todayV2(ctx) : emptyScreen(ctx)),
    nav(ctx),
  );
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

const SYNC_TEXT = {
  SYNCED: ["is-synced", "Synced"],
  SYNCING: ["is-synced", "Syncing"],
  OFFLINE: ["is-offline", "Offline"],
  // Not "retrying": on the free tier this is most often a paused project, and no amount of
  // retrying wakes one. Saying so is what stops a dead sync looking like a slow one.
  DEGRADED: ["is-degraded", "Sync paused"],
  LOCAL_ONLY: ["is-local", "On this device"],
};

function header(ctx) {
  // A manual sync spends most of its time in the shell — reading the sensor and pushing — before
  // this page's own flush ever starts, so the pill has to say so for that whole stretch. Without
  // it the tap produces nothing visible for several seconds and reads as a dead control.
  const [cls, text] = ctx.syncing
    ? SYNC_TEXT.SYNCING
    : (SYNC_TEXT[ctx.sync?.state] || SYNC_TEXT.LOCAL_ONLY);
  const queued = ctx.sync?.queued || 0;
  // The sync status, as a dot beside the group's name. It was a pill that said "Synced" on the
  // right; the person's level now lives there, and the status keeps its colour, its tap and its
  // words — in the title, and read out — at a size that matches how often it is news.
  //
  // Tapping it forces a sync, where the shell can be asked. This is where somebody already looks
  // when they doubt a number, and making them hunt through a settings sheet for "Sync now" is
  // asking them to already know the app. In a browser there are no sensors to re-read and the
  // dot stays what it always was: a status, not a control.
  const label = queued ? text + " · " + queued + " waiting" : text;
  const syncDot = ctx.manualSync
    ? el("button.sync-dot." + cls, {
        disabled: !!ctx.syncing,
        onclick: () => ctx.onSyncNow(),
        "aria-label": label + " — tap to sync now",
        title: label + " — tap to sync now",
      }, el("i.dot"), queued ? el("span.sync-dot-n", String(queued)) : null)
    : el("span.sync-dot." + cls, { title: label, "aria-label": label },
        el("i.dot"), queued ? el("span.sync-dot-n", String(queued)) : null);

  return el("header.hdr",
    el("div.hdr-who",
      el("div.hdr-title", ctx.state.meta?.name || "Goal Buddy", syncDot),
      el("div.hdr-sub", fmt.dayLabel(ctx.today), ctx.demo ? " · demo data" : ""),
    ),
    el("div.hdr-actions",
      // The person: ring, name, level and title. Tapping it explains. See levels.js for what a
      // level is and is not.
      ctx.onLevel ? levelChip(ctx) : null,
      // One button, not two. There used to be a ☰ for the habit list and a ⚙ for the shell's
      // settings, which asked the reader to know which of two apps a given setting belonged to —
      // a distinction that is an implementation detail here and the whole point of merging them
      // was that it should stop being visible. Everything you might go looking for is behind this.
      el("button.icon-btn", { onclick: () => ctx.onOpenHabits(), "aria-label": "Menu" }, "☰"),
    ),
  );
}

/**
 * The header's chip: the ring, and beside it the name over "Level 7 · Starter". Tap for the
 * sheet. Two lines, because "Sahil · Lv 7 · Starter" on one line is a sentence and this is a
 * name badge — and because the right side of the header has a menu button to share with.
 */
function levelChip(ctx) {
  const life = lifetime(ctx.state, ctx.me, ctx.today);
  const name = (ctx.state.members.get(ctx.me) || {}).name || "You";
  return el("button.lvl-chip", {
    onclick: () => ctx.onLevel(),
    title: life.banked.toLocaleString() + " " + fmt.XP + " lifetime · " + life.need.toLocaleString() + " to Level " + (life.level + 1),
    "aria-label": name + ", level " + life.level + ", " + life.title,
  },
    levelMark(life, 28, { tip: life.span ? (life.today / life.span) * 100 : 0 }),
    el("span.lvl-chip-txt",
      el("span.lvl-chip-name", name),
      el("span.lvl-chip-t", "Level " + life.level + " · " + life.title),
    ),
  );
}

// ---------------------------------------------------------------------------
// Empty states
// ---------------------------------------------------------------------------

/** Nothing to draw a dial for: no habits at all, or none of them picked by this person. */
function emptyScreen(ctx) {
  const all = ctx.state.habits.size;
  if (ctx.tab === "board" || !all) return emptyState(ctx);
  // Only what this person actually signed up for is drawn. A group can track five things without
  // everyone doing all five, and a card for a habit somebody opted out of is just clutter.
  return el("div.empty",
    el("h1", "Nothing picked yet"),
    el("p", "The group is tracking " + all + " habit" + (all === 1 ? "" : "s") + ". Choose the ones you're in for and set your own goals."),
    el("button.tap", { onclick: () => ctx.onEditGoals() }, "Pick my habits"),
  );
}

function emptyState(ctx) {
  return el("div.empty",
    el("h1", "No habits yet"),
    el("p", ctx.state.members.size
      ? "Add the first habit and the group can start showing up for it."
      : "Start a group and share the code with your friends, or join one you were sent."),
    el("button.tap", { onclick: ctx.onStart }, "Get started"),
    el("button.ghost", { onclick: () => { location.search = "?demo=1"; } }, "See it with example data"),
  );
}

// ---------------------------------------------------------------------------
// What the Board shows at its foot
// ---------------------------------------------------------------------------

/**
 * The one thing worth doing before any of this counts, put where it can be seen.
 *
 * It lived two taps deep — Board, then All time, then a quiet link at the bottom — which is a fine
 * place for it once a season is running and a terrible one before the first has ever started. "I
 * don't see it on the leaderboard" is the correct reaction to a control nobody would find.
 *
 * ---- Why it retires itself ----
 *
 * It shows only until a season has been started, and never again. A permanently twinkling button
 * that wipes the standings is an invitation to wipe them, and the sort of thing somebody presses on
 * a Tuesday to see what it does. Once there is a line, the quiet link in the All-time view is the
 * right home for it — the same control, in the place you go when you have decided the standings are
 * not worth keeping.
 *
 * Nothing here is destructive on its own: it opens a sheet that asks when, and dismissing that
 * sheet resolves to no. The animation is drawing an eye to a question, not to a trigger.
 */
function seasonBeacon(ctx) {
  if (!ctx.onSchedule) return null;
  // Started once, gone for good — by schedule or by hand.
  const meta = ctx.state.meta || {};
  if ((meta.seasonRules && meta.seasonRules.length) || meta.seasonFrom || meta.seasonCycle) return null;

  return el("button.beacon", { onclick: () => ctx.onSchedule() },
    el("span.beacon-spark", "✨"),
    el("span.beacon-text",
      el("b", "Start the first season"),
      el("span", "Sets everyone level, and a new one starts every month on its own."),
    ),
    el("span.beacon-go", "→"),
  );
}

/**
 * Which of your habits are not in this, and why.
 *
 * The board scores six things, and anything else somebody tracks is theirs alone. That is a
 * reasonable rule and a terrible surprise: without this line, a habit kept faithfully for a month
 * simply never appears in the standings, and the only available explanation is that the app is
 * broken or the sync is.
 *
 * Only shown to somebody who actually has one, and it names them, because "some habits don't
 * count" sends a person hunting through their own list to work out which.
 */
function offBoardNote(ctx) {
  const mine = [...ctx.state.habits.values()]
    .filter((h) => !h.scored && isTracking(ctx.state, h, ctx.me));
  if (!mine.length) return null;

  return el("p.sec-note", { style: "padding:0 2px" },
    mine.map((h) => h.name).join(", ")
    + (mine.length === 1 ? " isn't" : " aren't")
    + " on the board — the board is the six the group agreed on. "
    + (mine.length === 1 ? "It still counts" : "They still count")
    + " on Today, and the streak is real.");
}

// ---------------------------------------------------------------------------
// Nav
// ---------------------------------------------------------------------------

function nav(ctx) {
  // Embedded, Today and Board are native destinations and the shell is already drawing a bar.
  // Drawing a second one under it is the nested-navigation trap this merge exists to remove.
  if (ctx.embedded) return null;
  return el("nav.nav", { "aria-label": "Sections" },
    TABS.map((t) => el("button.nav-btn", {
      "aria-current": ctx.tab === t.id ? "page" : null,
      onclick: () => ctx.onTab(t.id),
    }, el("span.g", t.glyph), t.label)),
  );
}
