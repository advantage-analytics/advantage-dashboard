/**
 * The court-end question's words — who it asks about and what each answer
 * says — as pure rules, so they can be tested without mounting the trim step.
 *
 * The answer is `initialTopPlayerIsPlayer1`, one of the three inputs that
 * attribute every statistic to the wrong player when wrong, with nothing
 * looking broken (`docs/ui-revamp-guardrails.md` §4). Its MEANING never
 * changes here: camera-relative, at the first frame of the selected window,
 * `true` when player 1 — `matches.player1_name`, `formData.playerName` — is
 * at the top of the frame (the far end from the camera). Only the wording
 * differs by whose match it is.
 *
 * - A played match asks about its one subject: "Marcus at the start" /
 *   "You at the start", answered Top of frame or Bottom of frame.
 * - A scouting match has no "you" and no roster player (guardrails §4,
 *   "Scouting uploads"): both seats are typed names. So it asks the same
 *   question about seat one, by name — "Jake at the start" — and never says
 *   "You". Seat two is at the other end. Names stay out of the answers: both
 *   on one card ("Jake top, Alejandro bottom") ran past its edge.
 *
 * No JSX, no client: `tests/upload-scouting-details.spec.ts` drives every
 * branch.
 */

import { firstNameOf } from "./style-save-offer";

/** The two typed seats of a scouting match, as the form holds them. */
export interface ScoutingSeatNames {
  /** Seat one — `formData.playerName`, saved as `player1_name`. */
  playerOne: string;
  /** Seat two — `formData.opponentName`, saved as `player2_name`. */
  playerTwo: string;
}

/** What a seat is called until its name is typed. Never "You". */
export const SCOUTING_SEAT_FALLBACK = ["Player 1", "Player 2"] as const;

export interface CourtEndQuestion {
  /** The name leading the caption (`FieldCaption`'s `subject`). */
  subject: string;
  label: string;
  /** `value` is what `initialTopPlayerIsPlayer1` becomes. */
  options: readonly [
    { value: true; label: string },
    { value: false; label: string },
  ];
}

/**
 * How the two seats are named on the question, in seat order.
 *
 * First names, as the question is spoken everywhere else — unless they are
 * the same word, where "Jake" alone would not say which of the two is meant.
 * A seat with no name yet (the trim step comes before the names are typed) is
 * "Player 1" or "Player 2": the seat it will be typed into.
 */
export function scoutingSeatLabels(
  names: ScoutingSeatNames,
): readonly [string, string] {
  const one = names.playerOne.trim();
  const two = names.playerTwo.trim();
  const firstOne = firstNameOf(one);
  const firstTwo = firstNameOf(two);
  const sameFirst =
    firstOne !== "" && firstOne.toLowerCase() === firstTwo.toLowerCase();
  return [
    (sameFirst ? one : firstOne) || SCOUTING_SEAT_FALLBACK[0],
    (sameFirst ? two : firstTwo) || SCOUTING_SEAT_FALLBACK[1],
  ];
}

/** Whether a scouting seat still has no typed name. */
export function scoutingSeatUnnamed(names: ScoutingSeatNames): boolean {
  return !names.playerOne.trim() || !names.playerTwo.trim();
}

/**
 * The question as the trim step draws it.
 *
 * `true` is always "player 1 is at the top of the frame". The subject is
 * always player 1 — for scouting, seat one — so the answers never change.
 */
export function courtEndQuestion(input: {
  /** "Marcus" for a roster player's match; null for the uploader's own. */
  subjectFirstName: string | null;
  /** Set for a scouting match only. */
  scouting?: ScoutingSeatNames | null;
}): CourtEndQuestion {
  const subject = input.scouting
    ? scoutingSeatLabels(input.scouting)[0]
    : (input.subjectFirstName ?? "You");
  return {
    subject,
    label: "at the start",
    options: [
      { value: true, label: "Top of frame" },
      { value: false, label: "Bottom of frame" },
    ],
  };
}

/**
 * The hint under the question, for a scouting match answered before both
 * names exist: it has to say which typed field "Player 1" will be, or the
 * answer is about nobody. Unchanged once both seats are named, and for every
 * other match.
 */
export function courtEndHint(
  hint: string,
  scouting?: ScoutingSeatNames | null,
): string {
  if (!scouting || !scoutingSeatUnnamed(scouting)) return hint;
  const sentence = /[.!?]$/.test(hint) ? hint : `${hint}.`;
  return `${sentence} Player 1 is the first player you name on the next step.`;
}

/**
 * The two name fields' placeholders on the details step, in seat order.
 *
 * The court-end answer was given a step earlier, about "Player 1" and
 * "Player 2". This is where those become people, so each empty field says
 * which end it is the name for — the same fact, read back at the moment it
 * matters. With no answer (an import has no trim step) they are the bare
 * seats.
 */
export function scoutingNamePlaceholders(
  initialTopPlayerIsPlayer1: boolean | undefined,
): readonly [string, string] {
  const [one, two] = SCOUTING_SEAT_FALLBACK;
  if (initialTopPlayerIsPlayer1 === undefined) return [one, two];
  return initialTopPlayerIsPlayer1
    ? [`${one}, top of frame`, `${two}, bottom of frame`]
    : [`${one}, bottom of frame`, `${two}, top of frame`];
}

/**
 * Which end each seat was answered for, in seat order: the details step's
 * read-back beside a name once it is typed, where the placeholder that said
 * it is gone. A name typed into the wrong field then shows the wrong end.
 * Null with no answer: there is nothing to read back.
 */
export function scoutingCourtEnds(
  initialTopPlayerIsPlayer1: boolean | undefined,
): readonly [string, string] | null {
  if (initialTopPlayerIsPlayer1 === undefined) return null;
  return initialTopPlayerIsPlayer1
    ? ["Top of frame", "Bottom of frame"]
    : ["Bottom of frame", "Top of frame"];
}
