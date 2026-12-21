"use client";
/**
 * UploadMatchFlow — full-page wizard for creating a match.
 *
 * Two screens: the wizard, and where finishing lands. The step components, the
 * step order and every piece of state come from `useUploadMatchWizard`, lifted
 * into `UploadWizardProvider`; this file composes the shell, the step bodies
 * and the footer pieces, and owns the one thing that outlives the wizard — the
 * video uploads still moving after the match row is written.
 *
 * Composition, not configuration: each step body (`UploadWizardSteps.tsx`) and
 * each footer slot (`UploadWizardFooter.tsx`) reads the wizard context and
 * decides its own rendering, so this file says WHAT is on the page and nothing
 * about how the state behind it is managed.
 */

import { planFor } from "@/lib/user/plan";
import { plansOnSale } from "@/lib/billing/plans";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { PendingFrame } from "@/components/dashboard/loading/pending";
import { AdminFileSubmissionStatus } from "./AdminFileSubmissionStatus";
import { useAdminWizardMode } from "./admin-mode";
import { adminResumeUploadHref } from "@/lib/admin/uploads/recovery";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ProviderId } from "@/lib/services/upload";
import { followServerPreset, type EventPreset, type MatchDraft } from "./types";
import type { SeedSubject, VideoUploadEvent } from "./useUploadMatchWizard";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { PinnedLineBar } from "./PinnedLineBar";
import { StartOverDialog } from "./StartOverDialog";
import { AddHoursDialog } from "@/components/dashboard/credits/add-hours-dialog";
import { usePlanBilling } from "@/components/dashboard/billing/use-plan-billing";
import { firstMonthEligible } from "@/lib/billing/plan-fields";
import { SubjectBar } from "./SubjectBar";
import { UploadMatchSuccess } from "./UploadMatchSuccess";
import {
  UploadWizardProvider,
  useUploadWizard,
  type UploadWizardProviderProps,
} from "./UploadWizardProvider";
import {
  SaveDraftButton,
  WizardFooterStatus,
  WizardQuotaMeter,
} from "./UploadWizardFooter";
import {
  DraftNotices,
  FileStep,
  MatchStep,
  ProviderStep,
  TrimStep,
} from "./UploadWizardSteps";
import {
  applyVideoUploadEvent,
  type CreatedMatch,
  type UploadState,
} from "./upload-progress";
import type { ScoutingRefill } from "./scouting-refill";
import { WizardShell } from "./WizardShell";
import { sweepPreparedVideos } from "@/lib/video/trim";
import {
  askReturnHref,
  type WizardReturnTarget,
} from "@/lib/matches/new-match-visit";
import {
  trackMatchCreated,
  trackTransferStarted,
  trackUploadCompleted,
  trackUploadFailed,
  trackUploadStarted,
  trackUploadStepViewed,
} from "./upload-analytics";

// Rendered only while plans are on sale (`plansActive`): loaded then, so an
// uploader before launch never downloads the checkout.
const PlanCheckoutDialog = dynamic(
  () =>
    import("@/components/dashboard/billing/plan-checkout-dialog").then(
      (loaded) => loaded.PlanCheckoutDialog,
    ),
  { ssr: false },
);

/** Where the flow returns to when it is dismissed or finished. */
const PERSONAL_EXIT_HREF = "/dashboard/matches";

