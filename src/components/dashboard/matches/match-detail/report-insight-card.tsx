"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type RefObject,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, ChevronDown, ChevronUp, RotateCw } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  splitInsight,
  whyThisQuestion,
} from "@/components/dashboard/matches/match-detail/insight-text";
import { useMatchAskHref } from "@/components/dashboard/matches/match-detail/use-match-ask-href";
import {
  FOOT_LINE,
  InsightFoot,
  InsightMark,
} from "@/components/dashboard/matches/match-detail/insight-mark";
import {
  TEXT_ACTION_BOXED_CLASS,
  TEXT_ACTION_CLASS,
} from "@/lib/ui/text-action";
import type { SummaryState } from "@/lib/data/summary-state";

/**
 * The card's surface (border, radius, shadow). One string shared by the
 * summary, its empty state and the pane skeleton, so a fold reads as one
 * card changing and the three conditions can never drift apart.
 */
export const INSIGHT_SURFACE =
  "shrink-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";

/** `--ease-out-expo`: the DS curve for layout transitions. */
const EASE_OUT_EXPO = [0.23, 1, 0.32, 1] as const;

/** Which toggle should take focus once the other variant has swapped in. */
type PendingFocus = RefObject<"collapse" | "show" | null>;

/**
 * The claim's type in both variants: `.text-body` (13px) sets its own colour
 * and weight and is unlayered, so ink-900 and 500 go inline.
 */
const CLAIM_STYLE = { color: "var(--ink-900)", fontWeight: 500 } as const;

/**
 * The Advantage Intelligence insight at the top of the Statistics view
 * (design 04 F2 expanded, F3 collapsed), successor to the rail's
 * `RailInsightCard`.
 *
 * It shows the viewer's own `meta.summary` and nothing else. That string
 * arrives already picked by side in `page.tsx` (guardrails §4), so neither
 * variant chooses a player. The claim is its first sentence and the evidence
 * is the rest, split by `splitInsight`. Nothing is invented and no figure is
 * emphasised (spec › Decisions 4).
 *
 * Two explicit variants rather than a `collapsed` flag on one component.
 * Collapse is this visit's state, owned by the provider; there is no dismiss
 * (spec › Decisions 5), so the summary can be folded away but always returns.
 *
 * ── The fold ────────────────────────────────────────────────────────────────
 * The card's surface (border, radius, shadow) lives here, not in the
 * variants, so collapsing reads as one card folding rather than one card
 * replaced by another. Its height tweens from the outgoing layout to the
 * incoming one on `--ease-out-expo` (320ms open, 240ms close: exits run
 * faster), and the widgets row below travels with it instead of jumping.
 * Inside, `AnimatePresence`'s `popLayout` lifts the outgoing content out of
 * flow, so the height being measured is always the incoming layout's; the
 * outgoing content fades in 120ms under the clip, the incoming one fades in
 * and settles 4px. The height comes from a `ResizeObserver` on the content.
 *
 * Otherwise only a fold tweens. Any other reflow (a window resize, the sidebar
 * collapsing, the pane crossing its 720px breakpoint) sets the new height on
 * the same frame, because a tween there would clip the summary's last line or
 * leave a blank band for the length of the fold. A fold is marked by the
 * toggle's click handler and cleared when its height animation completes.
 *
 * A new summary written while the card is open is the other change that
 * tweens: it may set in more lines or fewer (`useArrival`).
 *
 * Reduced motion: no height tween and no travel. The swap is immediate and
 * only the crossfade remains, which still says the content changed.
 *
 * Focus: the pressed toggle unmounts with its variant, so the other variant's
 * toggle takes focus as it mounts. The request is made in the click handler,
 * which is why a first render never steals focus.
 */
