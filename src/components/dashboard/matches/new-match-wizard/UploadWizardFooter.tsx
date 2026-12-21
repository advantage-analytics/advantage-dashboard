"use client";

import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { hoursLeftLabel, meterSuffix } from "@/lib/billing/checkout-view";
import { extraHoursWord } from "@/lib/data/usage-format";
import { cn } from "@/lib/utils";
import { FooterMeter, PlainReadout, SplitReadout } from "./FooterMeter";
import { MissingFieldsPill } from "./MissingFieldsPill";
import { useUploadWizard } from "./UploadWizardProvider";
import { focusRingCls } from "./styles";
import { controlName } from "@/lib/ui/control-name";
import { replayUnmask } from "@/lib/ui/replay-unmask";

/**
 * The wizard footer's three slots, each reading the wizard context — composed
 * into `WizardShell` by `UploadMatchWizard`.
 */

/**
 * Only where hours are spent, and only once the allowance is known: an export
 * costs nothing, and a bar that has to explain itself is a bar that shouldn't
 * be there.
 */
export function WizardQuotaMeter() {
  const {
    wizard: {
      isProcessingProvider,
      remainingQuotaSeconds,
      quotaFreeSeconds,
      quotaCreditSeconds,
      quotaGrantedSeconds,
      quotaFreeMatchSeconds,
      quotaCapSeconds,
      uploadedFile,
      freeHoursReturnOn,
      plansActive,
      quotaAllowanceKind,
      quotaPastDue,
      quotaResetsOn,
      quotaTeamSuffix,
    },
    view: { trimSelected },
    meta: { workspaceKind },
  } = useUploadWizard();

  if (!isProcessingProvider || remainingQuotaSeconds === undefined) return null;

  const selectedSeconds =
    uploadedFile?.file && trimSelected > 0 ? trimSelected : undefined;
  const freeSeconds = quotaFreeSeconds ?? 0;

  // Once plans are on sale the suffix says what is true of THIS allowance: a
  // plan's reset day, or "Free plan" where there are no plan hours. Null
  // keeps the beta's wording, for an account still drawing the beta's hours.
  // A team's is its season's end or its pilot's own end date, from January 1.
  const planSuffix =
    quotaTeamSuffix ??
    (plansActive
      ? meterSuffix({
          allowanceKind: quotaAllowanceKind,
          resetsOn: quotaResetsOn,
          pastDue: quotaPastDue,
        })
      : null);
  const onPlan = planSuffix !== null && quotaAllowanceKind === "plan";

  // A Free player whose first match is still unused: it is free, and covers
  // this video by itself. Said as that, never as "0h" or an over-full bar.
  if (
    planSuffix !== null &&
    quotaAllowanceKind === "none" &&
    quotaFreeMatchSeconds > 0 &&
    quotaCreditSeconds === 0 &&
    (selectedSeconds === undefined || selectedSeconds <= quotaFreeMatchSeconds)
  ) {
    return (
      <PlainReadout>
        {selectedSeconds === undefined
          ? `First match free · Up to ${hoursLeftLabel(quotaFreeMatchSeconds)}`
          : "Covered by your free match"}
      </PlainReadout>
    );
  }

  // A Free player with no plan hours and no video priced yet: there is no
  // allowance to draw a bar for, so the readout is the balance and the plan.
  // The same for a subscriber whose payment failed: no plan hours this month.
  if (
    planSuffix !== null &&
    (quotaAllowanceKind === "none" || quotaPastDue) &&
    selectedSeconds === undefined
  ) {
    return (
      <PlainReadout>
        {quotaCreditSeconds > 0
          ? `${hoursLeftLabel(quotaCreditSeconds)} extra · ${planSuffix}`
          : `0h · ${planSuffix}`}
      </PlainReadout>
    );
  }

  // B2: a video that spills past the free hours into credits — and fits —
  // says the split instead of drawing an "over" bar it is not.
  if (
    selectedSeconds !== undefined &&
    quotaCreditSeconds > 0 &&
    selectedSeconds > freeSeconds &&
    selectedSeconds <= remainingQuotaSeconds
  ) {
    return (
      <SplitReadout
        freeSeconds={freeSeconds}
        creditSeconds={selectedSeconds - freeSeconds}
        freeWord={onPlan ? "plan" : "free"}
        creditWord={planSuffix !== null ? "extra" : "credits"}
      />
    );
  }

  return (
    <FooterMeter
      remainingSeconds={
        // The free allowance is what the bar measures; credits are not a
        // share of the month's cap.
        quotaCreditSeconds > 0 &&
        !(
          selectedSeconds !== undefined &&
          selectedSeconds > remainingQuotaSeconds
        )
          ? freeSeconds
          : remainingQuotaSeconds
      }
      capSeconds={quotaCapSeconds}
      /* Idle only: once a video is priced the readout is the video's cost. */
      creditSeconds={selectedSeconds === undefined ? quotaCreditSeconds : 0}
      creditWord={
        planSuffix !== null
          ? "extra"
          : extraHoursWord(quotaCreditSeconds, quotaGrantedSeconds)
      }
      freeWord={onPlan ? "plan" : "free"}
      // The beta's end date closes the readout only while the beta's hours
      // are what it measures.
      pilotNote={planSuffix === null}
      suffix={
        planSuffix ??
        (workspaceKind === "team"
          ? "team hours"
          : freeHoursReturnOn
            ? "resets on the 1st"
            : "free hours end this month")
      }
      /* Only once there is a video to price. A resumed draft keeps its trim
         window in localStorage but cannot keep the File, so the handles alone
         would have the meter costing a video that is no longer picked. */
      selectedSeconds={selectedSeconds}
    />
  );
}

