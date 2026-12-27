import { expect, test } from "@playwright/test";

import { readFileSync } from "node:fs";

import { createLoader } from "./fixtures/vm-modules";

import { isStrokeKey } from "@/components/admin/labels/stroke-keys";

import {
  LABEL_SHORTCUT_GROUPS,
  isShortcutSheetKey,
} from "@/components/admin/labels/label-shortcuts";

/**
 * The label console's shortcut sheet (label-shortcuts.ts and its dialog) and
 * the Esc that lets go of a stroke and plays its whole point.
 */

const CONSOLE = readFileSync(
  "src/components/admin/labels/label-console.tsx",
  "utf8",
);
const RAIL = readFileSync(
  "src/components/admin/labels/label-black-rail.tsx",
  "utf8",
);
const DIALOG = readFileSync(
  "src/components/admin/labels/label-shortcuts-dialog.tsx",
  "utf8",
);

const rows = LABEL_SHORTCUT_GROUPS.flatMap((group) => group.items);
const sheetKeys = new Set(rows.map((row) => row.keys.join(" ")));

test.describe("the shortcut sheet", () => {
  test("the twelve essentials first, the rest behind them, every action once", () => {
    expect(LABEL_SHORTCUT_GROUPS.map((g) => g.label)).toEqual([
      "The essentials",
      "The shot",
      "Getting around",
    ]);
    expect(LABEL_SHORTCUT_GROUPS.map((g) => g.more ?? false)).toEqual([
      false,
      true,
      true,
    ]);
    expect(LABEL_SHORTCUT_GROUPS[0].items).toHaveLength(12);
    const actions = rows.map((row) => row.action);
    expect(new Set(actions).size).toBe(actions.length);
  });

  test("every stroke and edit key is on the sheet", () => {
    for (const keys of [
      "F",
      "B",
      "V",
      "O",
      "S",
      "1 2 3 4",
      "C",
      "X",
      "⇧ X",
      "H",
      "T",
      "A",
      "⇧ A",
      "R",
      "⇧ R",
      "⌫",
    ]) {
      expect(sheetKeys, keys).toContain(keys);
    }
    // No key for direction: it is read off the hit and the landing, and a key
    // would move the landing to a guess (the user, 2026-12-26).
    expect(sheetKeys).not.toContain("D");
  });

  test("the console's own keys are on it too: the flag walks, ⌘Z, ⌘ enter, esc and the player's ⇧D ⇧L", () => {
    for (const keys of [
      "space",
      "← →",
      "↑ ↓",
      "Y",
      "N",
      "enter",
      "esc",
      "]",
      "[",
      "⌘ Z",
      "⌘ enter",
      "⇧ D",
      "⇧ L",
      "L",
    ]) {
      expect(sheetKeys, keys).toContain(keys);
    }
    // Left off, though they still work: nothing here is needed to clean a
    // match (the user, 2026-12-27).
    for (const keys of ["⌃ scroll", "M", "⌘ /"]) {
      expect(sheetKeys, keys).not.toContain(keys);
    }
    // `]` walks grey as well now.
    expect(sheetKeys).not.toContain("'");
    expect(sheetKeys).not.toContain(";");
  });

  test("E: forced or unforced, right after Serve, and the only binding on E", () => {
    const shot = LABEL_SHORTCUT_GROUPS.find((g) => g.label === "The shot")!;
    const at = shot.items.findIndex((row) => row.keys.join(" ") === "E");
    expect(shot.items[at]).toEqual({
      keys: ["E"],
      action: "Forced or unforced error",
      note: "On a missed last shot. Again to switch. While asked, forced and on to the next",
    });
    expect(shot.items[at - 1].action).toBe("Serve");
    // One row on the sheet uses E, alone or in a combo.
    expect(rows.filter((row) => row.keys.includes("E"))).toHaveLength(1);
    // No handler but the console's E reads the key: not a stroke key, not the
    // player's ⇧D ⇧L M, and the console's dispatcher names it once.
    expect(isStrokeKey("e")).toBe(false);
    expect(isStrokeKey("E")).toBe(false);
    const video = readFileSync(
      "src/components/admin/labels/label-video.tsx",
      "utf8",
    );
    expect(video).toContain(
      'if (key !== "d" && key !== "l" && key !== "m") return;',
    );
    // Loop is ⇧L and Skip dead time ⇧D; plain L and D are the console's.
    expect(video).toContain(
      'if (event.shiftKey !== (key === "l" || key === "d")) return;',
    );
    expect(CONSOLE.match(/isErrorKindKey\(key\)/g)).toHaveLength(1);
    expect(CONSOLE).not.toMatch(/(lower|key) === "e"/i);
    expect(RAIL).not.toMatch(/key === "e"/i);
  });

  test("legends follow the Kbd rules: word keys lowercase, letters uppercase, one chip per key", () => {
    for (const row of rows) {
      for (const key of row.keys) {
        if (key.length > 1) expect(key, row.action).toBe(key.toLowerCase());
        else expect(key, row.action).toBe(key.toUpperCase());
        expect(key, row.action).not.toContain("+");
      }
    }
  });

  test("⌘ / or Ctrl / opens it, and so does ? alone; nothing else", () => {
    const key = (k: string, mods: Partial<Record<string, boolean>> = {}) =>
      isShortcutSheetKey({
        key: k,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        ...mods,
      });
    expect(key("/", { metaKey: true })).toBe(true);
    expect(key("/", { ctrlKey: true })).toBe(true);
    expect(key("?")).toBe(true);
    expect(key("/")).toBe(false);
    expect(key("?", { metaKey: true })).toBe(false);
    expect(key("/", { metaKey: true, altKey: true })).toBe(false);
    expect(key("k", { metaKey: true })).toBe(false);
  });

  test("the dialog draws Kbd chips at ConfirmDialog's geometry, and the header's keyboard button opens it", () => {
    expect(DIALOG).toContain("<KeyChips keys={shortcut.keys} />");
    expect(DIALOG).toContain('width: "840px"');
    // Shorter than the sheet (a 900px laptop), the list scrolls inside the
    // panel: a clipping column, the list the one part that grows and scrolls.
    expect(DIALOG).toContain('maxHeight: "calc(100dvh - 64px)"');
    expect(DIALOG).toMatch(/"flex flex-col gap-0 overflow-hidden/);
    expect(DIALOG).toMatch(/"min-h-0 flex-1 overflow-y-auto"/);
    expect(DIALOG).toContain("Keyboard shortcuts");
    // Its own button in the header, no longer a row of the ⋯.
    expect(RAIL).toMatch(
      /data-label-rail-shortcuts=""[\s\S]{0,160}onClick=\{onShowShortcuts\}/,
    );
    expect(RAIL).not.toContain('row("Keyboard shortcuts"');
    expect(CONSOLE).toContain("onShowShortcuts={() => setShortcutsOpen(true)}");
    expect(CONSOLE).toContain("isShortcutSheetKey(event)");
  });
});

test.describe("esc on a selected stroke", () => {
  test("goes back to watching from where the film is, never back to the stroke", () => {
    expect(CONSOLE).toContain("letGoOfShot.current(selectedShotId);");
    expect(CONSOLE).toContain("if (owner) watchOn(owner);");
    const on = CONSOLE.slice(CONSOLE.indexOf("function watchOn("));
    const watchOn = on.slice(0, on.indexOf("\n  }\n"));
    // Read on the labels' clock, played with no seek, and left alone outside
    // the point.
    expect(CONSOLE).toContain("return at === null ? null : at + fileOffset;");
    expect(watchOn).toContain("at < film.start || at >= film.stop) return;");
    expect(watchOn).toContain("playFilmWindow({ ...film, start: at }, true);");
    expect(watchOn).not.toContain("seekTo");
    const body = CONSOLE.slice(CONSOLE.indexOf("function watchFrom("));
    const fn = body.slice(0, body.indexOf("\n  }\n"));
    for (const step of [
      "strokes.find((shot) => shot.id === shotId) ?? strokes[0]",
      "setPlacement(NO_PLACEMENT);",
      "holdPoint(point.id);",
      "fromShotId: first.id",
      // From the shot as it is hit, so the next ↓ steps on from it.
      "{ ...film, start: from }",
    ]) {
      expect(fn, step).toContain(step);
    }
    // A flag walk is still on after it.
    expect(fn).not.toContain("leaveFlagWalk");
  });
});

test.describe("esc typed in a cell's field", () => {
  test("cancels the edit and leaves the field, and lets go of nothing else", () => {
    const { escapeLeavesField } = createLoader().load(
      "src/components/admin/labels/label-console.tsx",
    ) as { escapeLeavesField: (target: EventTarget | null) => boolean };
    const from = (selector: string | null) =>
      ({
        closest: (s: string) =>
          selector && s.split(", ").includes(selector) ? {} : null,
      }) as unknown as EventTarget;
    for (const field of [
      "input",
      "textarea",
      "select",
      "[contenteditable='true']",
    ]) {
      expect(escapeLeavesField(from(field)), field).toBe(true);
    }
    // A row, a cell's text or the page: the Esc lets go of the stroke.
    expect(escapeLeavesField(from(null))).toBe(false);
    expect(escapeLeavesField(null)).toBe(false);

    // In the handler: the field is left first (the reverted draft writes
    // nothing on that blur), and only an Esc from outside a field plays the
    // point — so the next Esc, the field left, lets go.
    const handler = CONSOLE.slice(CONSOLE.indexOf("function onEscape("));
    const tail = handler.slice(0, handler.indexOf("\n    }\n"));
    const blur = tail.lastIndexOf("?.blur?.();");
    const guard = tail.indexOf("if (escapeLeavesField(event.target)) return;");
    const letGo = tail.indexOf("letGoOfShot.current(selectedShotId);");
    expect(guard).toBeGreaterThan(-1);
    expect(blur).toBeLessThan(guard);
    expect(guard).toBeLessThan(letGo);
  });
});