export function UploadMatchFlow({
  preset: initialPreset,
  draft,
  draftRefusal,
  initialProvider,
  preferredProvider,
  initialSubject,
  scoutingRefill,
  closedHref,
  firstUpload = false,
  returnTo = null,
}: {
  preset?: EventPreset | null;
  draft?: MatchDraft | null;
  /**
   * Why the `?draft=` in the URL was not resumed — the page's own sentence
   * (`draftWorkspaceRefusal()`), already worded. Arrives WITH `draft: null`:
   * a refused draft is not a half-applied one, so nothing of it — not the
   * preset, not the attached line, not a single form answer — reaches the
   * wizard, and this only explains the empty flow the person is looking at.
   */
  draftRefusal?: string | null;
  /** A source named by the link that opened the wizard — see the hook. */
  initialProvider?: ProviderId | null;
  /** The source the viewer's onboarding answer points at — see the hook. */
  preferredProvider?: ProviderId | null;
  /** A roster player named by the link that opened the wizard — see the hook. */
  initialSubject?: SeedSubject | null;
  /** The existing scouting match to upload a new video for — see the hook. */
  scoutingRefill?: ScoutingRefill | null;
  /**
   * Where to go instead: the scouting match this visit names takes no new
   * video (`getScoutingRefillTarget()`). Read once, when the flow opens, and
   * not a server redirect: the wizard refreshes the page right after it
   * saves, by when the match carries the job it has just created, and a
   * redirect then would unmount the screen showing the upload.
   */
  closedHref?: string | null;
  /**
   * The viewer has never created a match — the page's own count. Only the
   * trim step reads it, to explain "{who} at the start" once.
   */
  firstUpload?: boolean;
  /**
   * The page that handed this visit off and wants it back (`?return=ask`,
   * `wizardReturnTarget()`): the exits lead there instead of the matches
   * list, and the success screen's quiet link names the match it sent.
   */
  returnTo?: WizardReturnTarget | null;
} = {}) {
  const admin = useAdminWizardMode();
  const router = useRouter();
  const [closedAtOpen] = useState(closedHref ?? null);
  useEffect(() => {
    if (closedAtOpen) router.replace(closedAtOpen);
  }, [closedAtOpen, router]);
  // State for the same reason as the preset's: the page's later renders, after
  // the save, must not change what this flow fills.
  const [refill, setRefill] = useState(scoutingRefill ?? null);
  // Set when a refill's draft has been saved: the next upload is a new one.
  const [draftSpent, setDraftSpent] = useState(false);
  // The line this flow is filling. State rather than the prop because the
  // pinned bar's Change menu swaps it for another line of the same event
  // (design 10a) without leaving the page — the file already dropped stays.
  const [preset, setPreset] = useState<EventPreset | null>(
    initialPreset ?? draft?.preset ?? null,
  );
  // A later server render for the same line — the event's format edited and
  // `/dashboard/team/upload` revalidated — carries the new Ad/No-Ad and
  // best-of. Followed during render (the prop is compared with the last one
  // seen, not mirrored by an effect), for the held line only: see
  // `followServerPreset`.
  const [seenInitialPreset, setSeenInitialPreset] = useState(initialPreset);
  if (initialPreset !== seenInitialPreset) {
    setSeenInitialPreset(initialPreset);
    const followed = followServerPreset(preset, initialPreset);
    if (followed) setPreset(followed);
  }
  // A team upload came from a line and goes back to it. A personal one has the
  // matches list, which is where its match will appear — unless Ask handed
  // the visit off, in which case it goes back to Ask.
  const EXIT_HREF =
    admin?.exitHref ??
    preset?.eventHref ??
    (refill ? `/dashboard/matches/${refill.matchId}` : null) ??
    (returnTo === "ask" ? askReturnHref(null) : PERSONAL_EXIT_HREF);
  const [created, setCreated] = useState<CreatedMatch | null>(null);
  // Read by the failure listener below, which is registered once. Set where
  // `created` is, rather than mirrored from it by an effect.
  const createdRef = useRef<CreatedMatch | null>(null);
  /** The check is paid, or the player closed the dialog: ask once only. */
  const clearVerifyAfter = useCallback(() => {
    setCreated((current) =>
      current ? { ...current, verifyAfter: undefined } : current,
    );
  }, []);
  const handleCreated = useCallback((match: CreatedMatch) => {
    createdRef.current = match;
    trackMatchCreated(match.matchId);
    setCreated(match);
  }, []);
  /**
   * Set when the wizard rolled the new row back — the job insert or an
   * import's file upload failed after the match was written. The match is
   * gone, so the screen must stop offering to open it. Cleared with `created`.
   */
  const [removedError, setRemovedError] = useState<string | null>(null);
  // Bumping this remounts the wizard, which is how "Upload another" gets a
  // clean hook rather than a hand-written reset that would drift from it.
  const [runId, setRunId] = useState(0);
  // The wizard unmounts the instant a match is created, but its upload closure
  // runs for up to a couple of hours afterwards. This component survives that,
  // so it is the only place the progress can live. Keyed by match so a late
  // event from an earlier run can never land on the match now on screen —
  // "Upload another" opens a new tab while anything is still moving, so the
  // screen itself only ever shows one.
  const [uploads, setUploads] = useState<Map<string, UploadState>>(
    () => new Map(),
  );

  const handleVideoUpload = useCallback((event: VideoUploadEvent) => {
    if (event.kind === "started") trackTransferStarted(event.matchId);
    else if (event.kind === "done") trackUploadCompleted(event.matchId);
    else if (event.kind === "failed")
      trackUploadFailed("transfer", event.error, event.matchId);
    else if (event.kind === "submit_failed")
      trackUploadFailed("vendor_submit", event.error, event.matchId);
    setUploads((prev) => applyVideoUploadEvent(prev, event));
  }, []);

  // One `upload_started` per wizard run — the first visit and each
  // "Upload another", which bumps `runId`. A layout effect because the step
  // view below is sent from a child's effect, and a child's effects run before
  // its parent's: as a plain effect this would start the clock after the
  // first step had already been timed against the previous run's.
  //
  // Not for a closed visit: that flow never opens, it only moves on to the
  // match (`closedHref`), and an upload_started with no upload behind it
  // skews the wizard's funnel.
  useLayoutEffect(() => {
    if (closedAtOpen) return;
    trackUploadStarted(initialProvider ?? null);
  }, [runId, initialProvider, closedAtOpen]);

  // A tab that closed mid-upload leaves its trimmed copy in this origin's
  // private storage. Clear stale ones whenever the wizard opens.
  useEffect(() => {
    void sweepPreparedVideos();
  }, []);

  // `match-upload-failed` is the wizard's only word for the failures that
  // happen OUTSIDE the video transfer: the processing-job insert, and an
  // import's file upload. Neither reaches `onVideoUpload`, so without this the
  // screen would wait on an upload that is never going to start. A transfer
  // failure dispatches it too, but its own `"failed"` event is already here and
  // wins — see the `has` guard.
  useEffect(() => {
    function onFailure(event: Event) {
      const match = createdRef.current;
      if (!match) return;
      const detail = (event as CustomEvent).detail as
        | { matchId?: string; removedMatchId?: string; error?: string }
        | undefined;
      const error = detail?.error || "The upload stopped before it completed.";
      // The failures outside the transfer — a rollback, or a job insert or
      // import that failed after the row was written. A transfer's own
      // `"failed"` was counted in handleVideoUpload first, and
      // trackUploadFailed sends one failure per match.
      if (detail?.removedMatchId === match.matchId) {
        trackUploadFailed("match_rollback", error, match.matchId);
      } else if (detail?.matchId === match.matchId) {
        trackUploadFailed("after_create", error, match.matchId);
      }
      // The row was rolled back. Only this match's rollback counts: after an
      // in-place "Upload another", an earlier run's late one names its own.
      if (detail?.removedMatchId) {
        if (detail.removedMatchId === match.matchId) setRemovedError(error);
        return;
      }
      if (!detail?.matchId) return;
      if (detail.matchId !== match.matchId) return;
      setUploads((prev) =>
        prev.has(match.matchId)
          ? prev
          : applyVideoUploadEvent(prev, {
              matchId: match.matchId,
              kind: "failed",
              error,
            }),
      );
    }
    window.addEventListener("match-upload-failed", onFailure);
    return () => window.removeEventListener("match-upload-failed", onFailure);
  }, []);

  // A console upload finishes on the same screen as a player's own: live
  // progress, errors and Cancel while the tab works. A team's used to end on a
  // card with neither, whose one link was a full page load — following it
  // killed the transfer it had just said to keep open.
  if (created) {
    return (
      <>
        {created.verifyAfter && plansOnSale() ? (
          <PlanCheckoutDialog
            open
            // Closed unpaid, the match stays as it was sent: AI only, with
            // "Get this match verified" on its report whenever they like.
            onOpenChange={(open) => {
              if (!open) clearVerifyAfter();
            }}
            mode={{
              kind: "verify-match",
              neededSeconds: created.verifyAfter.seconds,
              matchId: created.matchId,
            }}
            account={{
              plan: planFor(created.verifyAfter.plan).id,
              period: null,
              planLeftSeconds: 0,
              extraSeconds: 0,
              resetsOn: null,
              firstMonthEligible: false,
              pastDue: false,
            }}
            onDone={clearVerifyAfter}
          />
        ) : null}
        <UploadMatchSuccess
          match={created}
          upload={uploads.get(created.matchId) ?? null}
          removedError={removedError}
          exitHref={EXIT_HREF}
          // The console's attachment preset names no event to go back to.
          preset={admin ? null : preset}
          returnTo={returnTo}
          {...(admin
            ? {
                matchHref: `/admin/matches/${created.matchId}`,
                doneLink: { href: admin.successHref, label: "Back to matches" },
                reuploadHref: adminResumeUploadHref(created.matchId),
                // A fresh load: the operation ids this page holds are spent.
                uploadAnotherHref: admin.exitHref,
              }
            : {})}
          onResubmitted={() =>
            setUploads((prev) =>
              applyVideoUploadEvent(prev, {
                matchId: created.matchId,
                kind: "submitted",
              }),
            )
          }
          onUploadAnother={() => {
            // Nothing is running when this restarts in place — "Upload another"
            // opens a new tab while anything is — so no upload is left to keep.
            createdRef.current = null;
            setCreated(null);
            setRemovedError(null);
            setUploads(new Map());
            // The match just filled has its video; another upload is a new one.
            if (refill) {
              setRefill(null);
              setDraftSpent(true);
            }
            setRunId((n) => n + 1);
          }}
        />
      </>
    );
  }

  // On its way to the match: the match page's own first frame (its route
  // group's `loading.tsx`), so the move lands on the ground it started from
  // and is announced, rather than an empty, silent page.
  if (closedAtOpen) {
    return (
      <PendingFrame label="match" className="h-[calc(100dvh-var(--header-h))]">
        {null}
      </PendingFrame>
    );
  }

  return (
    <UploadMatchWizard
      // The seeded player is part of the identity, not just the run: the hook
      // installs it as initial state, and `/dashboard/matches/new?player=A` →
      // `?player=B` is one route with new search params, which re-renders the
      // wizard rather than remounting it. Without this the second visit would
      // show B's name over A's id — the name/id mismatch the For field exists
      // to prevent. No linked path does that today; the key is what keeps it
      // from mattering if one is ever added.
      key={`${runId}:${initialSubject?.kind === "roster" ? initialSubject.playerId : (initialSubject?.kind ?? "")}`}
      onCreated={handleCreated}
      onVideoUpload={handleVideoUpload}
      exitHref={EXIT_HREF}
      preset={preset}
      onSwitchPreset={setPreset}
      draft={draftSpent ? null : (draft ?? null)}
      draftRefusal={draftRefusal ?? null}
      initialProvider={initialProvider ?? null}
      preferredProvider={preferredProvider ?? null}
      initialSubject={initialSubject ?? null}
      scoutingRefill={refill}
      firstUpload={firstUpload}
    />
  );
}

