/**
 * The decisions behind `scripts/backfill-observer-summaries.ts`, kept free of
 * the database so `tests/observer-backfill.spec.ts` can hold them.
 */
import { surnameLabels } from "../../src/lib/data/match-utils";

export const SEATS = ["player1", "player2"] as const;
export type Seat = (typeof SEATS)[number];

export interface SeatInsight {
  summary?: string | null;
  observer_summary?: string | null;
  [key: string]: unknown;
}
export type Insights = Partial<Record<Seat, SeatInsight | null>> | null;

export interface MatchRow {
  id: string;
  player1_name: string | null;
  player2_name: string | null;
  insights: Insights;
}

const filled = (text: string | null | undefined): boolean => !!text?.trim();

/** The seats with a summary and no observer wording of it. */
export function missingSeats(insights: Insights): Seat[] {
  return SEATS.filter(
    (seat) =>
      filled(insights?.[seat]?.summary) &&
      !filled(insights?.[seat]?.observer_summary),
  );
}

/**
 * The seats whose printed label is blank. A share page prints no summary that
 * needs one (`observerSummary`), and writing it again would not help: a
 * person has to name the player.
 */
export function blankNames(match: MatchRow): Seat[] {
  const labels = surnameLabels(
    match.player1_name ?? "",
    match.player2_name ?? "",
  );
  return SEATS.filter((_seat, index) => !labels[index].trim());
}

/** Whether a rewrite took away a summary the match had before. */
export function losesSummary(before: Insights, after: Insights): boolean {
  return SEATS.some(
    (seat) =>
      filled(before?.[seat]?.summary) && !filled(after?.[seat]?.summary),
  );
}

/**
 * What to leave on the match: the first answer with nothing missing, else the
 * one with the fewest seats missing, else what was there before the run. An
 * answer that lost a summary is never kept, nor one that gained no observer
 * text — either would change what people read for nothing.
 */
export function bestInsights(before: Insights, answers: Insights[]): Insights {
  let best = before;
  for (const answer of answers) {
    if (losesSummary(before, answer)) continue;
    if (missingSeats(answer).length < missingSeats(best).length) best = answer;
  }
  return best;
}
