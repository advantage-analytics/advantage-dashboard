/**
 * Clean match: the keys the review room reads, as its shortcut sheet lists
 * them. The label console's own keys (`LABEL_SHORTCUT_GROUPS`) where the room
 * does the same thing, the film room's for playback, and each edit key tied
 * to the `RailAction` it needs: a key the reviewer may not use is left off
 * their sheet (a verified match lists no edits).
 *
 * Ten essentials first, the rest behind "All shortcuts": a cleaner answers
 * questions and fixes calls, and the console's forty keys buried the ten
 * that does (2026-12-18).
 *
 * The handlers: clean-rail.tsx (shot keys, ↑ ↓, esc, the walk through what
 * is left to check, A, X, Y, L, ⌘Z, ⌘⇧Z, ⌘ enter, ⌘ /) and film-fullscreen.tsx
 * (playback).
 */

import {
  allows,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import type {
  LabelShortcut,
  LabelShortcutGroup,
} from "@/components/admin/labels/label-shortcuts";

type CleanShortcut = LabelShortcut & { needs?: RailAction };

const GROUPS: readonly (Omit<LabelShortcutGroup, "items"> & {
  items: readonly CleanShortcut[];
})[] = [
  {
    // What a cleaning is done with: answer, check, move, fix a call, add or
    // take out a shot. The sheet opens on these alone.
    label: "The essentials",
    wide: true,
    items: [
      {
        keys: ["Y"],
        action: "Yes to the question",
        note: "The one on the open point",
      },
      { keys: ["N"], action: "No to the question" },
      {
        keys: ["⌘", "enter"],
        action: "Check the point",
        note: "And go to the next one",
      },
      { keys: ["↑", "↓"], action: "Previous or next shot" },
      { keys: ["←", "→"], action: "Previous or next point" },
      { keys: ["space"], action: "Play or pause" },
      {
        keys: ["C"],
        action: "Change the call",
        note: "In, out, net",
        needs: "result",
      },
      { keys: ["A"], action: "Add a shot", needs: "addShot" },
      { keys: ["⌫"], action: "Delete the shot", needs: "deleteShot" },
      { keys: ["⌘", "Z"], action: "Undo" },
    ],
  },
  {
    label: "The shot",
    more: true,
    items: [
      {
        keys: ["F"],
        action: "Forehand",
        note: "Forehand volley on “Volley?”",
        needs: "stroke",
      },
      {
        keys: ["B"],
        action: "Backhand",
        note: "Backhand volley on “Volley?”",
        needs: "stroke",
      },
      {
        keys: ["V"],
        action: "Volley",
        note: "Again for a groundstroke",
        needs: "stroke",
      },
      { keys: ["O"], action: "Overhead", needs: "stroke" },
      {
        keys: ["S"],
        action: "Serve",
        note: "Again to switch 1st and 2nd",
        needs: "stroke",
      },
      {
        keys: ["1", "2", "3", "4"],
        action: "Spin",
        note: "Topspin, flat, backspin, sidespin",
        needs: "spin",
      },
      {
        keys: ["D"],
        action: "Change the direction",
        needs: "positions",
      },
      {
        keys: ["H"],
        action: "Switch hitter",
        needs: "hitter",
      },
      {
        keys: ["L"],
        action: "Let",
        note: "On a serve. Again to undo",
        needs: "result",
      },
      {
        keys: ["⇧", "A"],
        action: "Add a shot before",
        needs: "addShot",
      },
      {
        keys: ["⇧", "Click"],
        action: "Place the other one, hit or landing",
        note: "The court places the hit on the hitter's half, the landing across",
        needs: "positions",
      },
      {
        keys: ["X"],
        action: "Split the point here",
        note: "This shot and those after it become the next point",
        needs: "splitPoint",
      },
      { keys: ["R"], action: "Reset the shot", needs: "resetShot" },
    ],
  },
  {
    label: "Getting around",
    more: true,
    items: [
      { keys: ["]"], action: "Next thing to check" },
      { keys: ["["], action: "Previous thing to check" },
      {
        keys: ["esc"],
        action: "Let go of the shot",
        note: "Plays the whole point",
      },
      { keys: ["⇧", "←"], action: "Back 5 seconds" },
      { keys: ["⇧", "→"], action: "Forward 5 seconds" },
      { keys: ["<", ">"], action: "Slower or faster" },
      { keys: ["⇧", "L"], action: "Loop the point" },
      { keys: ["⇧", "D"], action: "Skip dead time" },
      { keys: ["M"], action: "Mute" },
      { keys: ["⌘", "⇧", "Z"], action: "Redo" },
      { keys: ["⌘", "/"], action: "Show this sheet", note: "Or ?" },
    ],
  },
];

/** The room's sheet for a reviewer with `permissions`. */
export function cleanShortcutGroups(
  permissions: ReadonlySet<RailAction>,
): LabelShortcutGroup[] {
  return GROUPS.map((group) => ({
    ...group,
    items: group.items
      .filter((item) => !item.needs || allows({ permissions }, item.needs))
      .map(({ needs: _needs, ...item }) => item),
  })).filter((group) => group.items.length > 0);
}
