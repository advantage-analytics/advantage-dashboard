import { Flag, UserRoundCheck } from "lucide-react";
import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import { AnalysisProgressTrack } from "./analysis-progress-track";
import { toCheckWords } from "@/components/dashboard/matches/match-detail/to-check-words";
import { StepMark } from "@/components/dashboard/shared/vertical-steps";
import {
  sinceLabel,
  type MatchChange,
  type RowCheckFacts,
} from "@/lib/data/match-change";
import {
  AnalysisStatusLine,
  STATUS_LINE_INDENT,
} from "@/components/dashboard/shared/analysis-status-line";
import {
  ANALYSIS_LABEL,
  isInFlight,
  isSubmitStalled,
  isUploadPaused,
  inFlightMark,
  UPLOAD_PAUSED_LABEL,
  matchListGroup,
  matchListStatusLabel,
  type MatchAnalysis,
} from "@/lib/data/match-analysis";
import {
  CLEANED,
  cleanedLabel,
  type CleanedBy,
  VERIFICATION_PENDING,
  VERIFIED_BY_ADVANTAGE,
  type MatchVerification,
} from "@/lib/data/match-verification";

const CHANGE_WORD: Record<Exclude<MatchChange["kind"], "job">, string> = {
  report: "Report ready",
  verified: "Verified",
  checked: CLEANED,
};

/** A settled row's line: its mark, then the words. */
function RowLine({
  mark,
  children,
  after,
}: {
  mark: React.ReactNode;
  children: React.ReactNode;
  /** Follows the words and is never truncated. */
  after?: React.ReactNode;
}): React.JSX.Element {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-[11px] leading-none whitespace-nowrap text-[var(--ink-700)]">
      {mark}
      <span className="min-w-0 truncate">{children}</span>
      {after}
    </span>
  );
}

/**
 * The Analysis cell while the list is ordered by "Recently updated": what
 * happened to the match and how long ago, so the order explains itself. A job
 * under way or stopped keeps `RowLifecycle`'s own words.
 */
export function RowChange({
  change,
  verificationPending = false,
  checkedBy,
}: {
  change: MatchChange & { kind: keyof typeof CHANGE_WORD };
  /** Its numbers may still change: a finished report says that instead. */
  verificationPending?: boolean;
  checkedBy?: CleanedBy;
}): React.JSX.Element {
  const pending = change.kind === "report" && verificationPending;
  return (
    <RowLine
      mark={
        pending ? (
          <VerifiedMark size={14} pending />
        ) : change.kind === "report" ? (
          <StepMark state="done" size="compact" />
        ) : change.kind === "verified" ? (
          <VerifiedMark size={14} />
        ) : (
          <UserRoundCheck
            className="size-3.5 shrink-0"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        )
      }
      after={
        // An hour can turn between the server's render and the browser's.
        <span
          className="tabular shrink-0 text-[var(--ink-600)]"
          suppressHydrationWarning
        >
          {sinceLabel(change.at)}
        </span>
      }
    >
      {pending
        ? VERIFICATION_PENDING
        : change.kind === "checked"
          ? cleanedLabel(checkedBy)
          : CHANGE_WORD[change.kind]}
    </RowLine>
  );
}

/** Whether Check match has a word for this row, on a settled video match. */
export function saysCheck(
  analysis: MatchAnalysis,
  check: RowCheckFacts | undefined,
): check is RowCheckFacts {
  return (
    check !== undefined &&
    analysis.status === "completed" &&
    !analysis.recovery &&
    (check.checked || (check.toCheck ?? 0) > 0)
  );
}

/**
 * What is left to check, or that it was all checked. Grey, like "Analyzed": on
 * a list it informs; the report is where it asks.
 */
export function RowCheck({
  check,
}: {
  check: RowCheckFacts;
}): React.JSX.Element {
  const Icon = check.checked ? UserRoundCheck : Flag;
  return (
    <RowLine
      mark={
        <Icon
          className="size-3.5 shrink-0"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      }
    >
      {check.checked
        ? cleanedLabel(check.by)
        : toCheckWords(check.toCheck ?? 0)}
    </RowLine>
  );
}

/**
 * Analysis status in the Matches table. Settled rows name their outcome;
 * provider details belong in the drawer. Only measured upload progress gets
 * a percentage or bar. Partial results retain their truthful availability label.
 *
 * Every state leads with the upload stepper's mark (`AnalysisStatusLine`), the
 * same vocabulary the Roster's Last-match cell uses: a spinner only while work
 * is running, a dashed ring while it waits — so a queued match no longer reads
 * as busy as one being analysed.
 */

