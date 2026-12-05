"use client";

import {
  isCount,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * How many rows the Staff and Players cards drew the last time this program's
 * page was opened, invitations included, so their skeleton holds the same
 * height (`loading/shape-memory.ts`). Keyed by program, not the active
 * workspace: the page opens any program the viewer belongs to.
 */
interface MembersShape {
  staff: number;
  players: number;
}

const SURFACE = "team-members";

/** Before anything has been counted. */
const DEFAULT_SHAPE: MembersShape = { staff: 2, players: 2 };

function isMembersShape(value: unknown): value is MembersShape {
  const shape = value as MembersShape | null;
  return !!shape && isCount(shape.staff) && isCount(shape.players);
}

export function useRecalledMembersShape(programId: string): MembersShape {
  return useRecalledShape(SURFACE, programId, isMembersShape) ?? DEFAULT_SHAPE;
}

export function useRememberMembersShape(
  programId: string,
  shape: MembersShape,
): void {
  useRememberShape(SURFACE, programId, shape);
}
