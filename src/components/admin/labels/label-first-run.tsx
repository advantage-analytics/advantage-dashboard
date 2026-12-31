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
import { useWindowsKeys } from "@/components/ui/key-names";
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

const spokenKeys = (keys: string, windows: boolean) =>
  keys
    .replace("⌘", windows ? "Ctrl " : "Command ")
    .replace("⇧", "Shift")
    .replace("esc", "Escape")
    .replace("↵", "Enter")
    .replace("⌫", windows ? "Backspace" : "Delete");

/** "[Y] Yes   [N] No": the key, then what it does. */
function KeyHint({ hint }: { hint: LabelKeyHint }) {
  const windows = useWindowsKeys();
  return (
    <span className="inline-flex h-4 items-center gap-1.5 text-[11px] whitespace-nowrap text-[var(--ink-900)]">
      <KeyCaps keys={hint.keys} />
      {hint.label}
      <span className="sr-only">: {spokenKeys(hint.keys, windows)}</span>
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
  const windows = useWindowsKeys();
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
                    : {spokenKeys(hint.keys, windows)}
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

/** What's new: two columns, each change with its keys under it. */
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
        className="dark focus-on-dark flex flex-col gap-0 overflow-y-auto border border-white/10 bg-[var(--surface-card)] p-6 pb-4 outline-none sm:max-w-none"
        style={{
          width: "768px",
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
        <div className="mt-5 grid gap-x-12 gap-y-8 sm:grid-cols-2">
          {LABEL_NEWS.map((group) => (
            <section key={group.heading} aria-label={group.heading}>
              <h3 className="border-b border-white/10 pb-2.5 text-[12px] leading-[18px] font-medium text-[var(--ink-600)]">
                {group.heading}
              </h3>
              <ul className="mt-4 flex flex-col gap-5">
                {group.items.map((item) => (
                  <li key={item.title}>
                    <p className="text-[13px] leading-[20px] font-medium text-[var(--ink-900)]">
                      {item.title}
                    </p>
                    <p className="text-[12px] leading-[18px] text-pretty text-[var(--ink-600)]">
                      {item.body}
                    </p>
                    {item.keys ? (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                        {item.keys.map((hint) => (
                          <KeyHint key={hint.label} hint={hint} />
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4">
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