export function RowLifecycle({
  analysis,
  /** Names the match in the progress bar's accessible label. */
  label,
  verification,
  verificationPending = false,
  check,
}: {
  /**
   * Check match's word for this row: that a check left nothing, or how much
   * is left where its viewer is the one to check it (`rowCheck`). Left out
   * where the list says neither.
   */
  check?: RowCheckFacts;
  analysis?: MatchAnalysis;
  label: string;
  /** Verified by Advantage: a settled row says so in place of its outcome. */
  verification?: MatchVerification | null;
  /**
   * Waiting on a labeller (`showsVerificationPending`). Read only on a
   * settled, unverified row whose statistics stand; every other state keeps
   * its own words.
   */
  verificationPending?: boolean;
}): React.JSX.Element | null {
  if (!analysis) return null;
  const { status } = analysis;

  // The one `uploaded` job whose hand-off to the vendor never went through.
  // Waiting, not working: nothing will move until someone retries from the
  // match page.
  if (isSubmitStalled(analysis)) {
    return <AnalysisStatusLine mark="wait">Not sent</AnalysisStatusLine>;
  }

  if (status === "uploading") {
    const percent = analysis.uploadPercent;
    // Quiet for five minutes: still uploading as far as the job goes, but
    // not moving. Waiting, not working — the still ring, a grey bar frozen
    // where it stopped, and words that do not claim progress.
    if (isUploadPaused(analysis)) {
      return (
        <span className="flex w-full max-w-[280px] flex-col items-stretch gap-[5px]">
          <AnalysisStatusLine
            mark="wait"
            value={
              percent === undefined ? undefined : `${Math.floor(percent)}%`
            }
          >
            {UPLOAD_PAUSED_LABEL}
          </AnalysisStatusLine>
          {percent !== undefined && (
            <span className={STATUS_LINE_INDENT}>
              <AnalysisProgressTrack
                percent={percent}
                tone="var(--ink-300)"
                label={`${UPLOAD_PAUSED_LABEL}: ${label}`}
              />
            </span>
          )}
        </span>
      );
    }
    return (
      /* Line over track, both taking the cell's width up to a cap: a 3px rule
         running a whole wide cell starts to read as a divider in a table that
         has none. The track hangs under the word, past the mark, as it does
         under the stepper's label. */
      <span className="flex w-full max-w-[280px] flex-col items-stretch gap-[5px]">
        <AnalysisStatusLine
          mark="now"
          value={percent === undefined ? undefined : `${Math.round(percent)}%`}
        >
          {ANALYSIS_LABEL.uploading}
        </AnalysisStatusLine>
        {percent !== undefined && (
          /* The sheen is what separates a moving upload from a stalled one:
             the percentage is written at most every two points, so the number
             alone sits still for a minute at a time. */
          <span className={STATUS_LINE_INDENT}>
            <AnalysisProgressTrack
              percent={percent}
              live
              label={`Uploading ${label}`}
            />
          </span>
        )}
      </span>
    );
  }

  if (isInFlight(status)) {
    // Waiting states keep their own words and a still mark, so queued or
    // stored video never implies work.
    return (
      <AnalysisStatusLine mark={inFlightMark(status)}>
        {ANALYSIS_LABEL[status]}
      </AnalysisStatusLine>
    );
  }

  // Follows the list's own grouping decision, not isAnalysisFailed() alone:
  // a `derivation_failed` row classified `stats_unavailable` must not read as
  // Failed (product decision 2026-09-27, matchListGroup() in match-analysis.ts).
  if (matchListGroup(analysis) === "Failed") {
    return <AnalysisStatusLine mark="fail">Failed</AnalysisStatusLine>;
  }

  // Every settled row leads with a mark. Only a real analysis (or an import)
  // earns the check; a cancelled job reads as stopped, and a match with no
  // analysis behind it — hand-scored, or stats our derivation refused — gets
  // the same solid ring: nothing is coming.
  if (status === "cancelled") {
    return <AnalysisStatusLine mark="stopped">Cancelled</AnalysisStatusLine>;
  }
  if (status === "manual") {
    return <AnalysisStatusLine mark="none">Score only</AnalysisStatusLine>;
  }
  // Verified by Advantage outranks "Analyzed": a person checked every point.
  // The product's verified-check takes the mark's slot, at the mark's size.
  // Verification pending (CustList artboard) is the same line with the mark
  // greyed: the check that is coming. Verified wins when both are set.
  if (
    (verification || verificationPending) &&
    analysis.recovery !== "stats_unavailable"
  ) {
    const pending = !verification;
    return (
      <RowLine mark={<VerifiedMark size={14} pending={pending} />}>
        {pending ? VERIFICATION_PENDING : VERIFIED_BY_ADVANTAGE}
      </RowLine>
    );
  }
  // Check match, on a settled video match nobody has verified.
  if (saysCheck(analysis, check)) return <RowCheck check={check} />;
  const word = matchListStatusLabel(analysis);
  return (
    <AnalysisStatusLine
      mark={analysis.recovery === "stats_unavailable" ? "none" : "done"}
    >
      {word}
    </AnalysisStatusLine>
  );
}
