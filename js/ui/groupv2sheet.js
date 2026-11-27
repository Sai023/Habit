// ui/groupv2sheet.js — the v2 Group layer (the menu, in the layered frame).
//
// The group's name and size, then two lists: Habits (each with its rule in words and whether you
// are in; tap to edit the shared habit) and People. Retired habits sit under the live ones with
// their history kept and a way back. The words are groupv2.js (tested).

import { el } from "../dom.js";
import { openSheet } from "./sheet.js";
import { layerHeader } from "./layer.js";
import { groupSub, habitRows, retiredRows, peopleRows } from "../groupv2.js";
import { duplicateGroups, mergeTarget, countMemberLogs } from "../roster.js";

export function openGroupSheet(host, {
  state, me, today, onEditHabit, onEditGoals, onInvite, onMergeMember, onRestoreHabit = null,
  onOpenSettings = null, embedded = false, onClosed, v2On = true, onToggleV2 = null, onOpenMe = null,
}) {
  const sheet = openSheet(host, { onClose: () => { if (onClosed) onClosed(); }, variant: "v2" });
  const name = (state.meta && state.meta.name) || "Your group";
  let segment = "habits";
  const handOffTo = (open) => { sheet.close(); open(); };

  function habitsList() {
    const rows = habitRows(state, me, today);
    const retired = retiredRows(state);
    return [
      rows.length
        ? el("div.v2-list", rows.map((r) => el("button.v2-list-row", {
            type: "button", onclick: () => handOffTo(() => onEditHabit(r.habitId)),
            "aria-label": r.name + ", " + r.sub + ", " + r.status + ". Edit the shared habit",
          },
            el("span.v2-list-text", el("b", r.name), el("span", r.sub)),
            el("span.v2-list-value" + (r.status === "In" ? "" : ".is-off"), r.status))))
        : el("p.v2-me-empty", "Nothing tracked yet. Add the first one and the group can start showing up for it."),
      el("div.v2-actions-row.v2-group-actions",
        el("button.v2-quiet", { type: "button", onclick: () => handOffTo(() => onEditGoals()) }, "My goals"),
        el("button.v2-cta", { type: "button", onclick: () => handOffTo(() => onEditHabit(null)) }, "Add a habit")),
      retired.length
        ? [
            el("div.v2-sec-head.v2-group-retired", el("b", "Retired"), el("span", "history kept")),
            el("div.v2-list", retired.map((r) => el("div.v2-list-row.is-static",
              el("span.v2-list-text", el("b", r.name), el("span", r.sub)),
              onRestoreHabit
                ? el("button.v2-pill.is-outline", {
                    type: "button",
                    onclick: async () => {
                      const { confirmSheet } = await import("./confirmsheet.js");
                      const sure = await confirmSheet(document.body, {
                        title: "Bring back " + r.name + "?",
                        body: "It comes back for the whole group under its old id, so every entry logged against it returns with it.",
                        confirmLabel: "Bring it back",
                        cancelLabel: "Leave it retired",
                        v2: true,
                      });
                      if (sure) { sheet.close(); await onRestoreHabit(r.habitId, r.def); }
                    },
                  }, "Bring back")
                : null))),
          ]
        : null,
    ];
  }

  function peopleList() {
    const people = peopleRows(state, me);
    const members = [...state.members.values()].map((m) => ({ ...m, logged: countMemberLogs(state, m.memberId) }));
    return [
      el("div.v2-list", people.map((p) => el("div.v2-list-row.is-static",
        el("span.v2-avatar" + (p.isMe ? ".is-me" : ""), p.name.charAt(0).toUpperCase()),
        el("span.v2-list-text", el("b", p.isMe && !/^you$/i.test(p.name) ? p.name + " (you)" : p.name), el("span", p.sub))))),
      // Same person on more than one id (a rejoin or a reinstall): the repair, only while needed.
      onMergeMember ? duplicateGroups(members).map((g) => mergeOffer(g, onMergeMember, sheet)) : null,
    ];
  }

  function paint() {
    sheet.paint(
      el("div.v2-group",
        layerHeader({ title: name, sub: groupSub(state), onClose: () => sheet.close(), grabber: false }),
        el("div.log-mode.v2-seg", { role: "tablist", "aria-label": "Group" },
          [["habits", "Habits"], ["people", "People"]].map(([id, label]) => el("button.log-mode-btn" + (segment === id ? ".on" : ""), {
            type: "button", role: "tab", "aria-selected": segment === id ? "true" : "false",
            onclick: () => { segment = id; paint(); },
          }, label))),
        segment === "habits" ? habitsList() : peopleList(),
        onInvite ? el("button.v2-quiet.is-block.v2-group-invite", { type: "button", onclick: () => handOffTo(() => onInvite()) }, "Invite someone") : null,
        el("div.v2-board-links",
          embedded && onOpenSettings ? el("button.v2-link", { type: "button", onclick: () => handOffTo(() => onOpenSettings()) }, "Settings") : null,
          onOpenMe ? el("button.v2-link", { type: "button", onclick: () => handOffTo(() => onOpenMe()) }, "Me (preview)") : null,
          onToggleV2 ? el("button.v2-link", { type: "button", onclick: () => handOffTo(() => onToggleV2(!v2On)) }, v2On ? "Back to the current screens" : "Try the new screens") : null,
        ),
      ),
    );
  }

  paint();
  return sheet;
}

/** The offer to fold one person's extra ids into the one that has logged the most. */
function mergeOffer(group, onMergeMember, sheet) {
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
        const { confirmSheet } = await import("./confirmsheet.js");
        sheet.close();
        const sure = await confirmSheet(document.body, {
          title: "Merge into one " + who + "?",
          body: "Their logs, streaks and board history combine under one person. Nothing is deleted, but it is not undone from inside the app.",
          confirmLabel: "Merge",
          cancelLabel: "Leave separate",
          v2: true,
        });
        if (sure) for (const m of others) await onMergeMember(m.memberId, primary.memberId);
      },
    }, "Merge"),
  );
}
