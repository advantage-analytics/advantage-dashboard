"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";

import { prefersReducedMotion } from "@/components/dashboard/shared/use-reduced-motion";

import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";

/**
 * Making "Watch these N points" findable (UGA coaches call, 2026-11-16):
 * coaches picked a Statistics row, the court narrowed, and nobody noticed the
 * footer's Watch button had become the way to see those points. The design
 * owner picked a one-time note over the rows (option B) over an action on the
 * picked row (option A).
 *
 * Shown once per browser, at the top of the Statistics panel (above the
 * summary figures) for a court whose points can be played — the grey note
 * strip (`primitives.md` › Notice strips: a fact, nothing wrong), one line
 * with the footer button's name in ink-900,
 * and a blue Got it pushed right that closes it for good — the shape of
 * primitives.md's settled one-line strip with its action at the end.
 * Remembered in localStorage beside the film room's own preferences, as
 * `film-skip-dead-hint.tsx` remembers its card: a viewer preference, not an
 * account flag, so no `users` column and no write path.
 *
 * Got it closes it the way an inline row leaves (foundations.md › Inline row
 * reveal): height and opacity together, 160ms on `--ease-out-expo`, so the
 * summary figures and rows below ease up into its place instead of jumping
 * the strip's height. `grid-template-rows: 1fr → 0fr` over an
 * `overflow-hidden` child stands in for `height: auto → 0`, and the strip's
 * 20px gap is padding inside that child, so it folds with it. Under reduced
 * motion it shuts at once.
 */

/** The exit's length — foundations.md's 160ms out. */
const LEAVE_MS = 160;

const HINT_SEEN_KEY = "viz:watch-hint-seen";

/** What a reader can Tab to. */
const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The first control after `strip` in reading order, within the dialog it sits
 * in: where Tab would have gone next. Got it hands focus there, because the
 * button it was on turns inert and then leaves, and focus left on a removed
 * node falls to the page (or to the dialog's first control) and the reader
 * loses their place.
 */
function nextTabbableAfter(strip: HTMLElement): HTMLElement | null {
  const scope = strip.closest<HTMLElement>('[role="dialog"]') ?? document.body;
  for (const el of scope.querySelectorAll<HTMLElement>(TABBABLE)) {
    if (strip.contains(el)) continue;
    if (!(strip.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
      continue;
    if (el.closest("[inert]") || el.getClientRects().length === 0) continue;
    return el;
  }
  return null;
}

function readHintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_SEEN_KEY) === "1";
  } catch {
    // Blocked storage: treat as seen rather than show it on every opening.
    return true;
  }
}

function writeHintSeen(): void {
  try {
    localStorage.setItem(HINT_SEEN_KEY, "1");
  } catch {
    /* private window — it may show again next visit */
  }
}

export function WatchHintNotice() {
  // The lightbox is client-only (`ssr: false`), so storage is readable on the
  // first render and there is no server markup to disagree with.
  const [seen, setSeen] = useState(readHintSeen);
  const [leaving, setLeaving] = useState(false);
  const stripRef = useRef<HTMLDivElement>(null);
  // Unmounted once the fold has run. A timer rather than `transitionend`
  // alone: a hidden tab never runs the transition, and the strip must still
  // go.
  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => setSeen(true), LEAVE_MS);
    return () => window.clearTimeout(id);
  }, [leaving]);
  // Dismissed for good: nothing to say, and nothing of the rows depends on it.
  if (seen) return null;
  return (
    <div
      ref={stripRef}
      className="grid transition-[grid-template-rows,opacity] duration-[160ms] ease-[var(--ease-out-expo)]"
      style={{
        gridTemplateRows: leaving ? "0fr" : "1fr",
        opacity: leaving ? 0 : 1,
      }}
      // Leaving, it is no longer the reader's to press or tab to.
      inert={leaving}
    >
      {/* The clip reaches past the strip by Got it's tap area (12px up, 8px
          right) and gives it back in negative margin, so the fold never
          shaves the button's hit area or its focus ring. */}
      <div className="-mx-2 -mt-3 min-h-0 overflow-hidden px-2 pt-3">
        <div className="pb-5">
          <div role="note" className={noteStripCls}>
            <Info
              aria-hidden
              className={`${noteIconCls} text-[var(--ink-400)]`}
              strokeWidth={1.5}
            />
            {/* One line in the 340px column, so the glyph, the text and Got
                it share the first line's axis — the glyph's `mt-0.5` nudge
                and Got it's matching line height line them up without
                centring either. */}
            <p className="m-0 min-w-0 flex-1">
              Pick a row, then{" "}
              {/* The footer button's own name, set apart so it reads as a
                  label. */}
              <span className="font-medium text-[var(--ink-900)]">
                Watch these points
              </span>
              .
            </p>
            <button
              type="button"
              onClick={(e) => {
                writeHintSeen();
                // Only when Got it held focus (a key press, or a click that
                // focused it): a pointer that never focused it leaves focus
                // where it was.
                if (
                  document.activeElement === e.currentTarget &&
                  stripRef.current
                )
                  nextTabbableAfter(stripRef.current)?.focus();
                if (prefersReducedMotion()) setSeen(true);
                else setLeaving(true);
              }}
              // 17.6px = the strip's 11px × 1.6 line, so the 12px word sits
              // on it. Padding grows the tap target to ~42px tall; the
              // matching negative margins keep the word, and the strip's
              // height, where they were.
              className={`${TEXT_ACTION_CLASS} -my-3 -mr-2 shrink-0 px-2 py-3 leading-[17.6px] whitespace-nowrap`}
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
