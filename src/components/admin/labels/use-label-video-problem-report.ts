"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

import { mobileGateRoute, track } from "@/lib/analytics";

/** How long a source may take to reach `canplay` before it counts as stalled. */
export const LABEL_VIDEO_SLOW_MS = 15_000;

/**
 * `label_video_problem`: the labelling console's film never became playable
 * (`slow`) or the element raised a media error (`error`). Before it nothing
 * was captured: a labeller sat 21 minutes on a film stuck at 0:00 (job
 * e0297d46, 2026-12-25) and only a session replay showed it.
 *
 * At most one event per source per mount, re-armed when the URL changes.
 * `slow` fires once `LABEL_VIDEO_SLOW_MS` pass after the source is set with
 * the element still short of `canplay`; `hidden` marks a page in a background
 * tab, where Chrome defers loading media, so the report can set those aside.
 * Never the URL, its signature or an id: only the path with every id
 * collapsed (`mobileGateRoute`). Returns the reporter the element's
 * `onError` calls with its `MediaError.code`.
 */
export function useLabelVideoProblemReport(
  url: string | null,
  ready: boolean,
): (errorCode: number | null | undefined) => void {
  const pathname = usePathname() ?? "";
  const source = useRef<{
    url: string | null;
    since: number;
    ready: boolean;
    sent: boolean;
  }>({ url: null, since: 0, ready: false, sent: false });

  const report = useCallback(
    (reason: "error" | "slow", errorCode: number | null) => {
      const current = source.current;
      if (current.url === null || current.sent) return;
      current.sent = true;
      track("label_video_problem", {
        reason,
        error_code: errorCode,
        waited_ms: Math.max(0, Math.round(Date.now() - current.since)),
        ready: current.ready,
        hidden: document.visibilityState === "hidden",
        route: mobileGateRoute(pathname),
      });
    },
    [pathname],
  );

  // A new source starts its own clock and may report again.
  useEffect(() => {
    source.current = { url, since: Date.now(), ready: false, sent: false };
  }, [url]);

  useEffect(() => {
    if (!url) return;
    if (ready) {
      source.current.ready = true;
      return;
    }
    const timer = window.setTimeout(
      () => report("slow", null),
      LABEL_VIDEO_SLOW_MS,
    );
    return () => window.clearTimeout(timer);
  }, [url, ready, report]);

  return useCallback(
    (errorCode: number | null | undefined) =>
      report("error", errorCode ?? null),
    [report],
  );
}