export function MatchReportInsight() {
  const { state, meta } = useMatchReport();
  const reduceMotion = useReducedMotion();
  const arrival = useArrival(meta.summary, meta.summaryState);
  const pendingFocusRef = useRef<"collapse" | "show" | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  // The fold in flight, as the content height it started from. Raised by the
  // toggle's click handler, just before the insight state changes; lowered
  // once a height animation completes at a different height, so a no-op
  // completion that fires before the incoming layout is measured cannot end
  // the fold early.
  const [foldFrom, setFoldFrom] = useState<number | null>(null);
  const folding = foldFrom !== null;
  // One call per toggle: mark the fold, and name the toggle that should take
  // focus once the other variant has swapped in.
  const startFold = useCallback(
    (focusNext: "collapse" | "show") => {
      pendingFocusRef.current = focusNext;
      setFoldFrom(contentHeight ?? 0);
    },
    [contentHeight],
  );

  const observerRef = useRef<ResizeObserver | null>(null);
  const measure = useCallback((node: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!node) return;
    const resize = new ResizeObserver(([entry]) => {
      setContentHeight(
        entry.borderBoxSize?.[0]?.blockSize ??
          entry.target.getBoundingClientRect().height,
      );
    });
    resize.observe(node);
    observerRef.current = resize;
  }, []);

  // No summary — an empty string counts too — is the card's anatomy holding
  // a statement of what is missing (`InsightEmpty`), never a stand-in
  // finding. `StatisticsView` withholds the card altogether when the match
  // has no points, so a view with nothing says so once, not per card.
  if (!meta.summary) return <InsightEmpty />;

  const collapsed = state.insight === "collapsed";

  return (
    <section
      aria-label="Advantage Intelligence summary"
      data-tour="insight"
      className={INSIGHT_SURFACE}
    >
      {/* The tween runs inside the border, so the measured content height is
          exactly the height the clip gets. On the bordered section itself it
          would include the 2px of border and clip the content by that much. */}
      <motion.div
        className="relative"
        initial={false}
        animate={{ height: contentHeight ?? "auto" }}
        transition={{
          duration:
            reduceMotion || !(folding || arrival) ? 0 : collapsed ? 0.24 : 0.32,
          ease: EASE_OUT_EXPO,
        }}
        onAnimationComplete={() => {
          if (contentHeight !== foldFrom) setFoldFrom(null);
        }}
      >
        <div ref={measure}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={collapsed ? "collapsed" : "expanded"}
              initial={{ opacity: 0, y: reduceMotion ? 0 : collapsed ? -4 : 4 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: {
                  duration: reduceMotion ? 0.15 : 0.22,
                  delay: reduceMotion ? 0 : 0.06,
                  ease: EASE_OUT_EXPO,
                },
              }}
              exit={{
                opacity: 0,
                transition: { duration: 0.12, ease: "linear" },
              }}
            >
              {collapsed ? (
                <InsightCollapsed
                  pendingFocusRef={pendingFocusRef}
                  onFold={startFold}
                />
              ) : (
                <InsightExpanded
                  arrival={arrival}
                  pendingFocusRef={pendingFocusRef}
                  onFold={startFold}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </section>
  );
}

/** A new summary that has just come in, for as long as it is written out. */
interface Arrival {
  /** The one it replaced; null where the words came out the same. */
  replaced: string | null;
}

/** One word after another, and the last one's fade (globals.css). */
const WORD_MS = 32;
const WORDS_IN_MS = 400;
/** "Updated just now" stays at least this long. */
const NOTE_MS = 2400;

const wordsOf = (text: string) => text.split(" ");

/**
 * Whether the summary on the card has just been written: only one the reader
 * saw being written, so opening the page, or a summary that changes for any
 * other reason, moves nothing.
 */
function useArrival(
  summary: string | null,
  state: SummaryState,
): Arrival | null {
  const [seen, setSeen] = useState({ summary, state });
  const [arrival, setArrival] = useState<Arrival | null>(null);
  if (seen.summary !== summary || seen.state !== state) {
    const changed = seen.summary !== summary;
    setSeen({ summary, state });
    if (state === "writing") setArrival(null);
    else if (seen.state === "writing" && (state === "current" || changed)) {
      setArrival({ replaced: changed ? seen.summary : null });
    }
  }
  const words = summary ? wordsOf(summary).length : 0;
  useEffect(() => {
    if (!arrival) return;
    const done = window.setTimeout(
      () => setArrival(null),
      Math.max(NOTE_MS, WORDS_IN_MS + words * WORD_MS),
    );
    return () => window.clearTimeout(done);
  }, [arrival, words]);
  return arrival;
}

/**
 * The card with no summary to show: the expanded variant's anatomy — the
 * claim slot, the evidence slot, the credit foot — with the two text slots
 * saying what is missing and what fills them, in the quiet inks. No toggle
 * (there is nothing to fold), no link, no figure, no invented sentence a
 * screen reader could read out as a finding. It is a status, and says so.
 */
export function InsightEmpty() {
  return (
    <section
      aria-label="Advantage Intelligence summary"
      role="status"
      data-testid="insight-empty"
      data-tour="insight"
      className={INSIGHT_SURFACE}
    >
      <div className="flex flex-col gap-2 p-[16px_20px_12px]">
        <p
          className="text-body [text-wrap:pretty]"
          style={{ color: "var(--ink-700)", fontWeight: 500 }}
        >
          No Advantage Intelligence summary for this match.
        </p>
        <p className="text-[11px] leading-[1.6] [text-wrap:pretty] text-[var(--ink-600)]">
          One is written when a match is analysed from video or imported from
          SwingVision: the claim first, then the numbers behind it.
        </p>
        <InsightFoot />
      </div>
    </section>
  );
}

/**
 * A stable ref callback that focuses the toggle this variant was swapped in
 * by, once, and never on a first render (nothing requested it then).
 */
function useFocusWhenRequested(
  pendingFocusRef: PendingFocus,
  which: "collapse" | "show",
) {
  return useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element || pendingFocusRef.current !== which) return;
      pendingFocusRef.current = null;
      element.focus({ preventScroll: true });
    },
    [pendingFocusRef, which],
  );
}

