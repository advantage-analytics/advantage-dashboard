"use client";

import { useEffect } from "react";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  isCount,
  recallShape,
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";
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
}

const SURFACE = "report-facts";
/** The most reports remembered per workspace; the oldest visit goes first. */
const KEEP = 40;
/** The icon and its gap, which the words' width leaves out. */
const ICON_SPACE = 19;

function isFact(value: unknown): value is FactShape {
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
        (seen.checking === undefined || typeof seen.checking === "boolean"),
    )
  );
}

/** What this match drew last time, or undefined on a first visit. */
export function useRecalledReport(
  workspaceId: string,
  matchId: string | undefined,
): SeenReport | undefined {
  return useRecalledShape(SURFACE, workspaceId, isSeen)?.find(
    (seen) => seen.id === matchId,
  );
}

/** Newest first, this match once, never more than `KEEP`. */
export function withReport(
  seen: readonly SeenReport[],
  report: SeenReport,
): SeenReport[] {
  return [report, ...seen.filter(({ id }) => id !== report.id)].slice(0, KEEP);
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
      const line = document.querySelector("[data-report-facts]");
      if (!live || !line) return;
      // One left out at this width has no box, and no bar to come.
      const drawn = [...line.children].filter(
        (fact) => fact.getClientRects().length > 0,
      );
      const facts = drawn.map((fact) => ({
        kind: (fact.getAttribute("data-fact") ?? "status") as FactKind,
        width: Math.max(
          0,
          Math.round(fact.getBoundingClientRect().width) - ICON_SPACE,
        ),
      }));
      // In the page on every view, folded away on all but Video.
      const rows = document.querySelector("[data-playlist-rows]");
      const playlists = rows?.querySelectorAll("[data-playlist-row]").length;
      const seen = recallShape(SURFACE, active.id, isSeen) ?? [];
      const report: SeenReport = {
        id: match.id,
        facts,
        playlists,
        checking: hasSavedChecks(match.scoringCorrected, points),
      };
      rememberShape(SURFACE, active.id, withReport(seen, report), [report]);
    });
    return () => {
      live = false;
    };
  }, [active.id, match, points]);

  return null;
}
