/**
 * Every key the label console reads, as the shortcut sheet lists them
 * (`LabelShortcutsDialog`): the one place the keys are listed. The strip of
 * keys under the court went on 2026-10-26; the sheet replaced it.
 *
 * The handlers live in label-console.tsx (shot keys, ↑ ↓, enter, esc, the
 * flag walks, ⌘Z, ⌘⇧Z, ⌘ enter, ⌘ /) and label-video.tsx (⇧D, ⇧L, M). Key legends
 * follow the DS `Kbd` conventions: word keys lowercase, letters uppercase,
 * arrows as glyphs, each key of a combo its own chip.
 */

export interface LabelShortcut {
  /** One chip per key, in the order they are pressed. */
  keys: readonly string[];
  action: string;
  /** A second line, where the action alone would not say it. */
  note?: string;
  /**
   * An admin's key only: the console ignores it for a labeller, and their
   * sheet and guide leave it out (`shortcutGroupsFor`). None today.
   */
  adminOnly?: boolean;
}

export interface LabelShortcutGroup {
  label: string;
  items: readonly LabelShortcut[];
  /** Behind the sheet's "All shortcuts": not needed to get the job done. */
  more?: boolean;
}

export const LABEL_SHORTCUT_GROUPS: readonly LabelShortcutGroup[] = [
  {
    // What a match is cleaned with, as Check match's sheet opens: the rest
    // waits behind "All shortcuts".
    label: "The essentials",
    items: [
      {
        keys: ["Y"],
        action: "Yes to the question",
        note: "⇧Y gives the other answer, such as Fault",
      },
      {
        keys: ["N"],
        action: "No to the question",
        note: "Or dismiss it, a missing shot too",
      },
      {
        keys: ["⌘", "enter"],
        action: "Check the point",
        note: "And play the next unchecked one, or the next flag after ]",
      },
      {
        keys: ["↑", "↓"],
        action: "Previous or next shot",
        note: "While you watch, the video plays on from it",
      },
      {
        keys: ["enter"],
        action: "Edit the shot that’s playing",
        note: "On a closed point, opens it",
      },
      {
        keys: ["esc"],
        action: "Back to watching",
        note: "The video plays on. Again closes the point",
      },
      {
        keys: ["←", "→"],
        action: "Previous or next point",
      },
      { keys: ["space"], action: "Play or pause" },
      { keys: ["C"], action: "Change the call", note: "In, out, net" },
      {
        keys: ["A"],
        action: "Add a shot",
        note: "After this one, or in the Missing shot? gap",
      },
      {
        keys: ["⌫"],
        action: "Delete the shot",
        note: "And select the next one, or the one before at the end",
      },
      { keys: ["⌘", "Z"], action: "Undo" },
    ],
  },
  {
    // On the selected shot, or the one playing.
    label: "The shot",
    more: true,
    items: [
      {
        keys: ["F"],
        action: "Forehand",
        note: "Forehand volley on “Volley?”",
      },
      {
        keys: ["B"],
        action: "Backhand",
        note: "Backhand volley on “Volley?”",
      },
      { keys: ["V"], action: "Volley", note: "Again for a groundstroke" },
      { keys: ["O"], action: "Overhead" },
      { keys: ["S"], action: "Serve", note: "Again to switch 1st and 2nd" },
      {
        keys: ["E"],
        action: "Forced or unforced error",
        note: "On a missed last shot. Again to switch. While asked, forced and on to the next",
      },
      {
        keys: ["U"],
        action: "Unforced error",
        note: "On a missed last shot. While asked, on to the next",
      },
      {
        keys: ["1", "2", "3", "4"],
        action: "Spin",
        note: "Topspin, flat, backspin, sidespin. Then on to the next shot missing something",
      },
      {
        keys: ["H"],
        action: "Switch hitter",
        note: "To the other player. A serve may ask about the rest of the point",
      },
      { keys: ["T"], action: "Time to this frame" },
      {
        keys: ["L"],
        action: "Let",
        note: "On a serve, or Let on “Let or fault?”. Again to undo",
      },
      { keys: ["⇧", "A"], action: "Add a shot before" },
      {
        keys: ["⇧", "click"],
        action: "Place the other one, hit or landing",
        note: "The court places the hit on the hitter’s half, the landing across",
      },
      {
        keys: ["⌃", "scroll"],
        action: "Zoom the court",
        note: "Or pinch. Scroll to move around it",
      },
      {
        keys: ["X"],
        action: "Split the point here",
        note: "This shot and those after it become the next point",
      },
      {
        keys: ["⇧", "X"],
        action: "Combine two points",
        note: "The pair the hint asks about, or this point and the next",
      },
      { keys: ["R"], action: "Reset the shot" },
      { keys: ["⇧", "R"], action: "Reset the point" },
    ],
  },
  {
    label: "Getting around",
    more: true,
    items: [
      {
        keys: ["]"],
        action: "Next flag",
        note: "Amber first, then grey, then the errors to mark",
      },
      {
        keys: ["["],
        action: "Previous flag",
        note: "Amber first, then grey, then the errors to mark",
      },
      {
        keys: ["esc"],
        action: "Leave full screen",
        note: "Hold it, in Chrome or Edge. Elsewhere, the exit button",
      },
      { keys: ["⇧", "D"], action: "Skip dead time" },
      { keys: ["⇧", "L"], action: "Loop the point" },
      { keys: ["M"], action: "Mute" },
      { keys: ["⌘", "⇧", "Z"], action: "Redo" },
      { keys: ["⌘", "/"], action: "Show this sheet", note: "Or ?" },
    ],
  },
];

/**
 * Whether a key event asks for the sheet: ⌘ / (Ctrl / off a Mac), or ? on its
 * own — some browsers keep ⌘ / for themselves.
 */
export function isShortcutSheetKey(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): boolean {
  if (event.altKey) return false;
  if (event.key === "/") return event.metaKey || event.ctrlKey;
  return event.key === "?" && !event.metaKey && !event.ctrlKey;
}

/**
 * The sheet as `audience` sees it: a labeller's leaves out the admin-only
 * keys.
 */
export function shortcutGroupsFor(
  audience: "admin" | "labeller",
): readonly LabelShortcutGroup[] {
  if (audience === "admin") return LABEL_SHORTCUT_GROUPS;
  return LABEL_SHORTCUT_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.adminOnly),
  }));
}
