"use client";

import { createContext, use, type ReactNode } from "react";

import type { CleanCompareResult } from "@/app/dashboard/matches/(detail)/[matchId]/clean-compare-actions";

import type {
  SaveCleanMatchInput,
  SaveCleanMatchResult,
  UndoCleanMatchResult,
} from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";

import type { VendorBalls } from "./clean-checks";

/** `loadCleanCompare`, the server action, as the page hands it down. */
export type LoadCleanCompare = (matchId: string) => Promise<CleanCompareResult>;

/** `loadVendorCalls`, the server action, as the page hands it down. */
export type LoadVendorCalls = (matchId: string) => Promise<VendorBalls>;

/** `saveCleanMatch`, the server action, as the page hands it down. */
export type SaveCleanMatch = (
  input: SaveCleanMatchInput,
) => Promise<SaveCleanMatchResult>;

/** `undoCleanMatch`, the server action, as the page hands it down. */
export type UndoCleanMatch = (matchId: string) => Promise<UndoCleanMatchResult>;

/** `recordCheckMinute`, the server action, as the page hands it down. */
export type RecordCheckMinute = (matchId: string) => Promise<unknown>;

/**
 * Clean match (prototype): whether this viewer may clean, and the one-off
 * "open the film room in clean mode" request the first-check line and the ⋯
 * menu make. Its own context, like the pending cut (`film-cut-context.tsx`),
 * because the film subtree must not depend on the report context.
 */
interface CleanRequest {
  /** Admin/internal prototype gate on an analysed match with video. */
  canClean: boolean;
  /** Compare mode's loader (admins); null: no compare. */
  loadCompare: LoadCleanCompare | null;
  /** The vendor's own calls (admins); null: the checks on them stay quiet. */
  loadCalls: LoadVendorCalls | null;
  /** Saves a cleaning and rebuilds the stats (admins); null: Done saves nothing. */
  save: SaveCleanMatch | null;
  /** Takes back the last saved cleaning (admins). */
  undoSave: UndoCleanMatch | null;
  /** Counts a minute spent checking; null: not counted. */
  recordMinute: RecordCheckMinute | null;
  requested: boolean;
  clear: () => void;
  /** What the Video tab counted as left to check; null: not counted. */
  reportLeft: (left: number | null) => void;
}

const CleanRequestContext = createContext<CleanRequest>({
  canClean: false,
  loadCompare: null,
  loadCalls: null,
  save: null,
  undoSave: null,
  recordMinute: null,
  requested: false,
  clear: () => {},
  reportLeft: () => {},
});

export function CleanRequestProvider({
  canClean,
  loadCompare,
  loadCalls,
  save,
  undoSave,
  recordMinute,
  requested,
  onClear,
  reportLeft,
  children,
}: {
  canClean: boolean;
  loadCompare: LoadCleanCompare | null;
  loadCalls: LoadVendorCalls | null;
  save: SaveCleanMatch | null;
  undoSave: UndoCleanMatch | null;
  recordMinute: RecordCheckMinute | null;
  requested: boolean;
  onClear: () => void;
  reportLeft: (left: number | null) => void;
  children: ReactNode;
}) {
  return (
    <CleanRequestContext
      value={{
        canClean,
        loadCompare,
        loadCalls,
        save,
        undoSave,
        recordMinute,
        requested,
        clear: onClear,
        reportLeft,
      }}
    >
      {children}
    </CleanRequestContext>
  );
}

export function useCleanRequest(): CleanRequest {
  return use(CleanRequestContext);
}
