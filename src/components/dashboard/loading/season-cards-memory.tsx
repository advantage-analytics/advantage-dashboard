"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { MATCH_SCOPE_KEYS } from "@/components/dashboard/matches/match-detail/shots/viz-url";
import { rememberInsightLines } from "./insight-shape-memory";
import { rememberShape, useRecalledShape } from "./shape-memory";

/**
 * How tall a season's Statistics last drew its summary and each card under
 * it, for the skeleton (`ProfileStatisticsPanePending`). A card's height turns
 * on what the season holds: a sentence where nothing is analyzed yet, a row
 * more where errors are split, a summary a line longer. Keyed by the page's
 * address, and held only at the pane width it was measured at, since a
 * sentence wraps differently at another.
 */
interface SeasonCards {
  /** The row's width when measured. */
  width: number;
  /** The summary above the row; 0 where the page drew none. */
  insight: number;
  /** Each column's cards, top to bottom. */
  columns: number[][];
}

const SURFACE = "season-cards";
const MOST_COLUMNS = 2;
const MOST_CARDS = 6;

const isSize = (value: unknown, most: number): value is number =>
  typeof value === "number" && value >= 0 && value <= most;

function isSeasonCards(value: unknown): value is SeasonCards {
  const shape = value as SeasonCards | null;
  return (
    !!shape &&
    isSize(shape.width, 4000) &&
    isSize(shape.insight, 1000) &&
    Array.isArray(shape.columns) &&
    shape.columns.length <= MOST_COLUMNS &&
    shape.columns.every(
      (column) =>
        Array.isArray(column) &&
        column.length <= MOST_CARDS &&
        column.every((card) => isSize(card, 3000)),
    )
  );
}

const round = (value: number) => Math.round(value * 10) / 10;

/** Rendered by the loaded view, beside its row (`data-season-row`). */
export function RememberSeasonCards() {
  const page = usePathname();
  // The skeleton draws the page as it opens. A season cut to some of its
  // matches (`MATCH_SCOPE_KEYS`) is not that page.
  const params = useSearchParams();
  const scoped = MATCH_SCOPE_KEYS.some((name) => params?.has(name));
  useEffect(() => {
    if (scoped) return;
    const row = document.querySelector("[data-season-row]");
    if (!row) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const record = () => {
      const { width } = row.getBoundingClientRect();
      // A tab the reader is not on has no box to measure.
      if (width === 0) return;
      const insight = row.previousElementSibling;
      // The card that says there is no summary writes nothing after it lands,
      // so its lines are counted here (`ProfileInsightEmpty`).
      if (insight?.matches('[data-testid="insight-empty"]'))
        rememberInsightLines(page, insight);
      rememberShape(SURFACE, page, {
        width: round(width),
        insight: round(insight?.getBoundingClientRect().height ?? 0),
        columns: [...row.children]
          .slice(0, MOST_COLUMNS)
          .map((column) =>
            [...column.children]
              .slice(0, MOST_CARDS)
              .map((card) => round(card.getBoundingClientRect().height)),
          ),
      } satisfies SeasonCards);
    };
    // The summary is written after the page lands, and a card can grow with
    // it: record what they settle at.
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(record, 300);
    });
    observer.observe(row);
    if (row.previousElementSibling)
      observer.observe(row.previousElementSibling);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [page, scoped]);
  return null;
}

/**
 * The remembered heights as rules over the skeleton's own boxes, which are
 * laid out as the loaded view's are: the summary, then a row of columns of
 * cards (`data-season-pending`). Rules and not props, so the report's shared
 * cards need to know nothing of it. Inside a container query: at any other
 * pane width the skeleton keeps its own sizes.
 */
export function SeasonCardsPendingRules() {
  const cards = useRecalledShape(SURFACE, usePathname(), isSeasonCards);
  if (!cards) return null;
  const held = (height: number) =>
    `{height:${height}px;flex:none;box-sizing:border-box;overflow:hidden}`;
  const rules = [
    cards.insight > 0
      ? `[data-season-pending]>:nth-child(1)${held(cards.insight)}`
      : "",
    ...cards.columns.flatMap((column, c) =>
      column.map(
        (height, card) =>
          `[data-season-pending]>:nth-child(2)>:nth-child(${c + 1})>:nth-child(${card + 1})${held(height)}`,
      ),
    ),
  ].join("");
  return (
    <style>{`@container (min-width:${cards.width - 1}px) and (max-width:${cards.width + 1}px){${rules}}`}</style>
  );
}
