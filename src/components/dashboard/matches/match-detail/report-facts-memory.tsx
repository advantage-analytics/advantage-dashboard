"use client";

import { useEffect } from "react";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  isCount,
  recallShape,
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";
import { shapeHash } from "@/components/dashboard/loading/shape-cookie";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { hasSavedChecks } from "./film/check-bar";
import { FACT_ICONS, type FactKind } from "./report-fact-icons";

/**
 * Which facts each report's line drew and how wide their words were, for the
 * report's skeleton (`loading/shape-memory.ts`). Kept per match, because the
 * line differs match to match: a return visit draws its own, a first visit
 * the default four or five. Kinds and widths only, never the words.
 */
export interface FactShape {
  kind: FactKind;
  width: number;
}

interface SeenReport {
  id: string;
  facts: FactShape[];
  /** How many playlists hung under the Video row; absent when none could. */
  playlists?: number;
  /** Some of it had been checked, so the check bar says Keep checking. */
  checking?: boolean;
  /** False where the match had no points, so Statistics drew one sentence. */
  points?: boolean;
}

const SURFACE = "report-facts";
/** The most reports remembered per workspace; the oldest visit goes first. */
const KEEP = 40;
/** The icon and its gap, which the words' width leaves out. */
const ICON_SPACE = 19;

export function isFact(value: unknown): value is FactShape {
  const fact = value as FactShape | null;
  return (
    !!fact &&
    (fact.kind === "status" || Object.hasOwn(FACT_ICONS, fact.kind)) &&
    isCount(fact.width)
  );
}

function isSeen(value: unknown): value is SeenReport[] {
  return (
    Array.isArray(value) &&
    value.every(
      (seen: SeenReport | null) =>
        typeof seen?.id === "string" &&
        Array.isArray(seen.facts) &&
        seen.facts.length <= 6 &&
        seen.facts.every(isFact) &&
        (seen.playlists === undefined || isCount(seen.playlists)) &&
        (seen.checking === undefined || typeof seen.checking === "boolean") &&
        (seen.points === undefined || typeof seen.points === "boolean"),
    )
  );
}

/** What this match drew last time, or undefined on a first visit. */
export function useRecalledReport(
  workspaceId: string,
  matchId: string | undefined,
): SeenReport | undefined {
  // The cookie's copy names its match by hash (`RememberReportFacts`).
  const hashed = matchId && shapeHash(matchId);
  return useRecalledShape(SURFACE, workspaceId, isSeen)?.find(
    (seen) => seen.id === matchId || seen.id === hashed,
  );
}

/** Newest first, this match once, never more than `KEEP`. */
export function withReport(
  seen: readonly SeenReport[],
  report: SeenReport,
): SeenReport[] {
  return [report, ...seen.filter(({ id }) => id !== report.id)].slice(0, KEEP);
}

/** The facts line on screen, or null where the page has none. */
export function measureReportFacts(): FactShape[] | null {
  const line = document.querySelector("[data-report-facts]");
  if (!line) return null;
  // One left out at this width has no box, and no bar to come.
  const drawn = [...line.children].filter(
    (fact) => fact.getClientRects().length > 0,
  );
  return drawn.slice(0, 6).map((fact) => ({
    kind: (fact.getAttribute("data-fact") ?? "status") as FactKind,
    width: Math.min(
      500,
      Math.max(0, Math.round(fact.getBoundingClientRect().width) - ICON_SPACE),
    ),
  }));
}

/**
 * Records the facts line beside it and how many playlists the rail lists. Its
 * own component, drawn by the signed-in report alone: the shared, admin and
 * sample reports have no workspace to keep it under.
 */
export function RememberReportFacts() {
  const { match, points } = useMatchData();
  const { active } = useWorkspace();

  useEffect(() => {
    let live = true;
    // Once the typeface is in: measured before it, every width is another
    // font's.
    void document.fonts.ready.then(() => {
      const facts = measureReportFacts();
      if (!live || !facts) return;
      // In the page on every view, folded away on all but Video.
      const rows = document.querySelector("[data-playlist-rows]");
      const playlists = rows?.querySelectorAll("[data-playlist-row]").length;
      const seen = recallShape(SURFACE, active.id, isSeen) ?? [];
      const report: SeenReport = {
        id: match.id,
        facts,
        playlists,
        checking: hasSavedChecks(match.scoringCorrected, points),
        points: points.length > 0,
      };
      // The cookie keeps this report alone, and not under the match's id.
      rememberShape(SURFACE, active.id, withReport(seen, report), [
        { ...report, id: shapeHash(match.id) },
      ]);
    });
    return () => {
      live = false;
    };
  }, [active.id, match, points]);

  return null;
}