/**
 * One column, and the text runs the card's full width: the claim at 13px
 * medium ink-900, the evidence under it at 11px, then a foot row with the
 * engine credit and Collapse (sizes reduced at the user's request,
 * 2026-09-16). Across the whole pane a 2–3 sentence summary sets as a line or
 * two. No `max-w`, so the text's edges line up with the widgets row below.
 * The card's surface is `MatchReportInsight`'s; this is its content.
 */
function InsightExpanded({
  arrival,
  pendingFocusRef,
  onFold,
}: {
  arrival: Arrival | null;
  pendingFocusRef: PendingFocus;
  /** Marks the height change about to follow as a fold, so it tweens. */
  onFold: (focusNext: "collapse" | "show") => void;
}) {
  const { actions, meta } = useMatchReport();
  const focusRef = useFocusWhenRequested(pendingFocusRef, "collapse");
  const update = useSummaryUpdate();
  if (!meta.summary) return null;

  return (
    <div className="flex flex-col gap-2 p-[16px_20px_12px]">
      <div className="relative">
        {arrival?.replaced && (
          <div
            data-summary-old=""
            aria-hidden="true"
            inert
            className="absolute inset-x-0 top-0"
          >
            <SummaryText summary={arrival.replaced} />
          </div>
        )}
        <SummaryText
          summary={meta.summary}
          writingIn={Boolean(arrival?.replaced)}
        />
      </div>

      <InsightFoot writing={update.writing}>
        <div className="flex-1" />
        <SummaryBehind update={update} justWritten={arrival !== null} />
        <ChromeTooltip label="Collapse summary" side="top">
          <button
            ref={focusRef}
            type="button"
            aria-label="Collapse summary"
            aria-expanded="true"
            onClick={() => {
              onFold("show");
              actions.collapseInsight();
            }}
            className="-mr-[5px] inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--ink-400)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-700)]"
          >
            <ChevronUp
              className="size-3.5"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>
        </ChromeTooltip>
      </InsightFoot>
    </div>
  );
}

