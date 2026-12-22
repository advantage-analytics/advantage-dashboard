"use client";

import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { ReportPoint } from "@/lib/data/match-verification";

/**
 * Flag a point: the Video view's way into "Something still wrong? Tell us".
 *
 * On a match Verified by Advantage the report dialog belongs to the Verified
 * fact in the title row (`VerifiedFact`), which files a `match_issue` request
 * for the admin queue. The point card's flag asks it to open on that point.
 * This is only the wire between the two: the fact registers a way to open
 * its dialog, and the card calls it. Nothing server-side is imported here,
 * so the film tab can read it wherever it is bundled.
 *
 * With no provider, or no fact that may report (an unverified match, the
 * share page, the sample), `available` is false and the card draws no flag.
 */

interface PointReport {
  /** A Verified fact that may report is on the page. */
  available: boolean;
  /** Open the report dialog on this point. */
  ask: (point: ReportPoint) => void;
  /** `VerifiedFact`: how to open the dialog; returns its un-register. */
  register: (open: (point: ReportPoint) => void) => () => void;
}

const PointReportContext = createContext<PointReport | null>(null);

export function PointReportProvider({ children }: { children: ReactNode }) {
  // Every fact that may report, newest last. A page can hold two: the title
  // row's and the one inside Edit match. Closing the dialog must give the
  // flag back to the title row's, so each un-register removes only its own.
  const openers = useRef<((point: ReportPoint) => void)[]>([]);
  const [available, setAvailable] = useState(false);
  const register = useCallback((open: (point: ReportPoint) => void) => {
    openers.current = [...openers.current, open];
    setAvailable(true);
    return () => {
      openers.current = openers.current.filter((o) => o !== open);
      setAvailable(openers.current.length > 0);
    };
  }, []);
  const ask = useCallback(
    (point: ReportPoint) => openers.current.at(-1)?.(point),
    [],
  );
  const value = useMemo(
    () => ({ available, ask, register }),
    [available, ask, register],
  );
  return <PointReportContext value={value}>{children}</PointReportContext>;
}

export function useOptionalPointReport(): PointReport | null {
  return use(PointReportContext);
}
