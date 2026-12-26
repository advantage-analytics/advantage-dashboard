"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { markTourDone } from "@/app/dashboard/onboarding-actions";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { TourPopover } from "@/components/ui/tour";
import {
  ADD_CUT_TARGET,
  CHECKING_TARGET,
  FEATURE_TOURS,
  isFeature,
  playlistHintCopy,
  SHOW_PARAM,
  type Feature,
} from "@/lib/onboarding/whats-new";
import type { FeatureSeenId } from "@/lib/onboarding/tours";

import { FeatureSteps } from "./feature-steps";
import {
  rememberSeen,
  seenThisSession,
  watchDocument,
} from "./seen-this-session";

/**
 * The match page's three short tours and one hint, beside the report.
 *
 * - `?show=<feature>` (What's new, "Show me") opens that feature's tour, then
 *   leaves the address, so a reload does not open it again.
 * - Check match's tour opens by itself the first time the player who filed a
 *   match checks it.
 * - The playlist hint opens once, the first time a filter is on and the video
 *   is paused.
 *
 * The two that open by themselves share one slot per visit, and wait for a
 * quiet moment: no dialog or menu open, no upload running, nothing playing.
 */

/** A beat with nothing else going on before a card opens by itself. */
const SETTLE_MS = 1000;
const VISIT_KEY = "feature-tip-shown";

function shownThisVisit(): boolean {
  try {
    return sessionStorage.getItem(VISIT_KEY) !== null;
  } catch {
    return false;
  }
}

function rememberVisit() {
  try {
    sessionStorage.setItem(VISIT_KEY, "1");
  } catch {
    // Blocked storage: the server's stamp still lands.
  }
}

/** Something is open over the page, or running: not the moment for a card. */
function busy(allowed: string | null): boolean {
  if (document.querySelector("[data-uploading]")) return true;
  for (const video of document.querySelectorAll("video")) {
    if (!video.paused) return true;
  }
  for (const dialog of document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], [role="menu"]',
  )) {
    if (allowed === null || !dialog.querySelector(allowed)) return true;
  }
  return false;
}

/**
 * The first element matching `target` once it has been there, with nothing
 * else going on, for `SETTLE_MS`. `inside` is a dialog it may be in.
 */
function useQuietMoment(
  when: boolean,
  target: string,
  inside: string | null,
): HTMLElement | null {
  const [found, setFound] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!when) return;
    let timer = 0;
    const ready = () => {
      const element = document.querySelector<HTMLElement>(target);
      return element && !busy(inside) ? element : null;
    };
    const check = () => {
      if (!ready()) {
        window.clearTimeout(timer);
        timer = 0;
      } else if (timer === 0) {
        timer = window.setTimeout(() => {
          timer = 0;
          const element = ready();
          if (element) setFound(element);
        }, SETTLE_MS);
      }
      return false;
    };
    const stop = watchDocument(check);
    // Play and pause change no element, and media events do not bubble.
    document.addEventListener("pause", check, true);
    document.addEventListener("play", check, true);
    return () => {
      stop();
      window.clearTimeout(timer);
      document.removeEventListener("pause", check, true);
      document.removeEventListener("play", check, true);
      setFound(null);
    };
  }, [when, target, inside]);
  return found;
}

export function FeatureTours({
  viewerId,
  team,
  hintDue,
  checkDue,
}: {
  viewerId: string;
  /** A team's match, whose players see a playlist only once it is on. */
  team: boolean;
  /** May write playlists here, and has not closed the hint. */
  hintDue: boolean;
  /** Checking their own match, and has not closed its tour. */
  checkDue: boolean;
}) {
  const { actions } = useMatchReport();
  const asked = useSearchParams().get(SHOW_PARAM);
  const [running, setRunning] = useState<Feature | null>(null);

  // Taken once per ask: the param goes as the tour begins.
  const openCleaningRef = useRef(actions.openCleaning);
  useEffect(() => {
    openCleaningRef.current = actions.openCleaning;
  }, [actions]);
  useEffect(() => {
    if (asked === null) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(SHOW_PARAM);
    window.history.replaceState(null, "", url);
    if (!isFeature(asked)) return;
    rememberVisit();
    // The address is the external event, answered once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRunning(asked);
    if (asked === "check-match") openCleaningRef.current();
  }, [asked]);

  const stamp = useCallback(
    (id: FeatureSeenId) => {
      rememberSeen(id, viewerId);
      // Never throws by contract; a failed write only offers it once more.
      void markTourDone(id).catch(() => undefined);
    },
    [viewerId],
  );

  const end = useCallback(() => {
    if (running === "check-match") stamp("check-match-tour");
    // Someone shown the whole feature needs no hint about it.
    if (running === "playlists") stamp("playlist-hint");
    setRunning(null);
  }, [running, stamp]);

  // Answering a question is what the Check match tour is for.
  useEffect(() => {
    if (running !== "check-match") return;
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element).closest?.("[data-question-answer]")) end();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [running, end]);

  const [quiet, setQuiet] = useState(false);
  const checking = useQuietMoment(
    checkDue && running === null && !quiet,
    CHECKING_TARGET,
    CHECKING_TARGET,
  );
  useEffect(() => {
    if (!checking) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuiet(true);
    if (seenThisSession("check-match-tour", viewerId) || shownThisVisit()) {
      return;
    }
    rememberVisit();
    setRunning("check-match");
  }, [checking, viewerId]);

  return (
    <>
      {running && (
        <FeatureSteps
          key={running}
          steps={FEATURE_TOURS[running]}
          dark={running === "check-match"}
          onEnd={end}
        />
      )}
      {hintDue && running === null && (
        <PlaylistHint
          viewerId={viewerId}
          team={team}
          onDone={() => stamp("playlist-hint")}
        />
      )}
    </>
  );
}

/** The one card on "Add to playlist", under the filter strip. */
function PlaylistHint({
  viewerId,
  team,
  onDone,
}: {
  viewerId: string;
  team: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const anchor = useQuietMoment(!open && !closed, ADD_CUT_TARGET, null);
  const [shown, setShown] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!anchor) return;
    if (seenThisSession("playlist-hint", viewerId) || shownThisVisit()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setClosed(true);
      return;
    }
    rememberVisit();
    setShown(anchor);
    setOpen(true);
  }, [anchor, viewerId]);

  // The filter was cleared, or the view left: the card goes with it, and is
  // not counted as read.
  useEffect(() => {
    if (!shown) return;
    return watchDocument(() => {
      if (shown.isConnected) return false;
      setShown(null);
      setClosed(true);
      return true;
    });
  }, [shown]);

  const finish = useCallback(() => {
    setShown(null);
    setClosed(true);
    onDone();
  }, [onDone]);

  // Using the button answers the card, whether it is showing or not yet.
  useEffect(() => {
    if (closed) return;
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element).closest?.(ADD_CUT_TARGET)) finish();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [closed, finish]);

  if (!shown) return null;
  return (
    <TourPopover
      open
      anchor={shown}
      index={0}
      total={1}
      {...playlistHintCopy(team)}
      onNext={finish}
      onSkip={finish}
      side="bottom"
      align="end"
      dim={false}
    />
  );
}