/**
 * The claim over the evidence. `writingIn`: each word fades in after the one
 * before it, with "Why this" last. The words are spans only for that long, and
 * all of them are in the page from the start, so a screen reader and a line
 * break see the sentence whole.
 */
function SummaryText({
  summary,
  writingIn = false,
}: {
  summary: string;
  writingIn?: boolean;
}) {
  const { claim, evidence } = splitInsight(summary);
  const claimWords = wordsOf(claim).length;
  const text = (words: string, from: number) =>
    writingIn
      ? wordsOf(words).map((word, i) => (
          <span key={i} data-summary-word="" style={wordAt(from + i)}>
            {i > 0 && " "}
            {word}
          </span>
        ))
      : words;
  // In its span either way: a link taken out and put back loses the focus.
  const why = (
    <span
      data-summary-word={writingIn ? "" : undefined}
      style={writingIn ? wordAt(wordsOf(summary).length) : undefined}
    >
      <WhyThisSuffix claim={claim} />
    </span>
  );
  return (
    <div className="flex flex-col gap-2">
      {/* The claim is a headline, so it balances; the evidence is prose and
          stays `pretty`. */}
      <p className="text-body [text-wrap:balance]" style={CLAIM_STYLE}>
        {text(claim, 0)}
        {!evidence && why}
      </p>

      {evidence && (
        <p className="text-[11px] leading-[1.6] [text-wrap:pretty] text-[var(--ink-700)]">
          {text(evidence, claimWords)}
          {why}
        </p>
      )}
    </div>
  );
}

/** When a word starts, for `[data-summary-word]`'s delay. */
const wordAt = (index: number) =>
  ({ "--word-delay": `${index * WORD_MS}ms` }) as CSSProperties;

/** How often a summary being written is asked after. */
const WRITING_POLL_MS = 5000;
/** A reader's wait: a whole page read each time, so slower and bounded. */
const READER_POLL_MS = 20_000;
const READER_READS = 9;

type SummaryUpdate = ReturnType<typeof useSummaryUpdate>;

/** Update summary, and the wait for one being written, here or by Finish. */
function useSummaryUpdate() {
  const { meta } = useMatchReport();
  const { matchId, summaryState, updateSummary } = meta;
  const router = useRouter();
  const [asking, startAsking] = useTransition();
  const [refused, setRefused] = useState(false);
  const elsewhere = summaryState === "writing" && !asking;
  useEffect(() => {
    if (!elsewhere) return;
    // A reader who may not check the match cannot ask whether it is still
    // being written: the page is read again instead, a few times.
    if (!updateSummary) {
      let reads = 0;
      const read = window.setInterval(() => {
        reads += 1;
        if (reads >= READER_READS) window.clearInterval(read);
        router.refresh();
      }, READER_POLL_MS);
      return () => window.clearInterval(read);
    }
    const poll = window.setInterval(() => {
      updateSummary.isWriting(matchId).then(
        (writing) => {
          if (!writing) router.refresh();
        },
        () => {},
      );
    }, WRITING_POLL_MS);
    return () => window.clearInterval(poll);
  }, [elsewhere, updateSummary, matchId, router]);
  return {
    writing: asking || summaryState === "writing",
    failed: refused || summaryState === "failed",
    current: summaryState === "current",
    /** Null for whoever may not check the match. */
    ask:
      updateSummary &&
      (() =>
        startAsking(async () => {
          const { ok } = await updateSummary
            .write(matchId)
            .catch(() => ({ ok: false }));
          setRefused(!ok);
          // Still asking until the page says it is being written.
          if (ok) startAsking(() => router.refresh());
        })),
  };
}

