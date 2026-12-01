/**
 * The decisions behind `scripts/backfill-observer-summaries.ts`, kept free of
 * the database so `tests/observer-backfill.spec.ts` can hold them.
 */
import { isDeepStrictEqual } from "node:util";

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

export interface Options {
  apply: boolean;
  sharedOnly: boolean;
  match: string | null;
  limit: number;
  delaySeconds: number;
}

/**
 * The command line, read strictly: a word nothing claims is refused. Ignoring
 * it would turn `--apply <id>` with `--match` forgotten into a run over every
 * match.
 */
export function parseOptions(args: string[]): Options {
  const options: Options = {
    apply: false,
    sharedOnly: false,
    match: null,
    limit: Infinity,
    delaySeconds: 20,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = (): string => {
      const next = args[(i += 1)];
      if (!next || next.startsWith("--")) {
        throw new Error(`${arg} needs a value`);
      }
      return next;
    };
    if (arg === "--apply") options.apply = true;
    else if (arg === "--shared") options.sharedOnly = true;
    else if (arg === "--match") options.match = value();
    else if (arg === "--limit") options.limit = Number(value());
    else if (arg === "--delay") options.delaySeconds = Number(value());
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!(options.limit > 0)) throw new Error("--limit needs a positive number");
  if (!(options.delaySeconds >= 5)) {
    throw new Error("--delay needs at least 5 seconds");
  }
  return options;
}

/** A refusal that asking again will not change (429 and 408 are waits). */
export function isPermanent(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429 && status !== 408;
}

export type Answer =
  { insights: Insights } | { error: string; permanent: boolean };

/** What one match's run touches; the script passes the real ones. */
export interface BackfillSteps {
  read(): Promise<MatchRow>;
  inFlight(): Promise<boolean>;
  /** Saves the value before the run; its return names the file. */
  backup(insights: Insights): string;
  /** Asks the function, which writes the answer it returns. */
  generate(): Promise<Answer>;
  /** Writes `to` only if the row still holds `from`; false when it does not. */
  swap(from: Insights, to: Insights): Promise<boolean>;
  wait(seconds: number): Promise<unknown>;
}

export interface BackfillResult {
  result: "written" | "partial" | "restored" | "skipped" | "error";
  attempts: number;
  stillMissing?: Seat[];
  detail?: string;
}

export const ATTEMPTS = 3;
export const FAILED_CALL_WAIT_S = 60;
const STEP_TRIES = 3;
const STEP_WAIT_S = 5;

export const reason = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/**
 * One match. Only a value the function returned to this run counts as its
 * answer, and the row is changed only while it still holds the last of them,
 * so a summary someone else writes meanwhile is never replaced.
 */
export async function backfillMatch(
  steps: BackfillSteps,
  delaySeconds: number,
): Promise<BackfillResult> {
  /** A database step, tried again: a dropped connection must not end a run halfway. */
  const retrying = async <T>(step: () => Promise<T>): Promise<T> => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await step();
      } catch (err) {
        if (tries >= STEP_TRIES) throw err;
        await steps.wait(STEP_WAIT_S);
      }
    }
  };
  const skip = (detail: string): BackfillResult => ({
    result: "skipped",
    attempts: 0,
    detail,
  });

  const start = await retrying(steps.read);
  if (missingSeats(start.insights).length === 0) return skip("already done");
  if (blankNames(start).length > 0) return skip("blank name");
  if (await retrying(steps.inFlight)) return skip("analysis in flight");

  const before = start.insights;
  const backup = steps.backup(before);
  const answers: Insights[] = [];
  const problems: string[] = [];
  let last = before;
  let attempts = 0;
  while (attempts < ATTEMPTS) {
    if (attempts > 0) {
      await steps.wait(problems.length > 0 ? FAILED_CALL_WAIT_S : delaySeconds);
      // The function writes over whatever is there, so it is asked again only
      // while the row holds our own last answer and nothing is reprocessing.
      try {
        const row = await retrying(steps.read);
        if (!isDeepStrictEqual(row.insights, last)) {
          return {
            result: "error",
            attempts,
            detail: [
              ...problems,
              `the insights changed and not by an answer this run saw; left as is (before: ${backup})`,
            ].join(" | "),
          };
        }
        if (await retrying(steps.inFlight)) {
          problems.push("analysis started meanwhile");
          break;
        }
      } catch (err) {
        problems.push(reason(err));
        break;
      }
    }
    attempts += 1;
    const answer = await steps.generate();
    if ("error" in answer) {
      problems.push(answer.error);
      if (answer.permanent) break;
      continue;
    }
    answers.push(answer.insights);
    last = answer.insights;
    if (
      missingSeats(last).length === 0 &&
      !losesSummary(before, answer.insights)
    ) {
      break;
    }
  }

  const keep = bestInsights(before, answers);
  // Swapping the last answer for itself is the check that it is what is there.
  if (answers.length > 0) {
    try {
      if (!(await retrying(() => steps.swap(last, keep)))) {
        problems.push(
          `something else wrote this match's insights; left as is (before: ${backup})`,
        );
        return { result: "error", attempts, detail: problems.join(" | ") };
      }
    } catch (err) {
      problems.push(`could not settle: ${reason(err)}; restore ${backup}`);
      return { result: "error", attempts, detail: problems.join(" | ") };
    }
  }

  const stillMissing = missingSeats(keep);
  const gained = keep !== before;
  return {
    result: gained
      ? stillMissing.length === 0
        ? "written"
        : "partial"
      : answers.length > 0
        ? "restored"
        : "error",
    attempts,
    ...(stillMissing.length > 0 && { stillMissing }),
    ...(problems.length > 0 && { detail: problems.join(" | ") }),
  };
}
