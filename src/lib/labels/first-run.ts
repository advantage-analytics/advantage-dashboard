/**
 * What the label console tells someone once: a five-step tour on a first
 * login, or What's new for an analyst who knew the console before
 * `LABEL_NEWS_AT`. Both open again from the rail header's ⋯.
 *
 * Plain data and one pure rule; `LabelFirstRun` draws it and
 * `getLabelFirstRun` reads who has seen what.
 */

export type LabelFirstRunKind = "tour" | "news";

/**
 * When the news below reaches the labellers: the release that carries it, not
 * the day it was written. Move it when the list changes, and if that release
 * moves: everyone who worked before it, and has not closed What's new since,
 * sees it once.
 */
export const LABEL_NEWS_AT = "2026-12-29T18:00:00Z";

/** A key and what it does, in the words its button on the rail uses. */
export interface LabelKeyHint {
  label: string;
  /** One glyph per key, as `KeyCaps` takes them. */
  keys: string;
}

export interface LabelTourStep {
  /** Where the step points: the first of these the console is showing. */
  targets: readonly string[];
  side: "right" | "bottom";
  align: "start" | "center" | "end";
  title: string;
  body: string;
  keys?: readonly LabelKeyHint[];
}

export const LABEL_TOUR_STEPS: readonly LabelTourStep[] = [
  {
    targets: ["[data-label-rail-to-check]"],
    side: "bottom",
    align: "start",
    title: "Flags show where to look",
    body: "Amber points are the most likely to be wrong, so watch them closely. A point’s flags are asked in the order of the rally.",
    keys: [{ label: "Next flag", keys: "]" }],
  },
  {
    targets: ["[data-point-hint]", "[data-mark-chip]"],
    side: "bottom",
    align: "end",
    title: "Answer on the row",
    body: "Watch the clip, then pick an answer. Each answer shows its key.",
    keys: [
      { label: "Yes", keys: "Y" },
      { label: "No", keys: "N" },
    ],
  },
  {
    targets: ["[data-label-black-court]"],
    side: "right",
    align: "center",
    title: "Fix a shot",
    body: "Pick the shot, change its call, or click the court to place the ball.",
    keys: [
      { label: "Change the call", keys: "C" },
      { label: "Hold to switch hit and landing", keys: "⇧" },
    ],
  },
  {
    targets: ["[data-game-menu]"],
    side: "bottom",
    align: "start",
    title: "Fix a whole game",
    body: "Click its name to switch the server, combine it with another game, or make it a tiebreak.",
  },
  {
    targets: ['[data-check-row][aria-pressed="false"]', "[data-check-row]"],
    side: "bottom",
    align: "end",
    title: "Check each point",
    body: "Watch it, flagged or not, then check it and the next one plays. Publish turns blue when nothing is left.",
    keys: [{ label: "This point is right", keys: "⌘↵" }],
  },
];

export interface LabelNewsItem {
  title: string;
  body: string;
  keys?: readonly LabelKeyHint[];
}

export interface LabelNewsGroup {
  heading: string;
  items: readonly LabelNewsItem[];
}

/** Two columns: how a point is checked now, then what moved or was added. */
export const LABEL_NEWS: readonly LabelNewsGroup[] = [
  {
    heading: "Checking a point",
    items: [
      {
        title: "Finish a point in one visit",
        body: "Answer its flags in rally order, then check it. Grey flags you skip stay open.",
        keys: [{ label: "Check", keys: "⌘↵" }],
      },
      {
        title: "Fix a shot as it plays",
        body: "↑ ↓ jump between shots. Shot keys and court clicks change the highlighted one.",
        keys: [
          { label: "Delete", keys: "⌫" },
          { label: "Back to watching", keys: "esc" },
        ],
      },
      {
        title: "Mark errors as you check",
        body: "A point that ends in an error asks until you answer.",
        keys: [
          { label: "Forced", keys: "E" },
          { label: "Unforced", keys: "U" },
        ],
      },
      {
        title: "The next gap opens for you",
        body: "Once a shot has everything, you go to the next one missing something.",
      },
      {
        title: "Can’t see a point or game",
        body: "Mark it in its menu. The winner counts, the shots don’t.",
      },
    ],
  },
  {
    heading: "Keys and controls",
    items: [
      {
        title: "Some keys do something new",
        body: "C was hit or landing, X flip side, N net.",
        keys: [
          { label: "Call", keys: "C" },
          { label: "Split", keys: "X" },
          { label: "No", keys: "N" },
        ],
      },
      {
        title: "Hit and landing on one court",
        body: "Switch between them as you place the ball.",
        keys: [{ label: "Hold", keys: "⇧" }],
      },
      {
        title: "No more pop-ups",
        body: "Questions sit on the row, and Undo is instant.",
        keys: [{ label: "Undo", keys: "⌘Z" }],
      },
      {
        title: "Servers follow the game before",
        body: "Set one game and the games after it take turns.",
      },
      {
        title: "Flags between points count",
        body: "An unfinished game adds one to the amber number.",
      },
      {
        title: "Publish is at the bottom",
        body: "It turns blue once every point is checked and nothing is left.",
      },
    ],
  },
];

/**
 * Which of the two to open, or neither. Someone who labelled before the news
 * gets the news, never the tour of a console they know; anyone else gets the
 * tour, until they finish or skip it.
 */
export function labelFirstRun(seen: {
  tourDoneAt: string | null;
  newsSeenAt: string | null;
  /** They labelled something before `LABEL_NEWS_AT`. */
  workedBefore: boolean;
}): LabelFirstRunKind | null {
  if (!seen.workedBefore) return seen.tourDoneAt === null ? "tour" : null;
  return seen.newsSeenAt === null ||
    Date.parse(seen.newsSeenAt) < Date.parse(LABEL_NEWS_AT)
    ? "news"
    : null;
}