/**
 * The summary is older than the fixes: said at the right of the foot, with
 * Update summary for whoever may check the match. Only after a check left
 * part way, since finishing one writes it (`summary-state.ts`). While one is
 * being written, here or by Finish, the line says that instead, with a light
 * passing over it, and the card takes it when it is ready.
 */
function SummaryBehind({
  update: { writing, failed, current, ask },
  justWritten,
}: {
  update: SummaryUpdate;
  justWritten: boolean;
}) {
  if (current && !writing && !justWritten) return null;
  if (writing || current) {
    return (
      <span
        // One element for both, so a screen reader hears it change.
        role="status"
        data-summary-status={writing ? "writing" : "written"}
        className="text-micro min-w-0 truncate pr-1.5"
        style={FOOT_LINE}
      >
        {writing ? "Writing a new summary…" : "Updated just now"}
      </span>
    );
  }
  return (
    <>
      <span
        role={failed ? "alert" : undefined}
        className="text-micro min-w-0 truncate"
        style={FOOT_LINE}
      >
        {failed
          ? "Couldn't write a new summary."
          : "Doesn't include the latest fixes"}
      </span>
      {ask && (
        <button
          type="button"
          data-update-summary=""
          onClick={ask}
          className={`${TEXT_ACTION_BOXED_CLASS} inline-flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-element)] px-1.5`}
        >
          <RotateCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
          {failed ? "Try again" : "Update summary"}
        </button>
      )}
    </>
  );
}

/**
 * F3: one 44px line holding the mark, the claim cut to one line, then Show
 * (the only blue). Collapse is session state that starts at "expanded", so
 * this variant only appears after the player collapses the card this visit.
 *
 * 42px of content inside the card's 1px border keeps the row at F3's 44px.
 * The card's surface is `MatchReportInsight`'s; this is its content.
 */
function InsightCollapsed({
  pendingFocusRef,
  onFold,
}: {
  pendingFocusRef: PendingFocus;
  /** Marks the height change about to follow as a fold, so it tweens. */
  onFold: (focusNext: "collapse" | "show") => void;
}) {
  const { actions, meta } = useMatchReport();
  const focusRef = useFocusWhenRequested(pendingFocusRef, "show");
  if (!meta.summary) return null;
  const { claim } = splitInsight(meta.summary);

  return (
    <div className="flex h-[42px] items-center gap-2.5 pr-3 pl-5">
      {/* No credit line here, so the mark names the engine for a screen reader. */}
      <InsightMark label="Advantage Intelligence" />
      <p className="text-body min-w-0 flex-1 truncate" style={CLAIM_STYLE}>
        {claim}
      </p>
      <button
        ref={focusRef}
        type="button"
        aria-expanded="false"
        onClick={() => {
          onFold("collapse");
          actions.expandInsight();
        }}
        className={`${TEXT_ACTION_BOXED_CLASS} inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-element)] px-2 py-1 whitespace-nowrap`}
      >
        Show
        <ChevronDown
          className="size-3.5"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

/**
 * "Why this", space-led so it trails inline text, or nothing at all when the
 * report offers no way into Ask (`useMatchAskHref`: the public share page and
 * the sample match, which have no door there, and a match read from the
 * other workspace, where Ask would drop the tag).
 *
 * It opens Ask with this match tagged and a question about `claim` in the
 * composer (`whyThisQuestion`). Nothing is sent: the player presses send, so
 * the click spends no question. A blue word rests on `--blue` and hovers to
 * `--blue-hover` (foundations › Text Colors). It is a text link, so it gets
 * no tooltip.
 */
function WhyThisSuffix({ claim }: { claim: string }) {
  const href = useMatchAskHref(whyThisQuestion(claim));
  if (!href) return null;
  return (
    <>
      {" "}
      <Link
        href={href}
        data-ask-about="why-this"
        className={`${TEXT_ACTION_CLASS} tracking-normal whitespace-nowrap`}
      >
        Why this
        <ArrowUpRight
          className="ml-[3px] inline-block size-3 align-[-1px]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Link>
    </>
  );
}
