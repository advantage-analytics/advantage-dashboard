"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { TourPopover } from "@/components/ui/tour";
import {
  LABEL_NEWS,
  LABEL_TOUR_STEPS,
  type LabelFirstRunKind,
  type LabelKeyHint,
  type LabelTourStep,
} from "@/lib/labels/first-run";
import { advButton } from "@/lib/ui/adv-button";
import { KeyCaps } from "./label-black-parts";

/**
 * The console's first-login tour and its What's new dialog, over the full
 * screen view only: every step points at something on it. `kind` says which is
 * up; closing either, by any way out, calls `onClose` once.
 */
export function LabelFirstRun({
  kind,
  onClose,
}: {
  kind: LabelFirstRunKind | null;
  onClose: (kind: LabelFirstRunKind) => void;
}) {
  return (
    <>
      {kind === "tour" ? <LabelTour onClose={() => onClose("tour")} /> : null}
      <LabelNewsDialog open={kind === "news"} onClose={() => onClose("news")} />
    </>
  );
}

/** "Yes [Y]   No [N]": the word, then its key, as the rail's answers read. */
function KeyHint({ hint }: { hint: LabelKeyHint }) {
  return (
    <span className="inline-flex h-4 items-center gap-1.5 text-[11px] whitespace-nowrap text-[var(--ink-600)]">
      {hint.label}
      <span className="sr-only">: {hint.keys.replace("⇧", "Shift")}</span>
      <KeyCaps keys={hint.keys} />
    </span>
  );
}

const findStep = (step: LabelTourStep): HTMLElement | null => {
  for (const selector of step.targets) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found) return found;
  }
  return null;
};

function LabelTour({ onClose }: { onClose: () => void }) {
  // The steps this match can show, settled once when the tour opens: a match
  // with nothing left to ask has no question to point at.
  const [steps, setSteps] = useState<readonly LabelTourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  // A frame late, so the rail has drawn its rows and scrolled to its point.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const shown = LABEL_TOUR_STEPS.filter((step) => findStep(step) !== null);
      setSteps(shown);
      setAnchor(shown[0] ? findStep(shown[0]) : null);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const step = steps?.[index];
  if (!steps || !step) return null;
  const go = (to: number) => {
    if (to >= steps.length) return onClose();
    setIndex(to);
    setAnchor(findStep(steps[to]) ?? anchor);
  };
  return (
    <TourPopover
      open
      dark
      anchor={anchor}
      index={index}
      total={steps.length}
      side={step.side}
      align={step.align}
      title={step.title}
      body={
        <>
          <p>{step.body}</p>
          {step.keys ? (
            <ul className="mt-3 flex flex-col gap-2 border-t border-white/[0.08] pt-3">
              {step.keys.map((hint) => (
                <li
                  key={hint.label}
                  className="flex h-4 items-center justify-between gap-3 text-[11px]"
                >
                  {hint.label}
                  <span className="sr-only">
                    : {hint.keys.replace("⇧", "Shift")}
                  </span>
                  <KeyCaps keys={hint.keys} />
                </li>
              ))}
            </ul>
          ) : null}
        </>
      }
      onNext={() => go(index + 1)}
      onBack={() => go(index - 1)}
      onSkip={onClose}
    />
  );
}

/** What's new: one row a change, its keys in a column of their own. */
function LabelNewsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        hideCloseButton
        data-label-news=""
        className="dark focus-on-dark flex flex-col gap-0 overflow-y-auto border border-white/10 bg-[var(--surface-card)] p-6 pb-5 outline-none sm:max-w-none"
        style={{
          width: "480px",
          maxWidth: "calc(100vw - 32px)",
          maxHeight: "calc(100dvh - 64px)",
          borderRadius: "var(--radius-card)",
          boxShadow: "var(--shadow-dropdown)",
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <DialogTitle className="text-left text-[16px] font-medium text-[var(--ink-900)]">
            What’s new
          </DialogTitle>
          <DialogClose
            aria-label="Close"
            className="-mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
          >
            <X className="size-3.5" strokeWidth={1.5} aria-hidden />
          </DialogClose>
        </div>
        <DialogDescription className="sr-only">
          What changed in the label console.
        </DialogDescription>
        <ul className="mt-2 divide-y divide-white/[0.08]">
          {LABEL_NEWS.map((item) => (
            <li
              key={item.title}
              className="flex items-center justify-between gap-6 py-3"
            >
              <div className="min-w-0">
                <p className="text-[12px] leading-[1.5] font-medium text-[var(--ink-900)]">
                  {item.title}
                </p>
                <p className="text-[12px] leading-[1.5] text-[var(--ink-600)]">
                  {item.body}
                </p>
              </div>
              {item.keys ? (
                <div className="flex shrink-0 items-center gap-3.5">
                  {item.keys.map((hint) => (
                    <KeyHint key={hint.label} hint={hint} />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between">
          <a
            href="/label/guide"
            target="_blank"
            rel="noreferrer"
            className="text-[12px] text-[var(--ink-600)] transition-colors hover:text-[var(--ink-900)]"
          >
            Read the guide
          </a>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className={advButton("primary", "sm")}
          >
            Got it
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
