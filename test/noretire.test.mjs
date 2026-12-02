// noretire.test.mjs — no screen retires a group's habit.
//
// What a group tracks is the group's to settle, so the screens do not retire a habit: not Settings,
// not the shared-habit editor behind "Edit the shared habit", not the current screens' menu. The
// engine still replays a retire event (an older phone can send one, and the log keeps it), and the
// store keeps its function for that; this is the guard that a screen does not call it again.
// What a screen SHOWS is tested in the browser (e2e/noretire.spec.mjs).

/* eslint-disable security/detect-non-literal-fs-filename --
   This guard reads this project's own source files, by paths it walks itself from js/ui: nothing a
   user or the network can influence reaches an fs call here. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { failures.push({ name, err }); }
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : path.endsWith(".js") ? [path] : [];
  });
}
const screens = [...walk(join(root, "js", "ui")), join(root, "js", "app.js")];
const read = (path) => readFileSync(path, "utf8");
const rel = (path) => path.slice(root.length + 1).replace(/\\/g, "/");

test("no screen imports or calls the store's deleteHabit", () => {
  const callers = screens.filter((p) => /\bdeleteHabit\b/.test(read(p))).map(rel);
  assert.deepEqual(callers, []);
});

test("no screen emits the retire event itself", () => {
  const emitters = screens.filter((p) => /ev\.deleteHabit|HABIT_DELETE|habit_def_delete/.test(read(p))).map(rel);
  assert.deepEqual(emitters, []);
});

test("no screen offers a button to retire or delete a habit", () => {
  const offers = screens.filter((p) => /"(Retire this habit|Delete this habit|Retire it|Delete it)"/.test(read(p))).map(rel);
  assert.deepEqual(offers, []);
});

test("and the screens still know how to bring back a habit an older phone retired", () => {
  // Adding a habit that matches a retired one offers to restore it: that stays, for habits already retired.
  assert.ok(/matchRetired/.test(read(join(root, "js", "ui", "editor.js"))), "the restore offer is still in the editor");
});

if (failures.length) {
  for (const { name, err } of failures) {
    console.error("\n✗ " + name);
    console.error("  " + (err && err.message ? err.message.split("\n").join("\n  ") : err));
  }
  console.error("\n" + failures.length + " failed, " + passed + " passed\n");
  process.exit(1);
}
console.log("✓ no screen retires a group's habit: " + passed + " tests passed");
