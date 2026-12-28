"use client";

/**
 * WizardShell — the chrome of a full-page step-by-step flow, and nothing else.
 *
 * The full-bleed step indicator under the app header, an optional pinned bar
 * beneath it, the 832px centred column with its "Step N of M" eyebrow, title
 * and lede, the keyed fade-in content, and the sticky 64px footer: Back ·
 * Cancel · meter · status · spacer · secondary · primary.
 *
 * It owns no state and makes no decision. Which step this is, what the title
 * says, whether Continue is asleep and what it does when it wakes — all of
 * that is computed by the page and handed in. `UploadMatchFlow` is the first
 * consumer; `ScoreOnlyFlow` hand-rolls the same shape and could adopt this.
 */

import { useLayoutEffect, useRef } from "react";
import type { PointerEvent, ReactNode, RefObject } from "react";
import Link from "next/link";
import { advButton } from "@/lib/ui/adv-button";
import { controlName } from "@/lib/ui/control-name";
import { replayUnmask } from "@/lib/ui/replay-unmask";
import { cn } from "@/lib/utils";
import { StepIndicator } from "./StepIndicator";
import { CONTENT_CLS } from "./styles";
import { pressIsInside } from "./wizard-view";

// Re-exported for the callers that already import it from here. It lives in
// `styles.ts` because this file is `"use client"`, and a Server Component (a
// route's `loading.tsx` skeleton) that imports a plain string from a client
// module receives a client reference, not the string.
export { CONTENT_CLS };

/** Back and Cancel: two quiet ink words, drawn identically. */
const FOOTER_LINK_CLS =
  "cursor-pointer text-[12px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]";

export interface WizardShellProps {
  /** Zero-based. */
  stepIndex: number;
  stepCount: number;
  /** Reads through in session replays (`replayUnmask()`), so it must be
      written in the source — never a name or any other value. */
  title: ReactNode;
  /** May name a player or an event: stays masked in session replays. */
  description: ReactNode;
  /** Full-bleed bar between the step indicator and the column. */
  pinned?: ReactNode;
  /** The content column's root, for the keyboard hook's focus walk. */
  contentRef?: RefObject<HTMLDivElement | null>;
  /** Remounts the content — and replays its fade — when it changes. */
  contentKey?: string | number;
  /** Extra classes on the content column (the title-to-content gap). */
  contentClassName?: string;
  /** Present when there is a previous step; the footer then shows Back. */
  back?: () => void;
  /** Where Cancel goes. Independent of `back` — pass both and both draw,
      Back first. */
  cancelHref?: string;
  /** Footer, left of the status: the allowance meter. */
  meter?: ReactNode;
  /** Footer, left of the spacer: what the step is waiting on. */
  status?: ReactNode;
  /** Footer, right of the spacer, before the primary. */
  secondary?: ReactNode;
  /** Reads through in session replays, like `title`: source copy only. */
  continueLabel: ReactNode;
  onContinue: () => void;
  /**
   * Pressed while `continueDisabled`. A disabled button dispatches no click,
   * and `advButton()` also takes its pointer events away, so the press lands
   * on the footer row behind it: heard there, and counted only when it falls
   * inside the button's box. Analytics only.
   */
  onContinueBlocked?: () => void;
  continueDisabled: boolean;
  children: ReactNode;
}

