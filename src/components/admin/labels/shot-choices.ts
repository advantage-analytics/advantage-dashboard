import {
  isLetServe,
  isServeStroke,
  knownSpin,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelStroke,
} from "@/lib/services/labels/session";
import { STROKE_OPTIONS, isFault, spinOptions } from "./label-format";
import { strokeKeyChange } from "./stroke-keys";

/**
 * What a stroke's Stroke and Spin can be picked from, each with the key that
 * picks it: the two menus' rows, and the answers the selected stroke's strip
 * offers while one of the two is missing. Pure.
 */

export interface ShotChoice<V extends string = string> {
  value: V;
  label: string;
  /** Its key, where one key says exactly this. */
  shortcut?: string;
  /** What its keycaps print, where that is not `shortcut`: keys in turn. */
  keys?: string;
}

/**
 * The volleys' keycaps: the side, then V. Those two keys make that volley from
 * any stroke, where V alone keeps the side the stroke is on.
 */
const VOLLEY_KEYS: Partial<Record<LabelStroke, string>> = {
  forehand_volley: "FV",
  backhand_volley: "BV",
};

/**
 * The Stroke menu. Which stroke V and S make depends on the stroke it is now
 * and on the serves before it, so each key is asked what it would write.
 */
export function strokeChoices(
  shot: Pick<LabelShot, "stroke" | "spin">,
  earlierServe = false,
): ShotChoice<LabelStroke>[] {
  const keys = new Map<LabelStroke, string>();
  for (const key of ["F", "B", "V", "O", "S"]) {
    const change = strokeKeyChange(key, shot, earlierServe);
    if (change && "stroke" in change) keys.set(change.stroke, key);
  }
  return STROKE_OPTIONS.map((option) => ({
    ...option,
    shortcut: keys.get(option.value),
    keys: VOLLEY_KEYS[option.value],
  }));
}

/** The Spin menu: 1–4 are its rows in order. */
export function spinChoices(stroke: LabelStroke | null): ShotChoice[] {
  return spinOptions(stroke).map((option, i) => ({
    ...option,
    shortcut: String(i + 1),
  }));
}

/**
 * Whether the point is still waiting for its serve at `shotId`: nothing live
 * comes before it but faults and lets.
 */
export function serveIsDue(
  point: Pick<LabelPoint, "shots">,
  shotId: string,
  ghosts: boolean,
): boolean {
  for (const shot of liveShotsInOrder(point, ghosts)) {
    if (shot.id === shotId) return true;
    if (!isFault(shot) && !isLetServe(shot)) return false;
  }
  return false;
}

/** The strip is one line at the rail's 640px, so a volley is cut to this. */
const SHORT_STROKE: Partial<Record<LabelStroke, string>> = {
  forehand_volley: "FH volley",
  backhand_volley: "BH volley",
};

export interface MissingChoice {
  field: "stroke" | "spin";
  /** `label` is the full name; `short` is what the strip prints. */
  choices: (ShotChoice & { short: string })[];
}

/**
 * The one thing to pick on a selected stroke: its stroke, then its spin; null
 * with both given. A let needs no spin, nor does one marked unclear, as in
 * `shotProgress`. A stroke where the serve is due offers the serves alone, and
 * any other the rally's: the menu still has them all.
 */
export function missingChoice(
  shot: Pick<LabelShot, "stroke" | "spin" | "result" | "unclear">,
  { serveDue = false, earlierServe = false } = {},
): MissingChoice | null {
  if (shot.stroke === null) {
    return {
      field: "stroke",
      choices: strokeChoices(shot, earlierServe)
        .filter(({ value }) => isServeStroke(value) === serveDue)
        .map((choice) => ({
          ...choice,
          short: SHORT_STROKE[choice.value] ?? choice.label,
        })),
    };
  }
  if (
    isLetServe(shot) ||
    knownSpin(shot) !== null ||
    shot.unclear.includes("spin")
  ) {
    return null;
  }
  return {
    field: "spin",
    choices: spinChoices(shot.stroke).map((choice) => ({
      ...choice,
      short: choice.label,
    })),
  };
}
