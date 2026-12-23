import { isAnalysisReady } from "@/lib/data/match-analysis";
import { matchDayTime } from "@/lib/data/match-day";
import type { DisplayMatch } from "@/lib/data/matches-list-types";
import { isScoutingMatch } from "@/lib/matches/match-type";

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
  | "analysis"
  | "verification"
  | "checkedAt"
  | "date"
  | "canManage"
  | "scouting"
  | "matchType"
>;

/**
 * Whether this list says anything about Check match on this row: only the
 * player who filed a personal match checks it. The one rule for the row's
 * words and for its place under "Recently updated".
 */
export function showsCheck(
  match: Pick<DisplayMatch, "canManage" | "scouting" | "matchType">,
  scope: "personal" | "team",
): boolean {
  return (
    scope === "personal" && match.canManage === true && !isScoutingMatch(match)
  );
}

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
  // Under way or stopped: when it was sent. Not its last tick, or two uploads
  // would trade places as their percentages move; and not `updated_at` on a
  // stopped one, which upkeep writes too.
  const at = time(analysis.startedAt);
  return at === null ? null : { kind: "job", at };
}

/** The latest change, or null where nothing dated has happened to the match. */
export function lastChange(
  match: ChangeFacts,
  scope: "personal" | "team",
): MatchChange | null {
  const verified = time(match.verification?.verifiedAt);
  const checked = showsCheck(match, scope) ? time(match.checkedAt) : null;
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
export function compareByLastChange(
  a: ChangeFacts,
  b: ChangeFacts,
  scope: "personal" | "team",
): number {
  const at = (m: ChangeFacts) =>
    lastChange(m, scope)?.at ?? matchDayTime(m.date) ?? -Infinity;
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
