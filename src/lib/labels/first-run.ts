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
 * The day the news below was written. Move it when the list changes: everyone
 * who worked before it, and has not closed What's new since, sees it once.
 */
export const LABEL_NEWS_AT = "2026-12-24T00:00:00Z";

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
    title: "Start with the amber flags",
    body: "These points are the most likely to be wrong. Click the count to go to the next one. Grey flags come after.",
    keys: [{ label: "Next amber flag", keys: "]" }],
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
    body: "When every point is checked, leave full screen and press Publish.",
    keys: [{ label: "This point is right", keys: "⌘↵" }],
  },
];

export interface LabelNewsItem {
  title: string;
  body: string;
  keys?: readonly LabelKeyHint[];
}

export const LABEL_NEWS: readonly LabelNewsItem[] = [
  {
    title: "No more pop-ups",
    body: "Changes save as you make them.",
    keys: [{ label: "Undo", keys: "⌘Z" }],
  },
  {
    title: "Questions sit on the row",
    body: "Answer without leaving the point.",
    keys: [
      { label: "Yes", keys: "Y" },
      { label: "No", keys: "N" },
    ],
  },
  {
    title: "Hit and landing on one court",
    body: "Switch between them as you place the ball.",
    keys: [{ label: "Hold", keys: "⇧" }],
  },
  {
    title: "Servers follow the game before",
    body: "Set one game and the games after it take turns.",
  },
  {
    title: "Can’t see a point or game",
    body: "Mark it in its menu. The winner counts, the shots don’t.",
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
