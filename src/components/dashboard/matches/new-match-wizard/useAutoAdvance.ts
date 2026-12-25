"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { AUTO_ADVANCE_MS, afterVideoPick } from "./auto-advance";
import type { UseUploadMatchWizardReturn } from "./useUploadMatchWizard";
import type { WizardGates } from "./useWizardGates";
import { wizardHoursNote } from "./wizard-view";

/** Radix's own mark, as `useWizardKeys` reads it: something is open on top. */
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * Moves the file step on once a picked video passes with nothing to read
 * (`afterVideoPick`), through the same handler Continue runs.
 *
 * Once per pick: coming back to the step, or a press or key while the checked
 * video is showing, leaves the reader where they are. A resumed draft holds
 * no pick, so it never moves.
 */
export function useAutoAdvance(
  wizard: UseUploadMatchWizardReturn,
  gates: Pick<WizardGates, "continueDisabled" | "rosterLoading">,
): void {
  const { step, videoPick, isProbing, uploadedFile } = wizard;
  const settledPick = useRef(0);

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

  const advance = useEffectEvent(() => {
    settledPick.current = videoPick;
    if (document.querySelector(OPEN_OVERLAY)) return;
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
    if (!videoPick || settledPick.current === videoPick) return;
    // Moved on by hand, or something here needs reading.
    if ((picked && step !== "file") || next === "stay") {
      settledPick.current = videoPick;
      return;
    }
    if (next === null) return;

    const settle = () => {
      settledPick.current = videoPick;
      clearTimeout(timer);
    };
    const timer =
      next === "advance" ? setTimeout(advance, AUTO_ADVANCE_MS) : undefined;
    window.addEventListener("pointerdown", settle, true);
    window.addEventListener("keydown", settle, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", settle, true);
      window.removeEventListener("keydown", settle, true);
    };
  }, [videoPick, picked, step, next]);
}
