"use client";

import { useEffect } from "react";
import {
  recallShape,
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * Which two sides came to the net, for a match whose Net game card had a side
 * that never did: the card is shorter, and Rally length above it takes the
 * room. Most matches have both, so only the others are written down.
 */
export type NetSides = [you: boolean, opponent: boolean];

const SURFACE = "match-net";

function isNetSides(value: unknown): value is NetSides {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((side) => typeof side === "boolean")
  );
}

export function useRecalledNetSides(
  matchId: string | undefined,
): NetSides | undefined {
  return useRecalledShape(SURFACE, matchId ?? "", isNetSides);
}

export function useRememberNetSides(
  matchId: string,
  you: boolean,
  opponent: boolean,
): void {
  useEffect(() => {
    if (you && opponent && !recallShape(SURFACE, matchId, isNetSides)) return;
    rememberShape(SURFACE, matchId, [you, opponent] satisfies NetSides);
  }, [matchId, you, opponent]);
}
