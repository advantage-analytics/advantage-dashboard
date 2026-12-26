"use client";

import { useCallback, useEffect, useState } from "react";

import { TourPopover } from "@/components/ui/tour";
import type { FeatureStep } from "@/lib/onboarding/whats-new";

/**
 * Walks a short list of steps, each pinned to the first of its targets on the
 * page. A step whose target never appears is left out, and with none left the
 * tour ends. The simpler sibling of `TourRunner`, which switches the report's
 * views between steps; every step here is in the view the tour opened on.
 *
 * It says nothing about when to open and stores nothing: `FeatureTours` does
 * both.
 */

/** The first step waits for the Video tab's code to arrive; the rest are there. */
const FIRST_WAIT_MS = 8000;
const STEP_WAIT_MS = 1000;
/** A press the page was not ready for is lost, so `reach` is pressed again. */
const REACH_AGAIN_MS = 2000;

/** On the element a step points at, while it points: the rail's eyes show. */
export const TOUR_ACTIVE_ATTRIBUTE = "data-tour-active";

function firstOnPage(targets: readonly string[]): HTMLElement | null {
  for (const target of targets) {
    for (const element of document.querySelectorAll<HTMLElement>(target)) {
      // Drawn: a folded or hidden one has no box to point at.
      if (element.getClientRects().length > 0) return element;
    }
  }
  return null;
}

export function FeatureSteps({
  steps: all,
  dark = false,
  onEnd,
}: {
  /** Keep it referentially stable: another list starts over. */
  steps: readonly FeatureStep[];
  /** Over the film room: a black card, and the film not dimmed. */
  dark?: boolean;
  onEnd: () => void;
}) {
  const [steps, setSteps] = useState(all);
  const [index, setIndex] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [opened, setOpened] = useState(false);
  const step = steps[index] ?? null;

  // Find this step's target; watch that it stays.
  useEffect(() => {
    if (!step) {
      onEnd();
      return;
    }
    let frame = 0;
    let missingSince = performance.now();
    let current: HTMLElement | null = null;
    let reachedAt = -Infinity;
    const look = (now: number) => {
      if (!current?.isConnected) {
        const found = firstOnPage(step.targets);
        if (current && !found) missingSince = now;
        if (found !== current) {
          current = found;
          setAnchor(found);
          if (found) setOpened(true);
        }
        if (!found && step.reach && now - reachedAt > REACH_AGAIN_MS) {
          const way = firstOnPage([step.reach]);
          way?.click();
          if (way) reachedAt = now;
        }
        if (
          !found &&
          now - missingSince > (opened ? STEP_WAIT_MS : FIRST_WAIT_MS)
        ) {
          setSteps((held) => held.filter((s) => s !== step));
          return;
        }
      }
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [step, opened, onEnd]);

  useEffect(() => {
    if (!anchor) return;
    anchor.setAttribute(TOUR_ACTIVE_ATTRIBUTE, "");
    return () => anchor.removeAttribute(TOUR_ACTIVE_ATTRIBUTE);
  }, [anchor]);

  const next = useCallback(() => {
    if (index >= steps.length - 1) onEnd();
    else setIndex(index + 1);
  }, [index, steps.length, onEnd]);

  if (!step) return null;
  // Not on the page yet: no other card may open in the meantime.
  if (!anchor?.isConnected) return <span hidden data-tour-pending="" />;
  return (
    <TourPopover
      open
      anchor={anchor}
      index={index}
      total={steps.length}
      title={step.title}
      body={step.body}
      onNext={next}
      onBack={() => setIndex((i) => Math.max(0, i - 1))}
      onSkip={onEnd}
      side={step.side}
      align={step.align}
      dim={!dark}
      dark={dark}
    />
  );
}
