// ui/settingssheet.js — the one Settings screen: the group, this phone and the app, searchable.
//
// What is on it and how search works is settings.js (tested); this draws it. It stays open under
// whatever it opens, so closing that returns here, and takes new values from the app as they
// arrive (update). People, Retired habits and "which habit?" are pages inside it, with a way back.

import { el, render } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { settingsModel, searchSettings, searchClosest } from "../settings.js";
import { groupSub, habitRows, retiredRows, peopleRows } from "../groupv2.js";
import { duplicateGroups, mergeTarget, countMemberLogs } from "../roster.js";
import { habitHues, hueClass } from "../habitcolour.js";

const SVG = "http://www.w3.org/2000/svg";

function chevron() {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, String(v));
  }
  const line = document.createElementNS(SVG, "polyline");
  line.setAttribute("points", "9 18 15 12 9 6");
  svg.append(line);
  return el("span.v2-set-go", { "aria-hidden": "true" }, svg);
}

const dot = (hue) => (hue ? el("i.v2-dot." + hueClass(hue), { "aria-hidden": "true" }) : null);

/** The first characters of a long query, whole characters only, so an emoji is never split. */
const shorten = (text, n = 30) => {
  const chars = [...text];
  return chars.length > n ? chars.slice(0, n).join("") + "…" : text;
};

/**
 * [data] is settingsModel's input: { state, me, today, caps, phone, pause }.
 * [actions]: goals(habitId|null), editHabit(habitId|null), invite(), merge(from, into),
 * restore(habitId, def), travel(), seasons(), scoring(), screens(), me(), phone(page).
 * Returns { update(data), close }.
 */
