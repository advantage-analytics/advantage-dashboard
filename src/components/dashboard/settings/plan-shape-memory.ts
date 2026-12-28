"use client";

import {
  isCount,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * What Settings › Plan and › Usage last drew, for their skeletons
 * (`loading/shape-memory.ts`): the parts no workspace field can say before
 * the page's own reads land.
 */

/** The top of Settings › Plan: the free match's gift tile, the hours card. */
interface PlanShape {
  gift: boolean;
  /** `split` is a subscriber's `VideoHoursCard`, `one` the one-figure card. */
  hours: "none" | "one" | "split";
}

const PLAN = "settings:plan";

function isPlanShape(value: unknown): value is PlanShape {
  const shape = value as PlanShape | null;
  return (
    !!shape &&
    typeof shape.gift === "boolean" &&
    (shape.hours === "none" || shape.hours === "one" || shape.hours === "split")
  );
}

export function useRecalledPlanShape(
  workspaceId: string,
): PlanShape | undefined {
  return useRecalledShape(PLAN, workspaceId, isPlanShape);
}

/** Rendered beside the loaded page. Renders nothing. */
export function RememberPlanShape({
  workspaceId,
  gift,
  hours,
}: PlanShape & { workspaceId: string }) {
  useRememberShape(PLAN, workspaceId, { gift, hours });
  return null;
}

/** A program's card on Settings › Usage: this month's lines. */
interface ProgramUsageShape {
  lines: number;
  scouting: boolean;
}

const PROGRAM_USAGE = "settings:program-usage";

function isProgramUsageShape(value: unknown): value is ProgramUsageShape {
  const shape = value as ProgramUsageShape | null;
  return !!shape && isCount(shape.lines) && typeof shape.scouting === "boolean";
}

/** Keyed by program: the page draws one card per team the viewer is on. */
export function useRecalledProgramUsageShape(
  programId: string,
): ProgramUsageShape | undefined {
  return useRecalledShape(PROGRAM_USAGE, programId, isProgramUsageShape);
}

export function useRememberProgramUsageShape(
  programId: string,
  shape: ProgramUsageShape,
): void {
  useRememberShape(PROGRAM_USAGE, programId, shape);
}
