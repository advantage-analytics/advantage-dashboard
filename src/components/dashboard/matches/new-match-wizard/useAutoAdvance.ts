"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { HOLD_AT_MOST_MS, MIN_CHECK_MS, afterVideoPick } from "./auto-advance";
import type { UseUploadMatchWizardReturn } from "./useUploadMatchWizard";
import type { WizardGates } from "./useWizardGates";
import { OPEN_DIALOG } from "./useWizardKeys";
import { wizardHoursNote } from "./wizard-view";

/**
 * Moves the file step on once a picked video passes with nothing to read
 * (`afterVideoPick`), through the same handler Continue runs.
 *
 * Returns whether the step is about to move. While it is, the drop zone keeps
 * saying "Checking the video…": the checked file's row never comes up only to
 * be swept away.
 *
 * Once per pick: coming back to the step shows the row and stays. A resumed
 * draft holds no pick, so it never moves.
 */
export function useAutoAdvance(
  wizard: UseUploadMatchWizardReturn,
  gates: Pick<WizardGates, "continueDisabled" | "rosterLoading">,
): boolean {
  const { step, videoPick, isProbing, uploadedFile } = wizard;
  /** The last pick this has finished with, moved on or not. */
  const [settledPick, setSettledPick] = useState(0);
  const checkingSince = useRef(0);

  const picked =
    wizard.isProcessingProvider &&
    !isProbing &&
    !!uploadedFile &&
    videoPick > 0;
  const next =
    picked && step === "file"
      ? afterVideoPick({
          durationSeconds: wizard.videoProbe?.durationSeconds ?? null,
          warnings: wizard.videoWarnings,
          notices: wizard.videoNotices,
          hoursNote: wizardHoursNote(wizard).kind,
          remainingSeconds: wizard.remainingQuotaSeconds,
          freeMatchSeconds: wizard.quotaFreeMatchSeconds,
          blocked: gates.continueDisabled || !wizard.eligibility.ok,
          loading: gates.rosterLoading,
        })
      : null;

  // Moved on by hand, or something here needs reading: final for this pick.
  if (
    settledPick !== videoPick &&
    ((picked && step !== "file") || next === "stay")
  ) {
    setSettledPick(videoPick);
  }
  const moving =
    settledPick !== videoPick && (next === "advance" || next === "wait");

  useEffect(() => {
    if (isProbing) checkingSince.current = performance.now();
  }, [isProbing]);

  const settle = useEffectEvent(() => {
    setSettledPick(videoPick);
    if (next !== "advance" || document.querySelector(OPEN_DIALOG)) return;
    wizard.handleFileContinue();
    // The drop zone that held focus is gone. The new title takes it, so a
    // screen reader hears where it landed.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>("[data-wizard-title]")
        ?.focus({ preventScroll: true }),
    );
  });

  useEffect(() => {
    if (!moving) return;
    const until = next === "advance" ? MIN_CHECK_MS : HOLD_AT_MOST_MS;
    const shown = performance.now() - checkingSince.current;
    const timer = setTimeout(settle, Math.max(0, until - shown));
    return () => clearTimeout(timer);
  }, [moving, next, videoPick]);

  return moving;
}