/**
 * What the last step is still waiting on. The earlier steps carry their own
 * state on the page, so it says nothing there.
 */
export function WizardFooterStatus() {
  const {
    wizard: { step },
    view: { stepBusy, gatedByMissing, missing },
    actions: { showMissing },
  } = useUploadWizard();
  const workspaces = useWorkspace();

  if (step !== "match") return null;

  if (stepBusy) {
    return (
      <span className="text-[11px] text-[var(--ink-600)]">{stepBusy}</span>
    );
  }

  if (gatedByMissing) {
    return <MissingFieldsPill labels={missing.labels} onJump={showMissing} />;
  }

  // Only when there is a choice to get wrong. `program_id` on the row follows
  // this exact workspace, and the jobs route bills whichever one it names.
  if (workspaces.available.length > 1) {
    return (
      // One line, always, never a column beside the meter: "University of
      // California, Los Angeles" fits in 320px and only a longer name
      // truncates. The hairline matches the meter's, so the footer reads
      // Back | the allowance | whose allowance it is. Hover or focus shows the
      // whole name and why it matters — a tooltip, not an expanding footer,
      // so Save match never moves under the pointer.
      <ChromeTooltip
        side="top"
        label={`Saves in ${workspaces.active.name}`}
        detail="The match is saved here, and any video hours come from this program."
      >
        <span
          tabIndex={0}
          className={cn(
            "flex min-w-0 cursor-default items-baseline gap-1 border-l border-[var(--border-medium)] pl-4 text-[11px] whitespace-nowrap text-[var(--ink-600)]",
            focusRingCls,
          )}
        >
          <span className="shrink-0">Saves in</span>
          <span className="max-w-[320px] min-w-0 truncate font-medium text-[var(--ink-900)]">
            {workspaces.active.name}
          </span>
        </span>
      </ChromeTooltip>
    );
  }

  return null;
}

export function SaveDraftButton() {
  const {
    wizard: { draftSaving, discipline },
    actions: { saveDraft },
  } = useUploadWizard();
  // Doubles cannot be submitted, so there is no draft of it to keep: the
  // Format field's strip already says why, and `saveDraft` refuses it too.
  const doubles = discipline === "doubles";

  return (
    <button
      type="button"
      onClick={() => void saveDraft()}
      disabled={draftSaving || doubles}
      {...controlName("wizard_save_draft")}
      {...replayUnmask()}
      className="shrink-0 cursor-pointer text-[11px] whitespace-nowrap text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)] disabled:cursor-default disabled:opacity-50 disabled:hover:text-[var(--ink-600)]"
    >
      {draftSaving ? "Saving…" : "Save draft"}
    </button>
  );
}
