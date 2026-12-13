"use client";

import { createContext, use, type ReactNode } from "react";

/**
 * Clean match (prototype): whether this viewer may clean, and the one-off
 * "open the film room in clean mode" request the title row's flag and the ⋯
 * menu make. Its own context, like the pending cut (`film-cut-context.tsx`),
 * because the film subtree must not depend on the report context.
 */
interface CleanRequest {
  /** Admin/internal prototype gate on an analysed match with video. */
  canClean: boolean;
  requested: boolean;
  clear: () => void;
}

const CleanRequestContext = createContext<CleanRequest>({
  canClean: false,
  requested: false,
  clear: () => {},
});

export function CleanRequestProvider({
  canClean,
  requested,
  onClear,
  children,
}: {
  canClean: boolean;
  requested: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <CleanRequestContext value={{ canClean, requested, clear: onClear }}>
      {children}
    </CleanRequestContext>
  );
}

export function useCleanRequest(): CleanRequest {
  return use(CleanRequestContext);
}
