/**
 * The decisions behind `scripts/backfill-to-check.ts`, kept free of the
 * database so `tests/to-check-backfill.spec.ts` can hold them.
 */
import { verificationPendingFor } from "../../src/lib/data/match-verification";
import {
  jobVideoSeconds,
  type JobVideoSpan,
} from "../../src/lib/services/labels/video-seconds";

export interface Options {
  apply: boolean;
  /** Also count again where a count is stored, not only where it is null. */
  recount: boolean;
  match: string | null;
}

/** Throws on anything it does not know: a mistyped flag must not run. */
export function parseOptions(args: readonly string[]): Options {
  const options: Options = { apply: false, recount: false, match: null };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--recount") options.recount = true;
    else if (arg === "--match") {
      const id = args[(i += 1)];
      if (!id || id.startsWith("--")) throw new Error("--match needs an id");
      options.match = id;
    } else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

/** A completed `processing_jobs` row. */
export interface CompletedJob extends JobVideoSpan {
  id: string;
  match_id: string;
  completed_at: string;
}

/**
 * The matches waiting on a labeller, which show "Verification pending" and no
 * count: `match_label_states()`'s rule, worked out here because that function
 * answers a service-role caller with nothing. `held` is the matches with an
 * open analyst session somebody is assigned to. An open session nobody holds
 * is not waiting, so its match still shows its count.
 */
export function pendingMatches({
  jobs,
  held,
  todoJobs,
}: {
  jobs: readonly CompletedJob[];
  held: ReadonlySet<string>;
  todoJobs: ReadonlySet<string>;
}): Set<string> {
  const newest = new Map<string, CompletedJob>();
  for (const job of jobs) {
    const other = newest.get(job.match_id);
    const later = other
      ? Date.parse(job.completed_at) - Date.parse(other.completed_at) ||
        (job.id > other.id ? 1 : -1)
      : 1;
    if (later > 0) newest.set(job.match_id, job);
  }
  const pending = new Set<string>();
  for (const [matchId, job] of newest) {
    if (
      verificationPendingFor({
        results_at: job.completed_at,
        has_video: jobVideoSeconds(job) > 0,
        labelling: held.has(matchId) || todoJobs.has(job.id),
      })
    ) {
      pending.add(matchId);
    }
  }
  return pending;
}

export interface CountedMatch {
  id: string;
  to_check: number | null;
  verified: boolean | null;
}

export interface BackfillSteps<T extends CountedMatch> {
  /** `countToCheck`: null where there is no point to count from. */
  count: (matchId: string) => Promise<number | null>;
  /**
   * Store `left` only while the match still holds `was`. False when it does
   * not: a check saved since the read has a newer count.
   */
  store: (
    matchId: string,
    left: number,
    was: number | null,
  ) => Promise<boolean>;
  log: (match: T, words: string) => void;
}

export interface Totals {
  /** Had no count, and has one now. */
  filled: number;
  raised: number;
  lowered: number;
  same: number;
  empty: number;
  verified: number;
  pending: number;
  moved: number;
  failed: number;
}

/** Count each match and store what differs. Writes nothing without `apply`. */
export async function backfillCounts<T extends CountedMatch>(
  matches: readonly T[],
  pending: ReadonlySet<string>,
  { apply, recount }: Pick<Options, "apply" | "recount">,
  steps: BackfillSteps<T>,
): Promise<Totals> {
  const totals: Totals = {
    filled: 0,
    raised: 0,
    lowered: 0,
    same: 0,
    empty: 0,
    verified: 0,
    pending: 0,
    moved: 0,
    failed: 0,
  };
  for (const match of matches) {
    const was = match.to_check;
    // Without `recount` a stored count is never replaced, whoever asks.
    if (!recount && was !== null) continue;
    if (recount && match.verified) {
      totals.verified += 1;
      continue;
    }
    if (recount && pending.has(match.id)) {
      totals.pending += 1;
      continue;
    }
    try {
      const left = await steps.count(match.id);
      if (left === null) {
        totals.empty += 1;
        steps.log(match, "no points");
        continue;
      }
      if (left === was) {
        totals.same += 1;
        steps.log(match, `${was} same`);
        continue;
      }
      if (apply && !(await steps.store(match.id, left, was))) {
        totals.moved += 1;
        steps.log(match, "changed meanwhile, left");
        continue;
      }
      if (was === null) totals.filled += 1;
      else if (left > was) totals.raised += 1;
      else totals.lowered += 1;
      steps.log(match, `${was ?? "none"} -> ${left}`);
    } catch (thrown) {
      totals.failed += 1;
      steps.log(
        match,
        `FAILED ${thrown instanceof Error ? thrown.message : String(thrown)}`,
      );
    }
  }
  return totals;
}
