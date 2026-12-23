import { isAnalysisReady, isInFlight } from "@/lib/data/match-analysis";
import { matchDayTime } from "@/lib/data/match-day";
import type { DisplayMatch } from "@/lib/data/matches-list-types";

/**
 * What last happened to a match, for the Matches list's "Recently updated"
 * order and the words its rows carry while that order is on.
 *
 * Never `processing_jobs.updated_at` for a settled job: maintenance (playback
 * copies, vendor polling) writes that column days after a report is finished,
 * and would lift a match nobody touched.
 */
export type MatchChange = {
  /**
   * `report`: its analysis finished. `verified`: by Advantage. `checked`: its
   * owner's own check was saved. `job`: an upload or analysis under way, or
   * one that stopped, which the row's own status already names.
   */
  kind: "report" | "verified" | "checked" | "job";
  at: number;
};

type ChangeFacts = Pick<
  DisplayMatch,
  "analysis" | "verification" | "checkedAt" | "date"
>;

const time = (iso: string | undefined): number | null => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? at : null;
};

function jobChange(analysis: ChangeFacts["analysis"]): MatchChange | null {
  if (!analysis?.jobId) return null;
  const { status } = analysis;
  if (isAnalysisReady(status)) {
    // A teammate's job does not carry its finish: when the work began is the
    // nearest time that is known (under an hour earlier, typically).
    const at =
      time(analysis.completedAt) ??
      time(analysis.vendorStartedAt) ??
      time(analysis.startedAt);
    return at === null ? null : { kind: "report", at };
  }
  // Under way: when it was sent, not its last tick, so two uploads do not
  // trade places as their percentages move.
  const at = isInFlight(status)
    ? time(analysis.startedAt)
    : time(analysis.updatedAt);
  return at === null ? null : { kind: "job", at };
}

/** The latest change, or null where nothing dated has happened to the match. */
export function lastChange(match: ChangeFacts): MatchChange | null {
  const verified = time(match.verification?.verifiedAt);
  const checked = time(match.checkedAt);
  const changes = [
    jobChange(match.analysis),
    verified === null ? null : { kind: "verified" as const, at: verified },
    checked === null ? null : { kind: "checked" as const, at: checked },
  ].filter((change) => change !== null);
  return changes.reduce<MatchChange | null>(
    (latest, change) => (latest && latest.at >= change.at ? latest : change),
    null,
  );
}

/**
 * Newest change first. A hand-scored or imported match has no dated change,
 * so it takes the place of the day it was played.
 */
export function compareByLastChange(a: ChangeFacts, b: ChangeFacts): number {
  const at = (m: ChangeFacts) =>
    lastChange(m)?.at ?? matchDayTime(m.date) ?? -Infinity;
  const [x, y] = [at(a), at(b)];
  return x === y ? 0 : y > x ? 1 : -1;
}

const HOUR = 3_600_000;

/** "now", "2h", "3d", then the day ("Dec 12", "Dec 12, 2025"). */
export function sinceLabel(at: number, now: number = Date.now()): string {
  const hours = Math.floor((now - at) / HOUR);
  if (hours < 1) return "now";
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const sameYear =
    new Date(at).getUTCFullYear() === new Date(now).getUTCFullYear();
  // UTC, so the server and the browser print the same day.
  return new Date(at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}
