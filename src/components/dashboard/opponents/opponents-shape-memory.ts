"use client";

import { useMemo } from "react";
import {
  isCount,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import type { OpponentsScope } from "./opponents-table-layout";
import {
  applyOpponentCut,
  OPPONENTS_PAGE_SIZE,
  RESTING_OPPONENT_CUT,
} from "./opponents-views";

/**
 * What each Opponents page drew at rest the last time this workspace opened
 * it — `loading/shape-memory.ts` keyed to the page's scope, so the `Suspense`
 * fallback holds open the height the table arrives at, or draws the day-zero
 * page when that is what the read resolved to last time (the Matches and
 * Roster skeletons' `PresenceGate` rule).
 *
 * The resting cut, not whatever chip or filter the viewer last left on: a
 * visit always starts at rest (a `?facedBy=` deep link is the one exception,
 * and it is rare enough to take the default).
 */
interface OpponentsShape {
  /** Rows at rest; 0 means the page was at day zero. */
  rows: number;
  /** Day zero's "N matches name no opponent" count, which picks its headline. */
  unnamed?: number;
  /**
   * Of `rows`, how many were scouting-only — drawn last under the scouted
   * divider, which is ~40px the skeleton must hold open too. Absent reads 0.
   */
  scouted?: number;
  /** Team only: the toolbar drew the program pill. Absent reads false. */
  programPicker?: boolean;
}

/** Before anything has been counted. */
export const DEFAULT_OPPONENTS_ROWS = 5;

/** A visit starts on page 1, so hold open at most one page. */
const MAX_PENDING_ROWS = OPPONENTS_PAGE_SIZE;

function isOpponentsShape(value: unknown): value is OpponentsShape {
  const shape = value as OpponentsShape | null;
  return (
    !!shape &&
    isCount(shape.rows) &&
    (shape.unnamed === undefined || isCount(shape.unnamed)) &&
    (shape.scouted === undefined || isCount(shape.scouted)) &&
    (shape.programPicker === undefined ||
      typeof shape.programPicker === "boolean")
  );
}

const surface = (scope: OpponentsScope) => `opponents:${scope}`;

/**
 * What the skeleton should draw: day zero, or this many rows — `scouted` of
 * them under the scouted divider. Capped as a whole, faced rows first, so a
 * long faced list pushes the scouted group to a later page the way the page
 * does.
 */
export function useRecalledOpponentsShape(scope: OpponentsScope): {
  dayZero: boolean;
  rows: number;
  scouted: number;
  unnamed: number;
  programPicker: boolean;
  /** The list ran past one page, so its footer drew the page buttons. */
  pager: boolean;
} {
  const { active } = useWorkspace();
  const shape = useRecalledShape(surface(scope), active.id, isOpponentsShape);
  if (shape?.rows === 0) {
    return {
      dayZero: true,
      rows: 0,
      scouted: 0,
      unnamed: shape.unnamed ?? 0,
      programPicker: false,
      pager: false,
    };
  }
  const total = shape?.rows ?? DEFAULT_OPPONENTS_ROWS;
  const scouted = Math.min(shape?.scouted ?? 0, total);
  const faced = Math.min(total - scouted, MAX_PENDING_ROWS);
  return {
    dayZero: false,
    rows: faced + Math.min(scouted, MAX_PENDING_ROWS - faced),
    scouted: Math.min(scouted, MAX_PENDING_ROWS - faced),
    unnamed: 0,
    // Nothing remembered: a team's opponents play for more than one program
    // far more often than not, so its first visit holds the pill open.
    programPicker: shape ? (shape.programPicker ?? false) : scope === "team",
    pager: total > OPPONENTS_PAGE_SIZE,
  };
}

export function useRememberOpponentsRows<
  T extends Parameters<typeof applyOpponentCut>[0][number],
>(scope: OpponentsScope, opponents: readonly T[], programPicker = false): void {
  const { active } = useWorkspace();
  const { rows, scouted } = useMemo(() => {
    const { visible } = applyOpponentCut(opponents, RESTING_OPPONENT_CUT);
    return {
      rows: visible.length,
      scouted: visible.filter((o) => o.scoutingOnly === true).length,
    };
  }, [opponents]);
  // Zero rows at rest with opponents to list is a default view that hides
  // them all — not day zero, so the skeleton keeps its default row count.
  useRememberShape(
    surface(scope),
    active.id,
    rows > 0
      ? { rows, scouted, programPicker }
      : { rows: DEFAULT_OPPONENTS_ROWS, programPicker },
  );
}

/**
 * Rendered beside the day-zero page (a server component's branch): the next
 * visit's skeleton draws day zero instead of rows that will not arrive.
 * Renders nothing.
 */
export function RememberOpponentsDayZero({
  scope,
  unnamed = 0,
}: {
  scope: OpponentsScope;
  unnamed?: number;
}) {
  const { active } = useWorkspace();
  useRememberShape(surface(scope), active.id, { rows: 0, unnamed });
  return null;
}
