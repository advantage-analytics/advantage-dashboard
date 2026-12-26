import { isAnalysisReady } from "@/lib/data/match-analysis";
import { compareMatchDays, matchDayTime } from "@/lib/data/match-day";
import type { CleanedBy } from "@/lib/data/match-verification";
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
 * Whether this list counts what is left to check on this row: only for the
 * player who filed a personal match, who is the one to check it.
 */
export function showsToCheck(
  match: Pick<DisplayMatch, "canManage" | "scouting" | "matchType">,
  scope: "personal" | "team",
): boolean {
  return (
    scope === "personal" && match.canManage === true && !isScoutingMatch(match)
  );
}

/**
 * Whether this list says that a saved check finished this row. Everyone who
 * reads a team's match is told, its scouting film included: the numbers they
 * read were looked over. The one rule for the row's words and for its place
 * under "Recently updated".
 */
export function showsChecked(
  match: Pick<DisplayMatch, "canManage">,
  scope: "personal" | "team",
): boolean {
  return scope === "team" || match.canManage === true;
}

/** Check match's word for a row: `RowLifecycle`'s `check`. */
export type RowCheckFacts = {
  toCheck: number | null;
  checked: boolean;
  by?: CleanedBy;
};

/** `check` where nothing is counted as left to do: only that it was checked. */
export function checkedOnly(by: CleanedBy): RowCheckFacts {
  return { toCheck: null, checked: by != null, by };
}

/** The row's `check` by the two rules above; undefined where it says neither. */
export function rowCheck(
  match: Pick<
    DisplayMatch,
    "canManage" | "scouting" | "matchType" | "toCheck" | "checked" | "checkedBy"
  >,
  scope: "personal" | "team",
): RowCheckFacts | undefined {
  if (!showsChecked(match, scope)) return undefined;
  return {
    toCheck: showsToCheck(match, scope) ? (match.toCheck ?? null) : null,
    checked: match.checked === true,
    by: match.checkedBy,
  };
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
  const checked = showsChecked(match, scope) ? time(match.checkedAt) : null;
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

/** How long an upload counts as new, for the Matches list's New view. */
export const NEW_UPLOAD_DAYS = 7;

type UploadFacts = Pick<DisplayMatch, "analysis" | "addedAt">;

/**
 * When the match's video was uploaded, else when the match was added (a
 * SwingVision import has no job). Null when neither was recorded.
 */
export function uploadedAt(match: UploadFacts): number | null {
  return time(match.analysis?.uploadedAt) ?? time(match.addedAt);
}

export function isNewUpload(match: UploadFacts, now: number): boolean {
  const at = uploadedAt(match);
  return at !== null && now - at < NEW_UPLOAD_DAYS * 24 * HOUR;
}

/** Latest upload first; matches with no upload date last, newest played first. */
export function compareByUpload(
  a: UploadFacts & Pick<DisplayMatch, "date">,
  b: UploadFacts & Pick<DisplayMatch, "date">,
): number {
  const [x, y] = [uploadedAt(a), uploadedAt(b)];
  if (x === null && y === null) return compareMatchDays(b.date, a.date);
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
}

/**
 * The Uploaded column's words: "Just now", "24m ago", "5h ago", "3d ago", then
 * the day. It stands alone in its cell, so it reads as a phrase; `sinceLabel`
 * follows a word that already says what happened.
 */
export function uploadedLabel(at: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const since = sinceLabel(at, now);
  return /^\d+[hd]$/.test(since) ? `${since} ago` : since;
}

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
