import type { LabelShortcutGroup } from "@/components/admin/labels/label-shortcuts";

/** Keys whose meaning changes, for the table on the page. */
export const CHANGED_KEYS: { key: string; today: string; next: string }[] = [
  {
    key: "C",
    today: "Contact or landing",
    next: "Change the call: in, out, net",
  },
  { key: "D", today: "Drop shot", next: "Change the direction" },
  { key: "X", today: "Flip side", next: "Split the point at this shot" },
  { key: "N", today: "Call it net", next: "No to the question" },
  {
    key: "⌘ enter",
    today: "Mark the point checked",
    next: "Mark it checked and go to the next point",
  },
];

/** The console's sheet as it was before these changes, to compare with. */
export const OLD_GROUPS: readonly LabelShortcutGroup[] = [
  {
    label: "Playback",
    items: [
      { keys: ["space"], action: "Play or pause" },
      { keys: ["←"], action: "Previous point" },
      { keys: ["→"], action: "Next point" },
      { keys: ["⇧", "D"], action: "Skip dead time" },
      { keys: ["⇧", "L"], action: "Loop the point" },
      { keys: ["M"], action: "Mute" },
    ],
  },
  {
    label: "Move around",
    items: [
      { keys: ["↑"], action: "Previous shot" },
      { keys: ["↓"], action: "Next shot" },
      { keys: ["enter"], action: "Open the playing point" },
      {
        keys: ["esc"],
        action: "Let go of the shot",
        note: "Plays the whole point. Again to fold it",
      },
      {
        keys: ["esc"],
        action: "Leave full screen",
        note: "Hold it, in Chrome or Edge. Elsewhere, the exit button",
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
    ],
  },
  {
    label: "Selected shot",
    items: [
      { keys: ["F"], action: "Forehand" },
      { keys: ["B"], action: "Backhand" },
      { keys: ["V"], action: "Volley", note: "Again for a groundstroke" },
      { keys: ["O"], action: "Overhead" },
      { keys: ["S"], action: "Serve", note: "Again to switch 1st and 2nd" },
      {
        keys: ["E"],
        action: "Forced or unforced error",
        note: "On a missed last shot. Again to switch back. While asked, forced and on to the next",
      },
      {
        keys: ["U"],
        action: "Unforced error",
        note: "On a missed last shot. While asked, on to the next",
      },
      {
        keys: ["1", "2", "3", "4"],
        action: "Spin",
        note: "Topspin, flat, backspin, sidespin",
      },
      { keys: ["C"], action: "Contact or landing" },
      { keys: ["X"], action: "Flip side" },
      {
        keys: ["H"],
        action: "Switch hitter",
        note: "To the other player. A serve may ask about the rest of the point",
      },
      { keys: ["T"], action: "Time to this frame" },
      {
        keys: ["N"],
        action: "Net",
        note: "Calls the shot Net. Again for where it landed",
      },
      {
        keys: ["Y"],
        action: "Accept the suggestion",
        note: "The answer marked Y: on the open point, or on the row between points beside it. At a missing-shot row, adds the shot",
      },
      { keys: ["L"], action: "Let", note: "On a serve. Again to undo" },
      {
        keys: ["G"],
        action: "Approach",
        note: "On a rally shot. Again to undo",
        adminOnly: true,
      },
      {
        keys: ["L"],
        action: "Lob",
        note: "On a rally shot. Again to undo",
        adminOnly: true,
      },
      {
        keys: ["D"],
        action: "Drop shot",
        note: "On a rally shot. Again to undo",
        adminOnly: true,
      },
      {
        keys: ["P"],
        action: "Passing shot",
        note: "On a rally shot. Again to undo",
        adminOnly: true,
      },
    ],
  },
  {
    label: "Edit",
    items: [
      {
        keys: ["A"],
        action: "Add shot after",
        note: "With no shot selected, fills the Missing shot? gap",
      },
      { keys: ["⇧", "A"], action: "Add shot before" },
      { keys: ["R"], action: "Reset shot" },
      { keys: ["⇧", "R"], action: "Reset point" },
      { keys: ["⌫"], action: "Delete shot" },
      { keys: ["⌘", "enter"], action: "Mark the point checked" },
      { keys: ["⌘", "Z"], action: "Undo" },
      { keys: ["⌘", "⇧", "Z"], action: "Redo" },
      { keys: ["⌘", "/"], action: "Show this sheet", note: "Or ?" },
    ],
  },
];
