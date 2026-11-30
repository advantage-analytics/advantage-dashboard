"use client";

import {
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import { Clock, ExternalLink } from "lucide-react";
import { ConfirmDialog, ConfirmNote } from "@/components/ui/confirm-dialog";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { formatEta } from "@/lib/data/match-analysis";
import {
  MatchLine,
  PAGE_STEPPER_TITLE,
} from "@/components/dashboard/matches/match-line";
import {
  useMatchStatsReady,
  type MatchStatsState,
} from "@/hooks/use-match-stats-ready";
import { AnalysisProgressTrack } from "../analysis-progress-track";
import {
  VerticalStep,
  type StepState,
} from "@/components/dashboard/shared/vertical-steps";
import { UploadKeepOpenNote } from "../upload-keep-open-note";
import { UPLOADING_COPY } from "../upload-progress-copy";
import type { EventPreset } from "./types";
import type { CreatedMatch, UploadState } from "./upload-progress";
import { formatFileSize } from "./utils";
import { MAX_VIDEO_SIZE_BYTES } from "@/lib/services/splitstep/config";
import type { VideoUploadProgress } from "@/lib/services/splitstep/submit-match-video";

/** The upload limit, in the whole gigabytes the requirements panel prints. */
const MAX_VIDEO_GB = Math.round(MAX_VIDEO_SIZE_BYTES / 1_000_000_000);
import { addVideoHref } from "@/lib/matches/add-video-href";
import {
  askReturnHref,
  type WizardReturnTarget,
} from "@/lib/matches/new-match-visit";
import { createClient } from "@/lib/supabase/client";
import { useLeaveGuard } from "@/components/dashboard/leave-guard-context";

/**
 * Where finishing lands: what is happening now, the match it is happening to,
 * and a three-step stepper — saved, the video, analysis.
 *
 * ── The one blue thing ─────────────────────────────────────────────────────
 * Blue marks the single next action, and while this tab is still working there
 * isn't one: the right move is to wait. So during the transfer and the hand-off
 * "View match" is a quiet link, not the button. Following it is safe (in-app
 * navigation does not stop the upload, only closing the tab does), but a blue
 * button mid-upload reads as "you're done, go", and leaving costs the live
 * progress and Cancel, which exist nowhere else. Once the video is sent, View
 * match becomes the button; when something failed, the fix is.
 *
 * ── One upload ─────────────────────────────────────────────────────────────
 * "Upload another" opens a NEW tab while anything here is still running, and
 * restarts in place only once nothing is. So this screen only ever describes
 * its own match's upload.
 */
export function UploadMatchSuccess({
  match,
  upload,
  removedError,
  onUploadAnother,
  onResubmitted,
  exitHref,
  preset,
  returnTo = null,
  matchHref = `/dashboard/matches/${match.matchId}`,
  doneLink = null,
  canResubmit = true,
  reuploadHref,
  uploadAnotherHref,
}: {
  match: CreatedMatch;
  /** Null until the transfer's `"started"` event lands, and for imports. */
  upload: UploadState | null;
  /** Set when the wizard rolled the match row back after writing it. */
  removedError: string | null;
  onUploadAnother: () => void;
  /** A "Try again" resubmission was accepted. */
  onResubmitted: () => void;
  exitHref: string;
  preset: EventPreset | null;
  /** Ask handed this visit off: the quiet exit goes back there, naming this match. */
  returnTo?: WizardReturnTarget | null;
  /**
   * Where View match opens. The admin console uploading into a player's
   * personal workspace cannot open the player's dashboard page (it is
   * theirs), so it passes its own match page.
   */
  matchHref?: string;
  /** Replaces the matches-list exit: the console's way back to its uploads. */
  doneLink?: { href: string; label: string } | null;
  /**
   * Whether a failed hand-off offers "Try again". The console's own claim only
   * takes a job that is still `uploaded`, so a console job that failed is an
   * administrator's review, not a button.
   */
  canResubmit?: boolean;
  /**
   * Where "Upload the video again" goes instead of this wizard on the match.
   * A console match's job is the console's to replace, so the dashboard wizard
   * would be refused for it.
   */
  reuploadHref?: string;
  /** Where "Upload another" goes instead of a restart in place. */
  uploadAnotherHref?: string;
}) {
  // Only an import waits on its stats here; a video's analysis is reported
  // by its job, on the match page, long after this screen.
  const stats = useMatchStatsReady(
    match.follows === "import" && !removedError && upload?.phase !== "failed"
      ? match.matchId
      : null,
  );
  const view = successView(match, upload, removedError, stats);
  // The chrome's links ask before leaving while this tab is still working —
  // starting, uploading, handing off. This screen's own links do not: each
  // is a deliberate exit it offers.
  useLeaveGuard(view.busy);
  const backToEvent = preset !== null && preset.eventHref !== matchHref;

  return (
    <div className="mx-auto w-full max-w-[488px] px-6 pt-[clamp(64px,18vh,176px)] pb-24">
      <div className="animate-fadeIn flex flex-col">
        <div className="flex flex-col gap-2">
          <h1 className={PAGE_STEPPER_TITLE} style={{ textWrap: "balance" }}>
            {view.title}
          </h1>
          <MatchLine
            player={match.playerName}
            opponent={match.opponentName}
            won={match.won}
            sets={match.sets}
          />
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
              {stepBody(
                step.key,
                view,
                match,
                upload,
                canResubmit ? onResubmitted : null,
                reuploadHref,
              )}
            </VerticalStep>
          ))}
        </ol>

        <div className="mt-12 flex flex-wrap items-center gap-x-6 gap-y-2">
          {view.primary === "restart" ? (
            <button
              type="button"
              onClick={onUploadAnother}
              className={advButton("primary", "md")}
            >
              Start again
            </button>
          ) : (
            <>
              {view.primary === "view" ? (
                <Link href={matchHref} className={advButton("primary", "md")}>
                  View match
                </Link>
              ) : (
                // Only beside a failure. While this tab is still working — a
                // transfer, a hand-off, an import's stats — there is no match
                // worth opening yet: the page would show a progress card or
                // zeroes, and leaving this screen loses it for good (it lives
                // in the tab's memory; Back opens a blank wizard).
                view.failure && (
                  <Link href={matchHref} className={QUIET_LINK}>
                    View match
                  </Link>
                )
              )}
              <UploadAnotherAction
                busy={view.busy}
                onUploadAnother={onUploadAnother}
                href={uploadAnotherHref}
              />
            </>
          )}
          {/* A personal re-upload's preset "returns" to this same match. */}
          {backToEvent ? (
            <Link href={exitHref} className={QUIET_LINK}>
              Back to the event
            </Link>
          ) : (
            // Only once this tab has nothing left to do: mid-transfer the one
            // action is waiting, and the sidebar already reaches Matches.
            // A visit Ask handed off goes back to Ask, naming the match it
            // sent, so that page can say it is on its way.
            !view.busy &&
            (doneLink ? (
              <Link href={doneLink.href} className={QUIET_LINK}>
                {doneLink.label}
              </Link>
            ) : returnTo === "ask" ? (
              <Link href={askReturnHref(match.matchId)} className={QUIET_LINK}>
                Back to Ask
              </Link>
            ) : (
              <Link href={MATCHES_HREF} className={QUIET_LINK}>
                Back to matches
              </Link>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ── View model ─────────────────────────────────────────────────────────────

type StepKey = "saved" | "video" | "analysis";

interface StepView {
  key: StepKey;
  state: StepState;
  label: string;
  /** Right-aligned reading on the label row — a percentage, a size. */
  value?: string;
}

interface SuccessView {
  title: string;
  steps: StepView[];
  /** Something in this tab is still running; closing it would stop it. */
  busy: boolean;
  /**
   * What gets the blue button: the match, nothing, or a restart. With nothing,
   * View match shows as a quiet link only beside a failure — never while the
   * tab is still working.
   */
  primary: "view" | "none" | "restart";
  /** Which failure copy the failed step shows. */
  failure?: "transfer" | "cancelled" | "submit" | "import" | "removed";
  /** The wizard's own sentence for a rollback — written for a person. */
  removedError?: string;
  /** An import still waiting on its stats after a minute. */
  slow?: boolean;
}

/**
 * Every screen state, decided in one place from the match and its upload.
 * Kept pure so the mapping reads as a table rather than as branches in markup.
 */
function successView(
  match: CreatedMatch,
  upload: UploadState | null,
  removedError: string | null,
  stats: MatchStatsState,
): SuccessView {
  const saved: StepView = {
    key: "saved",
    state: "done",
    label: UPLOADING_COPY.steps.saved,
  };

  if (removedError) {
    return {
      title: "The match wasn't saved",
      steps: [{ key: "saved", state: "fail", label: "Match not saved" }],
      busy: false,
      primary: "restart",
      failure: "removed",
      removedError,
    };
  }

  if (match.follows === "none") {
    return {
      title: "Match saved",
      steps: [saved],
      busy: false,
      primary: "view",
    };
  }

  if (match.follows === "import") {
    if (upload?.phase === "failed") {
      return {
        title: "Stats couldn't be added",
        steps: [saved, { key: "analysis", state: "fail", label: "Stats" }],
        busy: false,
        primary: "view",
        failure: "import",
      };
    }
    const ready = stats === "ready";
    return {
      title: ready ? "Match ready" : "Match saved",
      steps: [
        saved,
        {
          key: "analysis",
          state: ready ? "done" : "now",
          label: ready ? "Stats added" : "Adding your stats",
        },
      ],
      busy: false,
      // Until the stats land the match page would draw zeroes, so it is not
      // the next thing to do yet. A slow import hands it back: waiting here
      // any longer tells the person nothing the match page won't.
      primary: stats === "waiting" ? "none" : "view",
      slow: stats === "slow",
    };
  }

  const later: StepView = {
    key: "analysis",
    state: "later",
    label: UPLOADING_COPY.steps.analysis,
  };
  const pct = upload?.progress ? Math.floor(upload.progress.pct) : null;
  const uploaded: StepView = {
    key: "video",
    state: "done",
    label: "Video uploaded",
    value: upload?.progress
      ? formatFileSize(upload.progress.bytesTotal)
      : undefined,
  };

  const preparing = upload?.progress?.stage === "preparing";

  switch (upload?.phase ?? "starting") {
    case "starting":
    case "uploading":
      return {
        // The uploading wording is shared with the match page's progress
        // panel; "preparing" is this tab's alone (the trim never reaches the
        // job row), so it stays here.
        title: preparing ? "Preparing your video" : UPLOADING_COPY.title,
        steps: [
          saved,
          {
            key: "video",
            state: "now",
            label: !preparing
              ? UPLOADING_COPY.steps.video
              : upload?.progress?.compressing
                ? "Compressing video"
                : upload?.progress?.converting
                  ? "Converting video to 1080p"
                  : "Trimming video",
            value: pct === null ? undefined : `${pct}%`,
          },
          later,
        ],
        busy: true,
        primary: "none",
      };
    case "done":
      return {
        title: "Sending for analysis",
        steps: [
          saved,
          uploaded,
          {
            key: "analysis",
            state: "now",
            label: "Handing off to Advantage Intelligence",
          },
        ],
        busy: true,
        primary: "none",
      };
    case "submitted":
      return {
        title: "Sent for analysis",
        steps: [
          saved,
          uploaded,
          // Waiting, not running: the vendor has it in line. The same `wait`
          // mark the match page and the Matches row draw for Queued.
          { key: "analysis", state: "wait", label: "Analysis in line" },
        ],
        busy: false,
        primary: "view",
      };
    case "submit_failed":
      return {
        title: "Couldn't send for analysis",
        steps: [
          saved,
          uploaded,
          { key: "analysis", state: "fail", label: "Analysis" },
        ],
        busy: false,
        // The fix is "Try again", inside the step.
        primary: upload?.jobId ? "none" : "view",
        failure: "submit",
      };
    case "cancelled":
      return {
        title: "Upload cancelled",
        steps: [
          saved,
          { key: "video", state: "fail", label: "Upload cancelled" },
          later,
        ],
        busy: false,
        primary: "none",
        failure: "cancelled",
      };
    case "failed":
    default:
      return {
        title: "Video didn't finish uploading",
        steps: [
          saved,
          {
            key: "video",
            state: "fail",
            label:
              pct === null ? "Upload stopped" : `Upload stopped at ${pct}%`,
          },
          later,
        ],
        busy: false,
        primary: "none",
        failure: "transfer",
      };
  }
}

// ── Pieces ─────────────────────────────────────────────────────────────────

const MATCHES_HREF = "/dashboard/matches";

const QUIET_LINK =
  "inline-flex h-9 items-center gap-1.5 text-[13px] text-[var(--ink-700)] transition-colors duration-200 hover:text-[var(--ink-900)] focus-visible:outline-none";

const NOTE = "text-[12px] leading-[1.55] text-[var(--ink-600)]";

function stepBody(
  key: StepKey,
  view: SuccessView,
  match: CreatedMatch,
  upload: UploadState | null,
  /** Null when "Try again" is not offered (`canResubmit`). */
  onResubmitted: (() => void) | null,
  reuploadHref?: string,
): ReactNode {
  const step = view.steps.find((s) => s.key === key);
  if (!step) return null;

  if (step.state === "fail") {
    switch (view.failure) {
      case "removed":
        return (
          <p className={NOTE}>
            {view.removedError} Nothing was kept, so starting again won&rsquo;t
            leave a duplicate.
          </p>
        );
      case "import":
        return (
          <p className={NOTE}>
            {upload?.error ?? "The file couldn't be read."}
          </p>
        );
      case "submit":
        return (
          <>
            <p className={NOTE}>
              {onResubmitted
                ? "Your video is stored. Trying again reuses it, so nothing uploads twice."
                : "Your video is stored. Administrator review is required before another attempt."}
            </p>
            {upload?.jobId && onResubmitted && (
              <ResubmitButton
                jobId={upload.jobId}
                onResubmitted={onResubmitted}
              />
            )}
          </>
        );
      case "cancelled":
        return (
          <>
            <p className={NOTE}>The match is saved without video.</p>
            <ReuploadLink
              matchId={match.matchId}
              jobId={upload?.jobId}
              to={reuploadHref}
            />
          </>
        );
      case "transfer":
      default:
        return (
          <>
            <p className={NOTE}>
              {upload?.error
                ? `${upload.error} The match is saved; it just has no video yet.`
                : "The match is saved; it just has no video yet."}
            </p>
            <ReuploadLink
              matchId={match.matchId}
              jobId={upload?.jobId}
              to={reuploadHref}
            />
          </>
        );
    }
  }

  if (step.state !== "now") return null;

  if (key === "video") {
    const progress = upload?.progress;
    return (
      <>
        <AnalysisProgressTrack
          percent={progress?.pct ?? 0}
          live
          label={
            progress?.stage !== "preparing"
              ? UPLOADING_COPY.trackLabel
              : progress.compressing
                ? "Video compression"
                : progress.converting
                  ? "Video conversion"
                  : "Video trim"
          }
        />
        <div className="-mt-1 flex items-baseline justify-between gap-3 text-[11px] text-[var(--ink-400)] tabular-nums">
          <span>
            {!progress
              ? "Starting…"
              : progress.stage === "preparing"
                ? preparingLine(progress)
                : `${formatFileSize(progress.bytesUploaded)} of ${formatFileSize(progress.bytesTotal)} · ${sentenceCase(formatEta(progress.etaSeconds))}`}
          </span>
          {upload?.cancel && <CancelUploadControl cancel={upload.cancel} />}
        </div>
        {progress?.compressing && (
          <p className={cn(NOTE, "mt-1")}>
            The video is over {MAX_VIDEO_GB} GB, so it&rsquo;s compressed here
            first. The upload starts as soon as this finishes.
          </p>
        )}
        {/* Leaving in-app is safe — only closing the tab or a sleeping
            computer stops the transfer; `beforeunload` guards the first and
            the wake lock in `submit-match-video.ts` the second. */}
        <UploadKeepOpenNote />
      </>
    );
  }

  if (key === "analysis" && view.busy) {
    return (
      <>
        {/* Bytes have landed; the sheen says the hand-off is still moving. */}
        <AnalysisProgressTrack percent={100} live label="Hand-off" />
        <p className={cn(NOTE, "mt-1 text-[var(--ink-700)]")}>
          Keep this tab open a few more seconds.
        </p>
      </>
    );
  }

  if (key === "analysis" && match.follows === "import") {
    return (
      <p className={NOTE}>
        {view.slow
          ? "This is taking longer than usual. You can open the match now; the stats appear on it as soon as they're ready."
          : "Your stats and Advantage Intelligence review usually take under a minute."}
      </p>
    );
  }

  if (key === "analysis") {
    return (
      <p className={NOTE}>
        We&rsquo;ll notify you when results are ready. You can close this tab.
      </p>
    );
  }

  return null;
}

/**
 * "Try again" for a hand-off that failed after the bytes landed.
 *
 * The same request `RetrySubmission` makes on the match page — only the job
 * id, since the route reads the camera and scoring answers back from the row.
 * It does not reuse that component: on success it refreshes the route, and
 * this screen holds its state in the flow rather than in anything a refresh
 * re-reads, so it would sit on the failure after the retry worked.
 */
function ResubmitButton({
  jobId,
  onResubmitted,
}: {
  jobId: string;
  onResubmitted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="mt-1 flex flex-col items-start gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              const response = await fetch("/api/splitstep/jobs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ jobId }),
              });
              if (!response.ok) {
                const payload = (await response.json().catch(() => null)) as {
                  error?: string;
                } | null;
                setError(payload?.error ?? "That didn't go through.");
                return;
              }
              onResubmitted();
            } catch {
              setError("Couldn't reach the server. Check your connection.");
            }
          })
        }
        className={advButton("primary", "sm")}
      >
        {pending ? "Sending…" : "Try again"}
      </button>
      {error && (
        <p role="alert" className="text-[12px] text-[var(--danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The page's URL, or null while server rendering.
 *
 * `useSyncExternalStore` rather than `window.location` read in render, so the
 * server's null and the client's value never disagree during hydration; and
 * rather than `usePathname`/`useSearchParams`, which would force a Suspense
 * boundary on an otherwise static route. The URL cannot change while this
 * screen is mounted, so there is nothing to subscribe to.
 */
function useCurrentUrl(): URL | null {
  const href = useSyncExternalStore(
    noSubscription,
    () => window.location.href,
    () => null,
  );
  return useMemo(() => (href === null ? null : new URL(href)), [href]);
}

function noSubscription(): () => void {
  return () => {};
}

/**
 * Where the next wizard opens, from this page's URL.
 *
 * A line's `?entry=` URL is kept whole: it already names the line (and round)
 * the next upload belongs to. Anything else is this route with `?match=` set
 * to `match` — fill that saved match — or dropped when `match` is null, for a
 * fresh wizard that will not try to give the match just saved a second video.
 */
function wizardHref(url: URL | null, match: string | null): string {
  if (!url) return addVideoHref(match);
  if (url.searchParams.has("entry")) return url.pathname + url.search;
  const params = new URLSearchParams(url.search);
  if (match) params.set("match", match);
  else params.delete("match");
  const query = params.toString();
  return query ? `${url.pathname}?${query}` : url.pathname;
}

/**
 * "Upload the video again" — the same wizard, opened on this match.
 *
 * `?match=` makes it fill the saved row rather than insert a second one: the
 * score and players are already answered, so it opens on the video.
 *
 * A plain `<a>`, a full load: this is the wizard's own route with new search
 * params, and the flow's state (the match just saved, this screen) must not
 * survive into the next run.
 *
 * ── It re-sends the lost "failed" first ─────────────────────────────────────
 * When a transfer dies because the connection dropped, the write marking its
 * job `failed` usually dies with it, and the job sits at `uploading` — reading
 * as paused after twenty minutes — until the reaper retires it hours later. The `?match=` page counts that
 * as live and sends the person to the match instead of the wizard. So the
 * click writes it again — the same write the transfer's own catch makes, and
 * only onto a job still claiming to upload — and follows the link however
 * that write goes: if it fails too, the page's own check decides.
 */
function ReuploadLink({
  matchId,
  jobId,
  to,
}: {
  matchId: string;
  jobId: string | undefined;
  /** Goes here rather than to this wizard on the match. */
  to?: string;
}) {
  const url = useCurrentUrl();
  const href = to ?? wizardHref(url, matchId);
  const [pending, setPending] = useState(false);
  return (
    <div className="mt-1 flex">
      <a
        href={href}
        aria-disabled={pending}
        onClick={async (event) => {
          if (!jobId || event.metaKey || event.ctrlKey || event.shiftKey)
            return;
          event.preventDefault();
          if (pending) return;
          setPending(true);
          try {
            await createClient()
              .from("processing_jobs")
              .update({
                status: "failed",
                error_message: "Video upload failed",
                updated_at: new Date().toISOString(),
              })
              .eq("id", jobId)
              .eq("status", "uploading");
          } catch {
            // Still offline: the page decides from what the job says.
          }
          window.location.assign(href);
        }}
        className={advButton("primary", "sm")}
      >
        {pending ? "Opening…" : "Upload the video again"}
      </a>
    </div>
  );
}

/**
 * "Upload another" — a same-tab restart when nothing is moving, a full load
 * otherwise.
 *
 * The same-tab remount cannot be used while a transfer is live: this screen is
 * the only thing holding the upload's progress and its cancel handle, so
 * replacing it with the wizard would leave bytes moving with nothing to watch
 * or stop them — that opens a new tab and keeps this one intact. Nor can a bare
 * `?match=` flow restart in place: the remount keeps its preset, which names
 * the match just saved, so that one loads a clean wizard in this tab.
 */
function UploadAnotherAction({
  busy,
  onUploadAnother,
  href,
}: {
  busy: boolean;
  onUploadAnother: () => void;
  /** A page to load instead of restarting in place. */
  href?: string;
}) {
  const url = useCurrentUrl();
  const namesSavedMatch =
    url !== null &&
    url.searchParams.has("match") &&
    !url.searchParams.has("entry");

  if (!busy && !namesSavedMatch && !href) {
    return (
      <button
        type="button"
        onClick={onUploadAnother}
        className={cn(QUIET_LINK, "cursor-pointer")}
      >
        Upload another
      </button>
    );
  }

  // A real anchor, not `window.open`: it survives a popup blocker, honours
  // ⌘-click and middle-click, and announces the new tab to a screen reader.
  // Plain `<a>` rather than `<Link>` — either way it must be a full page load.
  return (
    <a
      href={href ?? wizardHref(url, null)}
      className={QUIET_LINK}
      {...(busy
        ? {
            target: "_blank",
            rel: "noopener noreferrer",
            "aria-label": "Upload another match — opens in a new tab",
          }
        : {})}
    >
      Upload another
      {busy && (
        <ExternalLink
          className="size-3.5 shrink-0 text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      )}
    </a>
  );
}

/** "about 6 min left" -> "About 6 min left"; formatEta stays lowercase for its other callers. */
/**
 * The line under a preparing bar. A cut is quick and says what it does; a
 * re-encode runs for minutes to an hour, so once it has a rate it says how
 * long is left — the same "about … left" the upload uses.
 */
function preparingLine(progress: VideoUploadProgress): string {
  if (!progress.converting) {
    return "Cutting your selected window out of the video, on this device";
  }
  const what = progress.compressing ? "Compressing" : "Converting";
  return progress.etaSeconds > 0
    ? `${what} on this device · ${sentenceCase(formatEta(progress.etaSeconds))}`
    : `${what} on this device · Working out the time left`;
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The upload's Cancel link and the question it asks first. Cancelling stops
 * only the video; the match stays saved. The dialog closes itself if the
 * upload ends (`cancel` goes away) while it is open.
 */
function CancelUploadControl({ cancel }: { cancel: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="cursor-pointer text-[11px] text-[var(--ink-500)] transition-colors duration-200 hover:text-[var(--danger)]"
      >
        Cancel
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title="Cancel this upload?"
        description="The match stays saved with its score. Only the video stops, and you can add it again later from the match page."
        confirmLabel="Cancel upload"
        cancelLabel="Keep uploading"
        onConfirm={() => {
          cancel();
          setOpen(false);
        }}
      >
        <ConfirmNote icon={<Clock />}>
          No analysis time has been used. It&apos;s only counted once the video
          is sent.
        </ConfirmNote>
      </ConfirmDialog>
    </>
  );
}
