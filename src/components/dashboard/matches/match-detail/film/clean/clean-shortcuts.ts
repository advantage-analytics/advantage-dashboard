/**
 * Clean match: the keys the review room reads, as its shortcut sheet lists
 * them. The label console's own keys (`LABEL_SHORTCUT_GROUPS`) where the room
 * does the same thing, the film room's for playback, and each edit key tied
 * to the `RailAction` it needs: a key the reviewer may not use is left off
 * their sheet (a verified match lists forced / unforced alone).
 *
 * The handlers: clean-rail.tsx (shot keys, ↑ ↓, enter, esc, the flag walks,
 * A, Y, L, ⌘Z, ⌘⇧Z, ⌘ enter, ⌘ /) and film-fullscreen.tsx (playback).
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

const GROUPS: readonly { label: string; items: readonly CleanShortcut[] }[] = [
  {
    label: "Playback",
    items: [
      { keys: ["space"], action: "Play or pause" },
      { keys: ["←"], action: "Previous point" },
      { keys: ["→"], action: "Next point" },
      { keys: ["⇧", "←"], action: "Back 5 seconds" },
      { keys: ["⇧", "→"], action: "Forward 5 seconds" },
      { keys: ["⇧", "D"], action: "Skip dead time" },
      { keys: ["⇧", "L"], action: "Loop the point" },
      { keys: ["M"], action: "Mute" },
      { keys: ["<", ">"], action: "Slower or faster" },
    ],
  },
  {
    label: "Move around",
    items: [
      { keys: ["↑"], action: "Previous shot" },
      { keys: ["↓"], action: "Next shot" },
      { keys: ["enter"], action: "Go to the playing point's start" },
      {
        keys: ["esc"],
        action: "Let go of the shot",
        note: "Plays the whole point. Again to hide the list",
      },
      {
        keys: ["]"],
        action: "Next score flag",
        note: "With none open, the next error to mark",
      },
      {
        keys: ["["],
        action: "Previous score flag",
        note: "With none open, the previous error to mark",
      },
      { keys: ["'"], action: "Next data flag" },
      { keys: [";"], action: "Previous data flag" },
      { keys: ["P"], action: "Show or hide the list" },
    ],
  },
  {
    label: "Selected shot",
    items: [
      { keys: ["F"], action: "Forehand", needs: "stroke" },
      { keys: ["B"], action: "Backhand", needs: "stroke" },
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
        keys: ["E"],
        action: "Forced or unforced error",
        note: "On a missed last shot. Again to switch back",
        needs: "errorKind",
      },
      {
        keys: ["U"],
        action: "Unforced error",
        note: "On a missed last shot",
        needs: "errorKind",
      },
      {
        keys: ["1", "2", "3", "4"],
        action: "Spin",
        note: "Topspin, flat, backspin, sidespin",
        needs: "spin",
      },
      {
        keys: ["C"],
        action: "Contact or landing",
        note: "On a picked shot: which end a click on the court moves",
        needs: "positions",
      },
      {
        keys: ["H"],
        action: "Switch hitter",
        note: "To the other player",
        needs: "hitter",
      },
      {
        keys: ["N"],
        action: "Net",
        note: "Calls the shot Net. Again for where it landed",
        needs: "result",
      },
      {
        keys: ["L"],
        action: "Let",
        note: "On a serve. Again to undo",
        needs: "result",
      },
      {
        keys: ["Y"],
        action: "Accept the suggestion",
        note: "The answer on the open point's question",
      },
    ],
  },
  {
    label: "Edit",
    items: [
      { keys: ["A"], action: "Add shot after", needs: "addShot" },
      { keys: ["⇧", "A"], action: "Add shot before", needs: "addShot" },
      { keys: ["⌫"], action: "Delete shot", needs: "deleteShot" },
      { keys: ["R"], action: "Reset shot", needs: "resetShot" },
      { keys: ["⇧", "R"], action: "Reset point", needs: "resetPoint" },
      { keys: ["⌘", "enter"], action: "Mark the point checked" },
      { keys: ["⌘", "Z"], action: "Undo" },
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
    label: group.label,
    items: group.items
      .filter((item) => !item.needs || allows({ permissions }, item.needs))
      .map(({ needs: _needs, ...item }) => item),
  })).filter((group) => group.items.length > 0);
}
