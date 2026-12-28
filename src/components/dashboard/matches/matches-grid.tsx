"use client";

import {
  TABLE_CARD_PADDING,
  TABLE_HEADER_PAD,
} from "@/components/dashboard/shared/table-header";
import { useEffect, useRef, useState } from "react";

import type { DisplayMatch } from "@/lib/data/matches-list-types";
import { DraftCard } from "./draft-card";
import { DraftRow, draftHref, type DraftRowData } from "./draft-row";
import { MatchCardGallery } from "./match-card-gallery";
import { MatchCardList } from "./match-card-list";
import {
  DATE_COL,
  DATE_COL_WITH_YEAR,
  LIST_ROW_FRAME,
  listColumnLabels,
  listGridCols,
  listHeaderTop,
  LIST_CARD_OVERFLOW,
  LIST_MIN_WIDTH,
  TEAM_LIST_CARD_OVERFLOW,
  TEAM_LIST_MIN_WIDTH,
} from "./match-list-layout";
import { cn } from "@/lib/utils";

export type SortField =
  "date" | "uploaded" | "updated" | "opponent" | "event" | "result";
export type SortDir = "asc" | "desc";

interface MatchesGridProps {
  matches: DisplayMatch[];
  /** Half-finished uploads, listed at the top (design 11c). */
  drafts?: DraftRowData[];
  /**
   * Drafts that fill a listed match, keyed by that match's id — drawn as the
   * match row's Draft pill and "Continue" instead of rows of their own
   * (`foldDrafts`).
   */
  foldedDrafts?: ReadonlyMap<string, DraftRowData>;
  newMatchId?: string | null;
  /** Match ids never opened on this account — draws the unread dot. */
  unseenIds?: Set<string>;
  /** Which wizard a draft resumes in. */
  scope?: "personal" | "team";
  /** Rows say what last changed and when ("Recently updated" order). */
  showChange?: boolean;
  /**
   * The Date track is the wide one (`DATE_COL_WITH_YEAR`). Decided from the
   * whole unfiltered list, not from the rows on screen, so the columns keep
   * one x as the pills, filters and pages change.
   */
  needsYear?: boolean;
  /** The first column says when each match was uploaded, not when it was played. */
  showUploaded?: boolean;
  /**
   * Drawn in place of the cards and in the table body when neither `matches`
   * nor `drafts` lists anything: a listed draft is an answer to give.
   */
  empty?: React.ReactNode;
}

export function MatchesGrid({
  matches,
  drafts = [],
  foldedDrafts,
  newMatchId,
  unseenIds,
  scope = "personal",
  showChange = false,
  needsYear = false,
  showUploaded = false,
  empty,
}: MatchesGridProps): React.JSX.Element {
  /* Which layout shows is a width question, so Tailwind answers it rather than
     React. Held in state it could only be read after mount, so the server — which
     has no viewport — always emitted the wide table and a phone painted
     that squeezed table for a frame before an effect swapped in the cards.
     Deciding in CSS renders the right layout the first time, and pins the
     breakpoint to `lg` instead of a 1023px literal with nothing tying it there.

     Both layouts sit in the tree. `hidden` is display:none, so the inactive one
     costs no paint and stays out of both the accessibility tree and the tab
     order. */
  const continueHref = (matchId: string) => {
    const folded = foldedDrafts?.get(matchId);
    return folded ? draftHref(folded.id, scope) : null;
  };
  const cardStyle = {
    padding: TABLE_CARD_PADDING,
    "--date-col": needsYear ? DATE_COL_WITH_YEAR : DATE_COL,
  } as React.CSSProperties;

  return (
    <>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:hidden">
        {drafts.map((draft) => (
          <DraftCard key={draft.id} draft={draft} scope={scope} />
        ))}
        {matches.map((match) => (
          <MatchCardGallery
            key={match.id}
            match={match}
            scope={scope}
            isNew={match.id === newMatchId}
          />
        ))}
        {matches.length === 0 && drafts.length === 0 ? (
          <div className="surface-card md:col-span-2">{empty}</div>
        ) : null}
      </div>

      <div className="@container hidden lg:block">
        {/* The whole table lives in one card (Platform Audit Pb2): surface-card,
            the Roster's 2px 24px 8px chrome — the 52px row is the vertical
            rhythm and the card should not add a second one — no hairline
            under the header, and rows that carry a rounded inset hover instead
            of dividers (SKILL 8a). */}
        <div
          data-matches-table=""
          className={cn(
            "surface-card",
            scope === "personal" ? LIST_CARD_OVERFLOW : TEAM_LIST_CARD_OVERFLOW,
          )}
          style={cardStyle}
        >
          <div
            className={
              scope === "personal" ? LIST_MIN_WIDTH : TEAM_LIST_MIN_WIDTH
            }
          >
            <ColumnNames scope={scope} showUploaded={showUploaded} />
            {/* Rows — no per-item entrance tween. Content must never depend on an
              animation frame to become visible; PageTransition already carries
              the route-level entrance. */}
            <div>
              {drafts.map((draft) => (
                <DraftRow key={draft.id} draft={draft} scope={scope} />
              ))}
              {matches.map((match) => (
                <MatchCardList
                  key={match.id}
                  match={match}
                  scope={scope}
                  showChange={showChange}
                  showUploaded={showUploaded}
                  isNew={match.id === newMatchId}
                  unseen={unseenIds?.has(match.id)}
                  hasDraft={foldedDrafts?.has(match.id) ?? false}
                  continueHref={continueHref(match.id)}
                />
              ))}
              {matches.length === 0 && drafts.length === 0 ? empty : null}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** `--header-h`, as a number: an observer's margin cannot read a variable. */
const HEADER_HEIGHT = 44;

/**
 * The column names, held under the dashboard header while the list scrolls under
 * them: on a short window a page of ten still scrolls, and a reader at its foot
 * needs to know which number is which. Flush at the card inset with no hairline at rest
 * (`tables.md` rule 9); once held, a hairline across the whole card separates
 * them from the rows passing beneath.
 */
function ColumnNames({
  scope,
  showUploaded,
}: {
  scope: "personal" | "team";
  showUploaded: boolean;
}) {
  const restRef = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const rest = restRef.current;
    if (!rest) return;
    // Held once its resting place has gone under the dashboard header.
    const watcher = new IntersectionObserver(
      ([entry]) =>
        setHeld(
          !!entry &&
            !entry.isIntersecting &&
            entry.boundingClientRect.top < HEADER_HEIGHT,
        ),
      { rootMargin: `-${HEADER_HEIGHT}px 0px 0px 0px` },
    );
    watcher.observe(rest);
    return () => watcher.disconnect();
  }, []);
  return (
    <>
      <div ref={restRef} aria-hidden="true" className="-mb-px h-px" />
      <div
        role="row"
        data-held={held || undefined}
        className={cn(
          LIST_ROW_FRAME,
          TABLE_HEADER_PAD,
          listHeaderTop(scope),
          "sticky z-10 -mx-6 bg-[var(--surface-card)] px-6 transition-shadow duration-[var(--duration-hover)]",
          // At rest this white band sits in the card's top corners, so it takes
          // their curve or it paints over them.
          held
            ? "shadow-[0_1px_0_var(--border-hairline)]"
            : "rounded-t-[var(--radius-card)]",
        )}
        style={listGridCols(scope)}
      >
        {listColumnLabels(scope).map((label) => (
          <span
            key={label}
            className="eyebrow-sm min-w-0 truncate"
            role="columnheader"
          >
            {showUploaded && label === "Date" ? "Uploaded" : label}
          </span>
        ))}
      </div>
    </>
  );
}
