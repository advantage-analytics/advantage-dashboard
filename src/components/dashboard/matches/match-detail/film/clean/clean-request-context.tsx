"use client";

import { createContext, use, type ReactNode } from "react";

import type { CleanCompareResult } from "@/app/dashboard/matches/(detail)/[matchId]/clean-compare-actions";

import type { VendorCalls } from "./clean-checks";

/** `loadCleanCompare`, the server action, as the page hands it down. */
export type LoadCleanCompare = (matchId: string) => Promise<CleanCompareResult>;

/** `loadVendorCalls`, the server action, as the page hands it down. */
export type LoadVendorCalls = (matchId: string) => Promise<VendorCalls>;

/**
 * Clean match (prototype): whether this viewer may clean, and the one-off
 * "open the film room in clean mode" request the title row's flag and the ⋯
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
  requested: boolean;
  clear: () => void;
}

const CleanRequestContext = createContext<CleanRequest>({
  canClean: false,
  loadCompare: null,
  loadCalls: null,
  requested: false,
  clear: () => {},
});

export function CleanRequestProvider({
  canClean,
  loadCompare,
  loadCalls,
  requested,
  onClear,
  children,
}: {
  canClean: boolean;
  loadCompare: LoadCleanCompare | null;
  loadCalls: LoadVendorCalls | null;
  requested: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <CleanRequestContext
      value={{ canClean, loadCompare, loadCalls, requested, clear: onClear }}
    >
      {children}
    </CleanRequestContext>
  );
}

export function useCleanRequest(): CleanRequest {
  return use(CleanRequestContext);
}
