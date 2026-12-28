"use client";

import { useEffect, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { isCount, rememberShape, useRecalledShape } from "./shape-memory";

/**
 * How many lines a season's summary last ran to, for its skeleton and for the
 * card itself while the sentence is on its way: one line more or fewer moves
 * every card under it. Keyed by the page's address, as the season's own shape
 * is (`season-shape-memory.ts`).
 */
export interface InsightShape {
  claim: number;
  description: number;
}

const SURFACE = "season-insight";
const MOST_LINES = 6;

const isLines = (value: unknown): value is number =>
  isCount(value) && value > 0 && value <= MOST_LINES;

function isInsightShape(value: unknown): value is InsightShape {
  const shape = value as InsightShape | null;
  return !!shape && isLines(shape.claim) && isLines(shape.description);
}

/** Undefined until this page has shown a summary on this device. */
export function useRecalledInsightShape(): InsightShape | undefined {
  return useRecalledShape(SURFACE, usePathname(), isInsightShape);
}

function linesOf(node: Element | null | undefined): number {
  if (!node) return 1;
  const line = parseFloat(getComputedStyle(node).lineHeight);
  const lines = Math.round(node.getBoundingClientRect().height / line);
  return Math.min(MOST_LINES, Math.max(1, lines || 1));
}

/** Records a card's two paragraphs as they stand. */
export function rememberInsightLines(page: string, card: Element): void {
  const [claim, description] = card.querySelectorAll("p");
  // A tab the reader is not on has no box to measure.
  if (!claim?.getClientRects().length) return;
  rememberShape(SURFACE, page, {
    claim: linesOf(claim),
    description: linesOf(description),
  } satisfies InsightShape);
}

/** Records the card's two paragraphs once they are what they will stay. */
export function useRememberInsightShape(
  card: RefObject<HTMLElement | null>,
  settled: boolean,
): void {
  const page = usePathname();
  useEffect(() => {
    if (!settled) return;
    if (card.current) rememberInsightLines(page, card.current);
  }, [card, page, settled]);
}