/**
 * Memoized, as cheap insurance.
 *
 * Every prop is stable, so any parent re-render bails here instead of
 * reconciling this subtree (DetailsStepContent alone is >1,200 lines and is not
 * memoized). "Upload another" only restarts in place once nothing is uploading,
 * so progress events no longer arrive while it is mounted — but a stray late
 * event would otherwise re-render the whole wizard for nothing visible.
 */
const UploadMatchWizard = memo(function UploadMatchWizard(
  props: Omit<UploadWizardProviderProps, "children">,
) {
  return (
    <UploadWizardProvider {...props}>
      <UploadWizardPage />
    </UploadWizardProvider>
  );
});

/** The shell, with the step body and footer pieces composed into its slots. */
function UploadWizardPage() {
  const admin = useAdminWizardMode();
  const {
    wizard: {
      step,
      stepOrder,
      progressTotalSteps,
      firstStep,
      handleBack,
      adminFileResult,
      error,
      isCreating,
      whoPlayed,
      isProcessingProvider,
      startOver,
      resetImportPlayerAnswer,
      selectedProvider,
      uploadedFile,
      paywall,
      closeAddHours,
      handleCreditsAdded,
      paymentPending,
      handlePaymentPending,
      handlePaymentReleased,
      quotaFreeSeconds,
      quotaCreditSeconds,
      freeHoursReturnOn,
      plansActive,
      quotaPlanId,
      quotaAllowanceKind,
      quotaPastDue,
      quotaResetsOn,
      handlePurchase,
      syncPlan,
    },
    view: {
      title,
      description,
      continueLabel,
      continueDisabled,
      subjectFirstName,
    },
    actions,
    meta: {
      contentRef,
      exitHref,
      preset,
      onSwitchPreset,
      refillsMatch,
      workspaceKind,
    },
  } = useUploadWizard();
  const { active: workspace, viewer } = useWorkspace();

  // The subscription facts the plan checkout dialog shows (billing period,
  // first-month offer), and the plan itself after a payment that had not
  // shown up yet. Read only once plans are on sale, and again each time the
  // paywall opens or closes.
  const planBilling = usePlanBilling(
    viewer.id,
    plansActive,
    `${paywall !== null}:${paymentPending}`,
  );
  useEffect(() => {
    if (planBilling) syncPlan(planBilling.plan, planBilling.periodStart);
  }, [planBilling, syncPlan]);

  // Where a visitor who never finishes got to. `trackUploadStepViewed` sends
  // one view per step and source, so the file arriving sends nothing: that is
  // `video_selected`'s to report.
  const stepNumber = stepOrder.indexOf(step) + 1;
  const stepCount = stepOrder.length;
  const fileAttached = uploadedFile != null;
  useEffect(() => {
    // A source change can leave `step` outside the new order for one render.
    if (stepNumber === 0) return;
    trackUploadStepViewed({
      step,
      stepNumber,
      stepCount,
      provider: selectedProvider,
      fileAttached,
    });
  }, [step, stepNumber, stepCount, selectedProvider, fileAttached]);

  // "Not Marcus?" on step 2 (stepOrder[1]) goes straight back to step 1, where
  // the For field is — no dialog, nothing was set up for the player yet. On the
  // trim and details steps of a video upload it asks first: the video check
  // (and the score) were answered for that player, and starting over clears
  // them (`wizard.startOver()`).
  //
  // An import never asks: its score and names were READ from the kept file,
  // and the approved copy ("the video check…") does not describe that flow.
  // It goes straight to step 1 from any step, clearing only the player's
  // style and the "player 1 in the export?" answer — the opponent and score
  // stay (`wizard.resetImportPlayerAnswer()`).
  const [startOverOpen, setStartOverOpen] = useState(false);
  const startOverStep =
    isProcessingProvider && (step === "trim" || step === "match") ? step : null;
  const onNotSubject = !isProcessingProvider
    ? resetImportPlayerAnswer
    : startOverStep
      ? () => setStartOverOpen(true)
      : handleBack;
  const subjectName =
    whoPlayed.subject?.kind === "roster" ? whoPlayed.subject.name : null;

  if (adminFileResult && admin)
    return (
      <AdminFileSubmissionStatus
        result={adminFileResult}
        error={error}
        pending={isCreating}
        onRetry={actions.continue}
        successHref={admin.successHref}
      />
    );
  return (
    <WizardShell
      stepIndex={stepOrder.indexOf(step)}
      stepCount={progressTotalSteps}
      title={title}
      description={description}
      pinned={
        /* Step 1, already answered: the line this flow is filling, pinned. The
           admin console's prepared target is not a line to switch or leave, so
           it pins nothing. */
        preset ? (
          admin ? null : (
            <PinnedLineBar
              preset={preset}
              onSwitch={onSwitchPreset}
              outsideHref="/dashboard/matches/new"
            />
          )
        ) : (workspaceKind === "team" || admin?.context.owner) &&
          step !== firstStep ? (
          /* No line to pin: keep step 1's For answer on screen instead. */
          <SubjectBar
            subject={whoPlayed.subject}
            workspace={workspace}
            // A refilled match is scouting film already.
            onNotSubject={refillsMatch ? null : onNotSubject}
            personalName={admin?.context.owner?.viewer.name ?? null}
            asAdmin={Boolean(admin)}
          />
        ) : null
      }
      contentRef={contentRef}
      contentKey={step}
      contentClassName={step === "match" ? "mt-9" : "mt-[52px]"}
      back={step !== firstStep ? handleBack : undefined}
      // Step 1 only: past it the footer's way out is Back, as it always was.
      cancelHref={step === firstStep ? exitHref : undefined}
      meter={<WizardQuotaMeter />}
      status={<WizardFooterStatus />}
      secondary={admin ? undefined : <SaveDraftButton />}
      continueLabel={continueLabel}
      onContinue={actions.continue}
      onContinueBlocked={actions.continueBlocked}
      continueDisabled={continueDisabled}
    >
      <DraftNotices />
      {step === "provider" && <ProviderStep />}
      {step === "file" && <FileStep />}
      {step === "trim" && <TrimStep />}
      {step === "match" && <MatchStep />}
      {plansActive ? (
        <PlanCheckoutDialog
          open={paywall !== null}
          onOpenChange={(open) => {
            if (!open) closeAddHours();
          }}
          // At Send, the video's cost is the question. Opened from the file
          // step there is no video priced yet: a Free player chooses a plan,
          // a subscriber adds hours.
          mode={
            paywall?.verifyMatch && paywall.neededSeconds !== undefined
              ? { kind: "verify-match", neededSeconds: paywall.neededSeconds }
              : paywall?.neededSeconds !== undefined
                ? { kind: "paywall", neededSeconds: paywall.neededSeconds }
                : quotaPlanId === "free"
                  ? { kind: "choose" }
                  : { kind: "hours" }
          }
          account={{
            plan: quotaPlanId,
            period: planBilling?.period ?? null,
            planLeftSeconds: quotaFreeSeconds ?? 0,
            extraSeconds: quotaCreditSeconds,
            resetsOn: quotaAllowanceKind === "plan" ? quotaResetsOn : null,
            firstMonthEligible: planBilling
              ? firstMonthEligible(planBilling)
              : false,
            pastDue: quotaPastDue,
          }}
          // Closing IS going back to the trim: the dialog sits over it.
          onShortenTrim={
            step === "trim" && paywall?.neededSeconds !== undefined
              ? () => undefined
              : undefined
          }
          sendsAfterPay={step === "trim" || paywall?.verifyMatch === true}
          onDone={handlePurchase}
          paymentPending={paymentPending}
          onPaymentPending={handlePaymentPending}
          onPaymentReleased={handlePaymentReleased}
        />
      ) : (
        <AddHoursDialog
          open={paywall !== null}
          onOpenChange={(open) => {
            if (!open) closeAddHours();
          }}
          neededSeconds={paywall?.neededSeconds}
          freeRemainingSeconds={quotaFreeSeconds ?? 0}
          creditSeconds={quotaCreditSeconds}
          resetsOn={freeHoursReturnOn}
          // Closing IS going back to the trim: the dialog sits over it.
          onShortenTrim={
            step === "trim" && paywall?.neededSeconds !== undefined
              ? () => undefined
              : undefined
          }
          sendsAfterPay={step === "trim"}
          onCreditsAdded={handleCreditsAdded}
          paymentPending={paymentPending}
          onPaymentPending={handlePaymentPending}
        />
      )}
      {startOverStep &&
        (subjectName || whoPlayed.subject?.kind === "scouting") && (
          <StartOverDialog
            open={startOverOpen}
            onOpenChange={setStartOverOpen}
            step={startOverStep}
            subjectName={subjectName}
            firstName={subjectFirstName}
            onConfirm={() => {
              startOver();
              // The early-end question belongs to the score just cleared; the
              // next score is asked about afresh at its own Save.
              actions.dismissScoreCheck();
            }}
          />
        )}
    </WizardShell>
  );
}
