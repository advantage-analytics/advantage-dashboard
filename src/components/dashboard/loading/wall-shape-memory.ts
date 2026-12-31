"use client";

import { useEffect, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { rememberShape, useRecalledShape } from "./shape-memory";

/**
 * What a Visualizations wall, a season's or a match's, last drew: how wide its chips, its
 * legend's marks and each card's key were. The strip wraps to a second row on
 * a long name, and a card is left out when nothing was hit for it. Widths
 * only, never the words. Keyed by the page's address.
 */
export interface WallShape {
  chips: number[];
  legend: number[];
  /** One list of key widths per card. */
  cards: number[][];
  /** Per card, whether it drew its split bar, and how tall its hand note ran
   *  (0 for none). */
  feet: { bar: boolean; hand: number }[];
}

const SURFACE = "viz-wall";

const isWidths = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length <= 12 &&
  value.every((width) => typeof width === "number" && width > 0);

function isWallShape(value: unknown): value is WallShape {
  const shape = value as WallShape | null;
  return (
    !!shape &&
    isWidths(shape.chips) &&
    isWidths(shape.legend) &&
    Array.isArray(shape.cards) &&
    shape.cards.length > 0 &&
    shape.cards.length <= 12 &&
    shape.cards.every(isWidths) &&
    Array.isArray(shape.feet) &&
    shape.feet.every(
      (foot) =>
        typeof foot?.bar === "boolean" &&
        typeof foot.hand === "number" &&
        foot.hand >= 0,
    )
  );
}

export function useRecalledWallShape(): WallShape | undefined {
  return useRecalledShape(SURFACE, usePathname(), isWallShape);
}

const widths = (nodes: Iterable<Element>): number[] =>
  [...nodes].map(
    (node) => Math.round(node.getBoundingClientRect().width * 100) / 100,
  );

/** `drawn` changes when the wall draws other cards; false leaves it alone. */
export function useRememberWallShape(
  wall: RefObject<HTMLElement | null>,
  drawn: string | false,
): void {
  const page = usePathname();
  useEffect(() => {
    if (drawn === false) return;
    let live = true;
    // Measured before the typeface is in, every width is another font's.
    void document.fonts.ready.then(() => {
      const root = wall.current;
      if (!live || !root?.getClientRects().length) return;
      const keys = [...root.querySelectorAll("[data-wall-keys]")];
      rememberShape(SURFACE, page, {
        chips: widths(root.querySelectorAll("[data-wall-strip] button")),
        legend: widths(
          root.querySelector('[data-wall-strip] [aria-label="Legend"]')
            ?.children ?? [],
        ),
        cards: keys.map((row) =>
          widths(row.querySelectorAll(":scope > :not(.sr-only)")),
        ),
        feet: keys.map(({ parentElement: card }) => ({
          bar: !!card?.querySelector("[data-wall-split-bar]"),
          hand:
            card
              ?.querySelector("[data-wall-hand-note]")
              ?.getBoundingClientRect().height ?? 0,
        })),
      } satisfies WallShape);
    });
    return () => {
      live = false;
    };
  }, [wall, page, drawn]);
}
