import { expect, test } from "@playwright/test";

import { readFileSync } from "node:fs";

import { USER_REVIEW_ACTIONS } from "@/components/admin/labels/label-row-parts";
import { cleanShortcutGroups } from "@/components/dashboard/matches/match-detail/film/clean/clean-shortcuts";

/**
 * Clean match's keys: the room reads the label console's, and its sheet
 * lists only what this reviewer may do.
 */

const RAIL = readFileSync(
  "src/components/dashboard/matches/match-detail/film/clean/clean-rail.tsx",
  "utf8",
);
const COURT = readFileSync(
  "src/components/dashboard/matches/match-detail/film/clean/clean-court-overlay.tsx",
  "utf8",
);
const ROOM = readFileSync(
  "src/components/dashboard/matches/match-detail/film/film-fullscreen.tsx",
  "utf8",
);

const keysOf = (groups: ReturnType<typeof cleanShortcutGroups>) =>
  groups.flatMap((g) => g.items.map((i) => i.keys.join("+")));

test.describe("Check match shortcuts", () => {
  test("a reviewer's sheet lists the console's edit keys", () => {
    const keys = keysOf(cleanShortcutGroups(USER_REVIEW_ACTIONS));
    for (const key of [
      "F",
      "B",
      "S",
      "1+2+3+4",
      "H",
      "N",
      "L",
      "C",
      "⌫",
      "Y",
      "D",
      "⇧+Click",
      "R",
      "↑+↓",
      "esc",
      "]",
      "⌘+Z",
      "⌘+/",
    ]) {
      expect(keys, key).toContain(key);
    }
    // A shot the analysis missed can be added, after or before the one picked.
    expect(keys).toContain("A");
    expect(keys).toContain("⇧+A");
    // One walk through what is left, not two; a point's reset is its menu's.
    for (const gone of ["'", ";", "enter", "P", "⇧+R"]) {
      expect(keys, gone).not.toContain(gone);
    }
    // X cuts the point at the picked shot (the console's X retimes; the
    // room never does).
    expect(keys).toContain("X");
    // Nor forced / unforced: a later step, once the match is clean.
    expect(keys).not.toContain("E");
    expect(keys).not.toContain("U");
  });

  test("the sheet opens on ten essentials, the rest behind All shortcuts", () => {
    const groups = cleanShortcutGroups(USER_REVIEW_ACTIONS);
    const first = groups.filter((g) => !g.more);
    expect(first.map((g) => g.label)).toEqual(["The essentials"]);
    expect(first[0].items.map((i) => i.keys.join("+"))).toEqual([
      "Y",
      "N",
      "⌘+enter",
      "↑+↓",
      "←+→",
      "space",
      "C",
      "A",
      "⌫",
      "⌘+Z",
    ]);
    expect(groups.filter((g) => g.more).map((g) => g.label)).toEqual([
      "The shot",
      "Getting around",
    ]);
  });

  test("the sheet is black in the room, and All shortcuts folds open", () => {
    const dialog = readFileSync(
      "src/components/admin/labels/label-shortcuts-dialog.tsx",
      "utf8",
    );
    expect(RAIL).toMatch(/<LabelShortcutsDialog\s+dark\s/);
    expect(dialog).toContain("dark = false");
    // Folded, its keys are out of reach; still under reduced motion.
    expect(dialog).toContain("inert={!showMore}");
    expect(dialog).toContain("transition-[grid-template-rows,opacity]");
    expect(dialog).toContain("motion-reduce:transition-none");
  });

  test("a verified match's sheet lists no edits", () => {
    const keys = keysOf(cleanShortcutGroups(new Set()));
    for (const key of ["E", "U", "F", "H", "L", "A", "R", "C", "D"]) {
      expect(keys, key).not.toContain(key);
    }
  });

  test("the room handles every key its sheet lists", () => {
    for (const handled of [
      "isShortcutSheetKey(e)",
      'key === "ArrowUp"',
      'key === "Escape"',
      'key === "Enter"',
      "isLetKey(key)",
      'lower === "a"',
      "ACCEPT_KEY",
      "REFUSE_KEY",
      "isStrokeKey(key)",
      'lower === "h"',
      "s.callShot",
      'lower === "d"',
      'lower === "c"',
      'lower === "x"',
      'lower === "r"',
      "check(point.id, checks)",
    ]) {
      expect(RAIL, handled).toContain(handled);
    }
    // ⇧ Click is the court's own: a click's end is read off the half clicked.
    expect(COURT).toContain("courtClickEnd(p.y < 50, hitterTop, flip, target)");
    expect(RAIL).toContain("onShowShortcuts");
    expect(ROOM).toContain("onLetGo={held ? letGoOfCleanShot : null}");
  });
});
