"use client";

import { usePathname } from "next/navigation";
import { useRecalledShape, useRememberShape } from "./shape-memory";

/**
 * What a season's Statistics last drew that its skeleton cannot know before
 * the season is read. Keyed by the page's own address, so each player's page
 * remembers its own.
 */
export interface SeasonShape {
  /** Errors split into unforced and forced: Head to head has one row more. */
  split: boolean;
  /** Who came to the net: a side that never did has no second bar. */
  net: readonly [you: boolean, opponents: boolean];
}

const SURFACE = "season-statistics";

/** Before this page has said otherwise. */
const DEFAULT_SHAPE: SeasonShape = { split: false, net: [true, true] };

function isSeasonShape(value: unknown): value is SeasonShape {
  const shape = value as SeasonShape | null;
  return (
    !!shape &&
    typeof shape.split === "boolean" &&
    Array.isArray(shape.net) &&
    shape.net.length === 2 &&
    shape.net.every((side) => typeof side === "boolean")
  );
}

export function useRecalledSeasonShape(): SeasonShape {
  return (
    useRecalledShape(SURFACE, usePathname(), isSeasonShape) ?? DEFAULT_SHAPE
  );
}

/** Rendered by the loaded view. Draws nothing. */
export function RememberSeasonShape({ split, net }: SeasonShape) {
  useRememberShape(SURFACE, usePathname(), { split, net });
  return null;
}
