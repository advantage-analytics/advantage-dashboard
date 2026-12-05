"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import { usePathname } from "next/navigation";

import {
  mobileGateRoute,
  mobileGateSurface,
  track,
  type FilmPlaybackFailure,
} from "@/lib/analytics";

import { useFilmReadOnly } from "./film-read-only";

/**
 * `film_playback_failed`, once per panel drawn in place of the film, from the
 * report player and from the fullscreen room (each owns its own `<video>`).
 * Re-armed when the panel goes (a retry that recovered), so the next failure
 * is counted too. Returns the ref the element's `onError` writes its
 * `MediaError.code` to: the only reading the event carries from the element,
 * never the URL. An admin's view of a match sends nothing: that page is a
 * page view to PostHog and no more (`admin/matches/[matchId]/page.tsx`).
 */
export function usePlaybackFailedReport(
  shownFailure: FilmPlaybackFailure | null,
  renewable: boolean,
  fullscreen: boolean,
): MutableRefObject<number | null> {
  const readOnly = useFilmReadOnly();
  const pathname = usePathname() ?? "";
  const errorCodeRef = useRef<number | null>(null);
  const reportedRef = useRef<FilmPlaybackFailure | null>(null);
  useEffect(() => {
    if (!shownFailure) {
      // The panel went: an error the element raised before is not the
      // reason for whatever fails next.
      reportedRef.current = null;
      errorCodeRef.current = null;
      return;
    }
    if (reportedRef.current === shownFailure) return;
    reportedRef.current = shownFailure;
    const surface = mobileGateSurface(pathname);
    if (surface === "admin") return;
    track("film_playback_failed", {
      failure: shownFailure,
      error_code: errorCodeRef.current,
      renewable,
      read_only: readOnly,
      fullscreen,
      surface,
      route: mobileGateRoute(pathname),
    });
  }, [shownFailure, renewable, fullscreen, readOnly, pathname]);
  return errorCodeRef;
}
