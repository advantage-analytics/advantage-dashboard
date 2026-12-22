"use client";

/**
 * The match page's analysis state, drawn as the upload wizard's final screen:
 * the same card-free column, `<h1>`, match line and vertical stepper
 * `UploadMatchSuccess` draws, so a player who taps "View match" mid-upload
 * lands on the screen they just left. `analysisStepsView()` decides the steps;
 * this draws them with the shared `VerticalStep` and hands every action to
 * `RecoveryAction`, so the retry-vs-link-vs-nothing decision stays in one place.
 *
 * Live: it follows the job row over Realtime and keeps its own clock for the
 * stalled-submit threshold, the upload estimate and the queued / processing /
 * cancelled timing lines.
 *
 * Cancel (queued) and resend (cancelled) are quiet text actions, wired here:
 * Cancel opens `CancelAnalysisDialog`, resend (`ResendAction`) posts the
 * resubmit route with no confirm and shows a refusal under itself. A caller
 * may pass its own handlers instead. The peek drawers never draw either.
 * Both render only with `canAct` — the viewer submitted this job — because
 * the cancel and resubmit routes act for the job's `created_by` alone and
 * answer anyone else "Job not found". Every other viewer reads the same
 * steps with no action under them.
 *
 * "While you wait, see a sample report" closes the column for a first-time
 * personal player (`showSampleLink`, decided by the page) who filed this
 * match (`canAct`), and only while the job is moving (`view.waiting`): never
 * under a paused, stalled, failed or cancelled step, where nothing is being
 * waited on.
 *
 * The column itself never reads the app router: only the dialog and the
 * resend action do, and each mounts only where it is needed — so the column
 * renders offline (specs) and on `/design` without one.
 *
 * Mounted by the match page's awaiting-analysis short-circuit (guardrails
 * §3.3), and previewed on `/design`.
 */

