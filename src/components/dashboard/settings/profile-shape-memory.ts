"use client";

import {
  isCount,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * What Settings › Profile and › Connections last drew, for their skeletons:
 * the "6 fields left" note, which narrows the identity card and wraps its
 * photo row, and how many apps were connected.
 */
interface ProfileGaps {
  left: number;
  /** The next gap's own label, "Date of birth". Empty when none is left. */
  next: string;
}

const PROFILE = "settings:profile";
const APPS = "settings:connections";

function isProfileGaps(value: unknown): value is ProfileGaps {
  const gaps = value as ProfileGaps | null;
  return (
    !!gaps &&
    isCount(gaps.left) &&
    typeof gaps.next === "string" &&
    gaps.next.length <= 24
  );
}

/** Signing up asks for the name alone, so a first visit has the rest left. */
const FIRST_VISIT: ProfileGaps = { left: 6, next: "Date of birth" };

export function useRecalledProfileGaps(viewerId: string): ProfileGaps {
  return useRecalledShape(PROFILE, viewerId, isProfileGaps) ?? FIRST_VISIT;
}

export function useRememberProfileGaps(viewerId: string, gaps: ProfileGaps) {
  useRememberShape(PROFILE, viewerId, gaps);
}

/** Most people have connected nothing. */
export function useRecalledConnectedApps(viewerId: string): number {
  return useRecalledShape(APPS, viewerId, isCount) ?? 0;
}

export function useRememberConnectedApps(viewerId: string, apps: number) {
  useRememberShape(APPS, viewerId, apps);
}