export function WizardShell({
  stepIndex,
  stepCount,
  title,
  description,
  pinned,
  contentRef,
  contentKey,
  contentClassName,
  back,
  cancelHref,
  meter,
  status,
  secondary,
  continueLabel,
  onContinue,
  onContinueBlocked,
  continueDisabled,
  children,
}: WizardShellProps) {
  /** A primary-button release on the footer row, inside the sleeping button. */
  function hearBlockedPress(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const button = e.currentTarget.querySelector("[data-wizard-continue]");
    if (
      button &&
      pressIsInside(button.getBoundingClientRect(), e.clientX, e.clientY)
    )
      onContinueBlocked?.();
  }

  // Each step opens at its top. The dashboard scrolls inside its own pane
  // (`DashboardShell`), not the window, and that pane kept the previous
  // step's offset — Continue from a scrolled-down step opened the next one
  // mid-page. Instant, past the pane's `scroll-smooth`.
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let el = rootRef.current?.parentElement ?? null;
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
      el = el.parentElement;
    }
    (el ?? document.scrollingElement)?.scrollTo({
      top: 0,
      behavior: "instant",
    });
  }, [stepIndex]);

  return (
    <div ref={rootRef} className="flex min-h-[calc(100dvh-44px)] flex-col">
      {/* Full-bleed under the app header. Inside the content column it read as
          a rule belonging to the title; spanning the pane it reads as chrome
          measuring the whole flow. */}
      <StepIndicator currentStep={stepIndex} totalSteps={stepCount} />

      {pinned}

      <div className={`${CONTENT_CLS} pt-16 pb-24`}>
        <div className="flex flex-col gap-3">
          {/* Session replays read the eyebrow, the title and the footer's
              words (`replayUnmask()`): every caller passes source-written
              copy for them. Not the description, which some callers build
              from a player's or an event's name. */}
          <span className="eyebrow" {...replayUnmask()}>
            Step {stepIndex + 1} of {stepCount}
          </span>
          <h1
            {...replayUnmask()}
            // Focused by `useAutoAdvance`, never by Tab.
            tabIndex={-1}
            data-wizard-title=""
            className="max-w-[560px] text-[30px] leading-[1.15] font-light tracking-[-0.3px] text-[var(--ink-900)] outline-none"
            style={{ textWrap: "pretty" }}
          >
            {title}
          </h1>
          <p
            className="max-w-[480px] text-[13px] leading-[1.55] text-[var(--ink-600)]"
            style={{ textWrap: "pretty" }}
          >
            {description}
          </p>
        </div>

        <div
          ref={contentRef}
          key={contentKey}
          className={cn("animate-fadeIn", contentClassName)}
        >
          {children}
        </div>
      </div>

      {/* Footer sticks to the bottom of the viewport so the primary action is
          reachable without scrolling to the end of a long form. 64px, white on
          a hairline, matching the app header: Back · Cancel · meter, then
          the secondary and Continue. It is the same on every step — only the
          meter comes and goes, and it sits left of the spacer so nothing else
          shifts when it does. */}
      <div className="sticky bottom-0 z-10 mt-auto border-t border-[var(--border-hairline)] bg-white">
        <div
          className={`${CONTENT_CLS} flex h-16 items-center gap-4`}
          onPointerUp={
            continueDisabled && onContinueBlocked ? hearBlockedPress : undefined
          }
        >
          {back && (
            <button
              type="button"
              onClick={back}
              // Enter here goes back, never Continue — see `isWizardExit`.
              data-wizard-exit
              {...controlName("wizard_back")}
              {...replayUnmask()}
              className={FOOTER_LINK_CLS}
            >
              Back
            </button>
          )}

          {cancelHref && (
            /* Esc is deliberately inert on step 1 and the breadcrumb is not
               obviously an exit — without this the flow has no way out that
               looks like one. */
            <Link
              href={cancelHref}
              {...controlName("wizard_cancel")}
              {...replayUnmask()}
              className={FOOTER_LINK_CLS}
            >
              Cancel
            </Link>
          )}

          {meter}

          {status}

          <div className="flex-1" />

          {secondary}

          {/* Always present; asleep at the design system's disabled state
              (`advButton()`: opacity 0.5, no pointer) until the step's
              requirement is met. The same button as every other page-level
              CTA — "New match", "Create dual", "Create tournament" — so `md`,
              not the `sm` the row actions use, and no width of its own. */}
          <button
            type="button"
            onClick={onContinue}
            disabled={continueDisabled}
            data-wizard-continue
            {...controlName("wizard_continue")}
            {...replayUnmask()}
            className={advButton("primary", "md")}
          >
            {continueLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