import {
  useEffect,
  useId,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/lib/format/duration";
import { isLiveUpdating, type MatchAnalysis } from "@/lib/data/match-analysis";
import {
  useLiveMatchAnalysis,
  withLiveAnalysis,
} from "@/hooks/use-live-match-analysis";
import { VerticalStep } from "@/components/dashboard/shared/vertical-steps";
import {
  MatchLine,
  PAGE_STEPPER_TITLE,
  type MatchLineProps,
} from "../match-line";
import { AnalysisProgressTrack } from "../analysis-progress-track";
import { UploadKeepOpenNote } from "../upload-keep-open-note";
import { UPLOADING_COPY } from "../upload-progress-copy";
import { RecoveryAction } from "./recovery-action";
import { RestartUpload } from "./restart-upload";
import {
  CancelAnalysisDialog,
  requestResubmit,
} from "./cancel-analysis-dialog";
import { DeleteMatchDialog } from "../match-actions/delete-match-dialog";
import {
  DRAWER_NO_ACTION_TITLE,
  STEPPER_COPY,
  analysisStepsView,
  type AnalysisStepBody,
  type StepAction,
} from "./analysis-steps";

const NOTE = "text-[12px] leading-[1.55] text-[var(--ink-600)]";

/** The resend action's label while its request is in flight. */
const RESEND_PENDING = "Sending…";

/** The clock's period: an estimate and a stall threshold, not a stopwatch. */
const TICK_MS = 10_000;

/** Every status whose view reads the clock. */
const CLOCKED = new Set<MatchAnalysis["status"]>([
  "uploading",
  "uploaded",
  "queued",
  "processing",
  "cancelled",
]);

export function AnalysisSteps({
  analysis: serverAnalysis,
  matchId,
  match,
  snapshotAt,
  canAct = false,
  canDelete = false,
  showSampleLink = false,
  onCancel,
  onResend,
  uploadActions,
  ownsUpload = false,
}: {
  analysis: MatchAnalysis;
  /** Subscribed to so this page and the matches list cannot disagree. */
  matchId: string;
  /** Who played whom, and the score — the line under the title. */
  match: MatchLineProps;
  /**
   * Render one fixed instant instead of following the row: the clock reads
   * this value and no Realtime channel opens. For `/design` and specs, which
   * need a stalled submit and an upload estimate to render the same on every
   * load — a live clock starts null, so neither would appear at all.
   * Omit it everywhere real.
   */
  snapshotAt?: number;
  /**
   * The viewer submitted this job (`MatchAnalysis.createdBy`), so Cancel and
   * resend are theirs to take. Decided by the caller — the match page compares
   * the job's creator with the signed-in viewer — and false by default: an
   * authorization input never defaults permissively.
   */
  canAct?: boolean;
  /**
   * The viewer created the match, so "Delete match" under a failed step is
   * theirs: `DELETE /api/matches/[id]` takes a match from its creator alone.
   * A failed match has no report, so its ⋯ menu (the only other Delete on
   * this page) never draws. Decided by the caller; false by default.
   */
  canDelete?: boolean;
  /**
   * The viewer is a personal player who has never seen a report — the match
   * page decides, from `hasSeenAReport()`. The column adds two gates of its
   * own before drawing "While you wait, see a sample report": `canAct` (only
   * the player who filed the match is pointed at the sample) and the view's
   * `waiting` (never under a paused, stalled, failed or cancelled step).
   */
  showSampleLink?: boolean;
  /** Replaces the queued step's "Cancel analysis" (which opens the dialog). */
  onCancel?: () => void;
  /** Replaces the cancelled step's "Send for analysis again" (the resubmit). */
  onResend?: () => void;
  /**
   * The admin console's own way back for an upload it started, drawn under
   * the video step while the upload is unfinished and in place of a failed
   * one's `RecoveryAction`, whose link opens a wizard that is refused there.
   */
  uploadActions?: ReactNode;
  /** With `uploadActions`: the viewer's own tab is the one uploading. */
  ownsUpload?: boolean;
}): React.JSX.Element {
  const snapshot = snapshotAt !== undefined;
  // null until first asked: the dialog (and its router) mounts on the first
  // "Cancel analysis", then stays mounted for the job.
  const [cancelOpen, setCancelOpen] = useState<boolean | null>(null);
  // The same: the delete dialog (and its router) mounts on first ask.
  const [deleteOpen, setDeleteOpen] = useState<boolean | null>(null);

  // Gated on isLiveUpdating so a match parked at `processed` does not hold a
  // socket open for a row that cannot change until Phase 2 ships. Keyed off the
  // SERVER status deliberately: reading the merged one would make the hook's
  // input depend on its own output, and the socket closes on navigation anyway.
  const livePatches = useLiveMatchAnalysis({
    by: "match",
    matchId:
      !snapshot && isLiveUpdating(serverAnalysis.status) ? matchId : undefined,
  });
  const analysis = withLiveAnalysis(serverAnalysis, livePatches.get(matchId));

  // A clock, so the estimate keeps counting down between progress writes and a
  // hand-off that never happened turns into the stalled step without a reload.
  //
  // Starts null and is only ever set from a timer, never during render: the
  // server has no "now" the client would agree with, so reading one here is a
  // hydration mismatch. The first tick fires straight after mount (a 0 ms
  // timeout), then every TICK_MS — so the timing lines ("Waiting 4 min",
  // "Started 12 min ago") appear at once instead of after the first 10 s.
  // Before that first tick the view reads null as "not stalled, no estimate".
  const [clock, setClock] = useState<number | null>(null);
  // Only the statuses the view reads the clock for: the upload estimate and
  // stall threshold, and the queued / processing / cancelled timing lines. No
  // reset on the way out: the view ignores the clock for every other status.
  const readsClock = !snapshot && CLOCKED.has(analysis.status);

  useEffect(() => {
    if (!readsClock) return;
    const tick = () => setClock(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [readsClock]);

  const view = analysisStepsView(analysis, snapshotAt ?? clock);
  const jobId = analysis.jobId;
  // Somebody else's upload: seen, with none of its actions or instructions.
  const viewOnly = analysis.uploadedByOther === true;
  // Read with the page: a job that has since failed past its upload has its
  // own retry, and these would hide it.
  const liveUploadActions =
    analysis.status !== serverAnalysis.status &&
    analysis.status === "failed" &&
    analysis.recovery !== "upload_again"
      ? undefined
      : uploadActions;

  return (
    <section
      aria-label="Analysis progress"
      className="mx-auto w-full max-w-[488px] px-6 pt-[clamp(64px,18vh,176px)] pb-24"
    >
      <div className="animate-fadeIn flex flex-col">
        <div className="flex flex-col gap-2">
          <h1 className={PAGE_STEPPER_TITLE} style={{ textWrap: "balance" }}>
            {view.title}
          </h1>
          <MatchLine {...match} />
        </div>

        <ol className="mt-9 flex flex-col" aria-label="Progress">
          {view.steps.map((step, index) => (
            <VerticalStep
              key={step.key}
              label={step.label}
              state={step.state}
              value={step.value}
              last={index === view.steps.length - 1}
            >
              {step.body && (
                <StepBody
                  body={
                    viewOnly &&
                    analysis.status === "processing" &&
                    step.body.kind === "note"
                      ? {
                          ...step.body,
                          text: STEPPER_COPY.otherUploader.processing,
                        }
                      : step.body
                  }
                  canAct={canAct && !viewOnly}
                  viewOnly={viewOnly}
                  jobId={jobId}
                  matchId={matchId}
                  onCancel={onCancel ?? (() => setCancelOpen(true))}
                  onResend={onResend}
                  onDelete={canDelete ? () => setDeleteOpen(true) : undefined}
                  uploadActions={liveUploadActions}
                  ownsUpload={ownsUpload}
                />
              )}
            </VerticalStep>
          ))}
        </ol>

        {showSampleLink && canAct && view.waiting && (
          <Link
            href="/dashboard/matches/sample?tour=1"
            className="mt-8 self-start rounded-[var(--radius-cell)] text-[12px] leading-4 font-medium text-[var(--ink-700)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--blue-hover)]"
          >
            While you wait, see a sample report
          </Link>
        )}
      </div>

      {/* Mounted for the job once asked, not for the queued step: a Realtime
          move to `processing` mid-question must leave the dialog up to show
          the route's "already started" refusal, not unmount it. */}
      {jobId && cancelOpen !== null && (
        <CancelAnalysisDialog
          jobId={jobId}
          reservedSeconds={analysis.reservedSeconds}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
        />
      )}
      {canDelete && deleteOpen !== null && (
        <DeleteMatchDialog
          matchId={matchId}
          matchLabel={`${match.player} vs ${match.opponent}`}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}
    </section>
  );
}

function StepBody({
  body,
  canAct,
  viewOnly,
  jobId,
  matchId,
  onCancel,
  onResend,
  onDelete,
  uploadActions,
  ownsUpload = false,
}: {
  body: AnalysisStepBody;
  canAct: boolean;
  /** Somebody else uploaded it (`MatchAnalysis.uploadedByOther`). */
  viewOnly: boolean;
  jobId: string | undefined;
  matchId: string;
  onCancel?: () => void;
  onResend?: () => void;
  /** Set only for the match's creator; drawn under a failed step alone. */
  onDelete?: () => void;
  uploadActions?: ReactNode;
  /** With `uploadActions`: the viewer's own tab is the one uploading. */
  ownsUpload?: boolean;
}): React.JSX.Element {
  switch (body.kind) {
    case "upload":
      return (
        <>
          <AnalysisProgressTrack
            percent={body.percent}
            live
            label={UPLOADING_COPY.trackLabel}
          />
          {/* Derived from elapsed time against percent moved — absent until
              there is enough of the transfer to project from. */}
          {body.eta && (
            <p className="-mt-1 text-[11px] text-[var(--ink-600)] tabular-nums">
              {body.eta}
            </p>
          )}
          {!viewOnly && <UploadKeepOpenNote />}
          {uploadActions}
        </>
      );

    case "paused":
      return (
        <>
          {/* Frozen where it stopped: grey, no sheen. Blue and movement both
              say "being measured right now", and nothing is. */}
          <AnalysisProgressTrack
            percent={body.percent}
            tone="var(--ink-300)"
            label={STEPPER_COPY.steps.videoPaused}
          />
          <p className={cn(NOTE, "mt-1")}>
            {!(canAct || ownsUpload)
              ? STEPPER_COPY.paused.noteViewer
              : body.restartable
                ? STEPPER_COPY.paused.note
                : STEPPER_COPY.paused.noteEarly}
          </p>
          {uploadActions}
          {/* Only the person who started it: restarting ends their job. */}
          {canAct && jobId && body.restartable && (
            <div className="mt-1 flex">
              <RestartUpload
                jobId={jobId}
                matchId={matchId}
                pausedSince={body.since}
              />
            </div>
          )}
        </>
      );

    case "note": {
      // The view offers the actions; only the job's submitter may take them.
      const cancel = canAct ? body.cancel : undefined;
      const resend = canAct ? body.resend : undefined;
      if (!body.meta && !cancel && !resend) {
        return <p className={NOTE}>{body.text}</p>;
      }
      return (
        <div className="flex flex-col">
          {/* The note and its timing, grouped tight. */}
          <div className="flex flex-col gap-2">
            <p className={NOTE}>{body.text}</p>
            {body.meta && (
              <p className="text-[11px] leading-4 text-[var(--ink-600)] tabular-nums">
                {body.meta}
              </p>
            )}
          </div>
          {cancel && (
            <QuietAction
              label={STEPPER_COPY.cancel.action}
              consequence={consequence(cancel, STEPPER_COPY.cancel)}
              tone="danger"
              onClick={onCancel}
            />
          )}
          {resend &&
            (onResend || !jobId ? (
              <QuietAction
                label={STEPPER_COPY.resend.action}
                consequence={consequence(resend, STEPPER_COPY.resend)}
                tone="blue"
                onClick={onResend}
              />
            ) : (
              <ResendAction
                jobId={jobId}
                consequence={consequence(resend, STEPPER_COPY.resend)}
              />
            ))}
        </div>
      );
    }

    case "failure":
      return (
        <div
          className="flex flex-col gap-1"
          role={body.stalled ? "status" : "alert"}
        >
          <p className="text-[13px] leading-5 font-medium text-[var(--ink-900)]">
            {viewOnly ? DRAWER_NO_ACTION_TITLE : body.headline}
          </p>
          <p className={NOTE}>
            {viewOnly ? STEPPER_COPY.otherUploader.stopped : body.body}
          </p>
          {/* RecoveryAction owns retry-vs-link-vs-nothing. Its retry button
              brings its own top margin; the step body's rhythm replaces it. */}
          {uploadActions && !body.stalled ? (
            uploadActions
          ) : viewOnly ? null : (
            <div className="[&>a]:mt-2 [&>div]:mt-2">
              <RecoveryAction
                recovery={body.recovery}
                jobId={jobId}
                matchId={matchId}
                variant="card"
                stalled={body.stalled}
              />
            </div>
          )}
          {/* A failed match has no report, so no ⋯ menu: this is its one way
              out. Never under a stalled step, which may still recover. */}
          {onDelete && !body.stalled && (
            <QuietAction
              label={STEPPER_COPY.delete.action}
              consequence={STEPPER_COPY.delete.consequence}
              tone="danger"
              onClick={onDelete}
            />
          )}
        </div>
      );
  }
}

function consequence(
  action: StepAction,
  copy: { consequence: (duration: string) => string },
): string | undefined {
  return action.reservedSeconds === undefined
    ? undefined
    : copy.consequence(formatDuration(action.reservedSeconds));
}

/**
 * "Send for analysis again", wired: straight to the resubmit route, no
 * confirm — sending again is what the cancelled page is for, and its cost is
 * printed under the action. RetryAnalysis's request, as a quiet action. The
 * only piece of the column besides the dialog that reads the app router.
 */
function ResendAction({
  jobId,
  consequence: note,
}: {
  jobId: string;
  consequence: string | undefined;
}): React.JSX.Element {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startResend] = useTransition();

  const resend = () =>
    startResend(async () => {
      setError(null);
      const result = await requestResubmit(jobId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });

  return (
    <QuietAction
      label={STEPPER_COPY.resend.action}
      consequence={note}
      tone="blue"
      onClick={resend}
      pending={pending}
      pendingLabel={RESEND_PENDING}
      error={error}
    />
  );
}

/**
 * A step's secondary action as quiet text, never a button's chrome or a tinted
 * box (memory: stepper quiet actions): 20px below the note group, the action
 * at 12/500 ink-700, and what it moves 8px under it, tied to it by
 * `aria-describedby`. Hover takes the action's tone — danger red for Cancel,
 * blue for resend. Focus is the global ring (`focus.css`), so none is written.
 * A request in flight swaps the label and holds the button; a refusal is the
 * route's sentence, in danger red under the consequence line.
 */
function QuietAction({
  label,
  consequence,
  tone,
  onClick,
  pending = false,
  pendingLabel,
  error = null,
}: {
  label: string;
  consequence: string | undefined;
  tone: "danger" | "blue";
  onClick: (() => void) | undefined;
  pending?: boolean;
  pendingLabel?: string;
  error?: string | null;
}): React.JSX.Element {
  const id = useId();
  return (
    <div className="mt-5 flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        aria-busy={pending || undefined}
        aria-describedby={consequence ? id : undefined}
        className={cn(
          "cursor-pointer rounded-[var(--radius-cell)] text-[12px] leading-4 font-medium text-[var(--ink-700)] transition-colors duration-[var(--duration-fast)]",
          tone === "danger"
            ? "hover:text-[var(--danger)]"
            : "hover:text-[var(--blue-hover)]",
        )}
      >
        {pending ? (pendingLabel ?? label) : label}
      </button>
      {consequence && (
        <p
          id={id}
          className="text-[11px] leading-4 text-[var(--ink-600)] tabular-nums"
        >
          {consequence}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="text-[12px] leading-[18px] text-[var(--danger)]"
        >
          {error}
        </p>
      )}
    </div>
  );
}