export function openSettingsSheet(host, { data, actions, onClosed }) {
  let now = data;
  let page = "main";       // main | people | retired | shared
  let query = "";
  let list = null;         // what search redraws on the main page; the box above it is left alone
  let box = null;          // the search box, so clearing can put the cursor back in it
  let note = null;         // what a screen reader is told about the results
  let mainScroll = 0;      // where the main page was read to, for coming back to it

  const sheet = openSheet(host, {
    variant: "v2.v2-settings-sheet",
    label: "Settings",
    onBack: stepBack,
    onClose: () => { if (onClosed) onClosed(); },
  });
  const panel = () => sheet.layer.querySelector(".sheet");
  const announce = (text) => { if (note) note.textContent = text; };

  /** Where a screen reader starts reading: the title of whatever is now on show. */
  function focusTitle() {
    const title = sheet.layer.querySelector(".v2-head-title");
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }

  /** Back and Escape leave a page, then clear the search; only then do they close the screen. */
  function stepBack() {
    if (page !== "main") { go("main"); return true; }
    if (query) { query = ""; paint(); return true; }
    return false;
  }

  function go(to) {
    if (page === "main" && panel()) mainScroll = panel().scrollTop;
    page = to;
    paint();
    focusTitle();
    if (panel()) panel().scrollTop = to === "main" ? mainScroll : 0;
  }

  function clearSearch() {
    query = "";
    if (box) box.value = "";
    fill();
    if (box) box.focus();
  }

  /** What a tapped row does: a page in here, a switch of screens, or something the app opens. */
  function open(action) {
    switch (action.kind) {
      case "people": case "retired": case "shared": go(action.kind); return;
      case "screens": sheet.close(); actions.screens(); return;
      case "me": sheet.close(); actions.me(); return;
      case "goal": actions.goals(action.habitId); return;
      case "goals": actions.goals(null); return;
      case "habit-new": actions.editHabit(null); return;
      case "phone": actions.phone(action.page); return;
      case "invite": actions.invite(); return;
      case "travel": actions.travel(); return;
      case "seasons": actions.seasons(); return;
      case "scoring": actions.scoring(); return;
      default:
    }
  }

  const rowEl = (r, second = r.sub) => el("button.v2-list-row.v2-set-row" + (r.danger ? ".is-danger" : ""), {
    type: "button", "data-setting": r.id, onclick: () => open(r.action),
  },
    dot(r.hue),
    el("span.v2-list-text", el("b", r.title), second ? el("span", second) : null),
    r.value != null ? el("span.v2-list-value" + (r.off ? ".is-off" : ""), r.value) : null,
    chevron());

  const statusEl = (s) => (!s ? null : el("button.v2-set-status" + (s.ok ? "" : ".is-warn"), { type: "button", onclick: () => open(s.action) },
    el("i.v2-set-status-dot", { "aria-hidden": "true" }),
    el("span.v2-list-text", el("b", s.title), s.sub ? el("span", s.sub) : null),
    chevron()));

  /**
   * The list under the search box: every section, or what answers the search. Nothing with every
   * word shows the closest, said to be so; nothing at all says so and offers the way back.
   */
  function fill() {
    const model = settingsModel(now);
    const asked = query.trim();
    if (!asked) {
      announce("");
      render(list, statusEl(model.status), model.sections.map((s) => el("section.v2-set-section",
        s.title ? el("div.v2-sec-head", el("b", { role: "heading", "aria-level": "3" }, s.title)) : null,
        el("div.v2-list", s.rows.map((r) => rowEl(r))))));
      return;
    }
    const found = searchSettings(model.index, query);
    if (found.length) {
      announce(found.length === 1 ? "1 setting found" : found.length + " settings found");
      render(list, el("div.v2-list.v2-set-results", found.map((entry) => rowEl(entry, entry.path))));
      return;
    }
    const close = searchClosest(model.index, query);
    if (close.length) {
      announce("No exact match. " + close.length + " closest " + (close.length === 1 ? "setting" : "settings") + " shown");
      render(list,
        el("p.v2-set-hint", "Closest matches"),
        el("div.v2-list.v2-set-results", close.map((entry) => rowEl(entry, entry.path))));
      return;
    }
    announce("No settings match");
    render(list, el("div.v2-set-none",
      el("p", "No settings match “" + shorten(asked) + "”"),
      el("p", "Try one word, like “invite” or “travel”."),
      el("button.v2-link", { type: "button", onclick: clearSearch }, "Clear search")));
  }

  const groupName = () => (now.state.meta && now.state.meta.name) || "Your group";
  const subTitle = () => groupName() + " · " + groupSub(now.state);

  function mainPage() {
    list = el("div.v2-set-list");
    note = el("p.v2-sr", { role: "status", "aria-live": "polite" });
    box = el("input.v2-set-search", {
      type: "search", "aria-label": "Search settings", placeholder: "Search settings",
      autocomplete: "off", enterkeyhint: "search", value: query,
      oninput: (e) => {
        query = e.target.value;
        fill();
        // A new search starts at its best answer, not wherever the list happened to be scrolled to.
        if (panel()) panel().scrollTop = 0;
      },
      // Enter is "done typing": the keyboard goes, and the answers stay.
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } },
    });
    fill();
    return [
      layerHeader({ title: "Settings", sub: subTitle(), onClose: () => sheet.close(), grabber: false }),
      el("div.v2-set-searchbar", box),
      note,
      list,
    ];
  }

  // ---- the pages inside it ----------------------------------------------------

  async function sure(options) {
    const { confirmSheet } = await import("./confirmsheet.js");
    return confirmSheet(document.body, { ...options, v2: true });
  }

  /** The offer to fold one person's extra ids into the one that has logged the most. */
  function mergeOffer(group) {
    const primary = mergeTarget(group);
    const others = group.filter((m) => m.memberId !== primary.memberId);
    const who = primary.name || "them";
    return el("div.v2-alert.v2-group-merge",
      el("span.v2-alert-text",
        el("b", group.length + " people called " + who),
        el("span", "Probably the same person on more than one phone or install.")),
      el("button.v2-pill.is-outline", {
        type: "button",
        onclick: async () => {
          const yes = await sure({
            title: "Merge into one " + who + "?",
            body: "Their logs, streaks and board history combine under one person. Nothing is deleted, but it is not undone from inside the app.",
            confirmLabel: "Merge",
            cancelLabel: "Leave separate",
          });
          if (yes) for (const m of others) await actions.merge(m.memberId, primary.memberId);
        },
      }, "Merge"),
    );
  }

  function peopleList() {
    const members = [...now.state.members.values()].map((m) => ({ ...m, logged: countMemberLogs(now.state, m.memberId) }));
    return [
      el("div.v2-list", peopleRows(now.state, now.me).map((p) => el("div.v2-list-row.is-static",
        el("span.v2-avatar" + (p.isMe ? ".is-me" : ""), p.name.charAt(0).toUpperCase()),
        el("span.v2-list-text", el("b", p.isMe && !/^you$/i.test(p.name) ? p.name + " (you)" : p.name), el("span", p.sub))))),
      // Same person on more than one id (a rejoin or a reinstall): the repair, only while needed.
      duplicateGroups(members).map(mergeOffer),
    ];
  }

  function retiredList() {
    return el("div.v2-list", retiredRows(now.state).map((r) => el("div.v2-list-row.is-static",
      el("span.v2-list-text", el("b", r.name), el("span", r.sub)),
      el("button.v2-pill.is-outline", {
        type: "button",
        onclick: async () => {
          const yes = await sure({
            title: "Bring back " + r.name + "?",
            body: "It comes back for the whole group under its old id, so every entry logged against it returns with it.",
            confirmLabel: "Bring it back",
            cancelLabel: "Leave it retired",
          });
          if (yes) await actions.restore(r.habitId, r.def);
        },
      }, "Bring back"))));
  }

  /** "Edit a shared habit" found by search: which one? */
  function sharedList() {
    const hues = habitHues(now.state);
    const rows = habitRows(now.state, now.me, now.today);
    if (!rows.length) return el("p.v2-set-none", "No habits yet. Add the first one from Settings.");
    return el("div.v2-list", rows.map((h) => el("button.v2-list-row.v2-set-row", {
      type: "button", "data-habit": h.habitId, onclick: () => actions.editHabit(h.habitId),
    },
      dot(hues.get(h.habitId)),
      el("span.v2-list-text", el("b", h.name), el("span", h.sub)),
      chevron())));
  }

  const PAGES = {
    people: { title: "People", sub: groupName, body: peopleList },
    retired: { title: "Retired habits", sub: () => "Their history is kept", body: retiredList },
    shared: { title: "Edit a shared habit", sub: () => "Changes it for the whole group", body: sharedList },
  };

  function subPage() {
    const p = PAGES[page];
    return [
      layerHeader({ title: p.title, sub: p.sub(), onBack: () => go("main"), backLabel: "Back to Settings", onClose: () => sheet.close(), grabber: false }),
      el("div.v2-set-page", p.body()),
    ];
  }

  function paint() {
    sheet.paint(el("div.v2-settings", page === "main" ? mainPage() : subPage()));
  }

  /** New data: a sync, a saved change, or the phone saying what its pages are set to now. */
  function update(next) {
    now = next;
    if (page === "retired" && !retiredRows(now.state).length) { go("main"); return; }
    if (page !== "main" || !list || !list.isConnected) { paint(); return; }
    // The list is redrawn and the search box is left alone, so typing is never interrupted.
    fill();
    const sub = sheet.layer.querySelector(".v2-head-sub");
    if (sub) sub.textContent = subTitle();
  }

  paint();
  focusTitle();
  return { update, close: sheet.close };
}
