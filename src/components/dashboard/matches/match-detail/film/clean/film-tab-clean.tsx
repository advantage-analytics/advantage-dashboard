"use client";

import { useEffect, useMemo, useState } from "react";

import { useWorkBeat } from "@/components/admin/labels/use-work-beat";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";

import { FilmRoom, type FilmRoomProps } from "../film-tab";
import { checkWindow } from "./check-window";
import { CleanBar } from "./clean-bar";
import type { VendorBalls } from "./clean-checks";
import { CleanCourtOverlay } from "./clean-court-overlay";
import { cleanCallOf } from "./clean-edits";
import { cleanGuide, nextAfterCheck } from "./clean-flags";
import type { CleanKit, CleanUi } from "./clean-kit";
import { CLEAN_LIST_WIDTH } from "./clean-point-list";
import { CleanRail, cleanPermissions } from "./clean-rail";
import { useCleanRequest } from "./clean-request-context";
import { enteredMatchScore } from "../entered-score";
import { useCleanSession } from "./use-clean-session";

/** The parts the room draws Check match with, handed down with the session. */
const CLEAN_UI: CleanUi = {
  Rail: CleanRail,
  Bar: CleanBar,
  CourtOverlay: CleanCourtOverlay,
  permissions: cleanPermissions,
  guide: cleanGuide,
  nextAfterCheck,
  checkWindow,
  callOf: cleanCallOf,
  listWidth: CLEAN_LIST_WIDTH,
};

/**
 * The film room for a viewer who may check the match (`clean-kit.ts`).
 *
 * Clean match (prototype): the cleaner's edits are held here, above the
 * room, so they outlive it for this visit, and applied only while the room
 * is cleaning, so the stops, the board and the court follow them there and
 * the report around it never sees them. Nothing is saved until Done.
 *
 * The session is a hook's, called here and passed DOWN, so the room reads
 * this render's rows: a session reported up from below would arrive a commit
 * late, and the room's own picks (the shot just added) would not find their
 * shot in it.
 */
export function FilmRoomWithClean(props: FilmRoomProps) {
  const { match, points } = useMatchData();
  const { loadCalls, recordMinute } = useCleanRequest();
  // The vendor's own ball calls, read once the room opens: cleaning's checks
  // on how a point ended ask for them.
  const [roomIsOpen, setRoomIsOpen] = useState(false);
  const [vendorBalls, setVendorBalls] = useState<VendorBalls>();
  useEffect(() => {
    if (!roomIsOpen || !loadCalls || vendorBalls) return;
    let gone = false;
    loadCalls(match.id).then(
      (balls) => {
        if (!gone) setVendorBalls(balls);
      },
      // Offline or refused: the other checks still run.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [roomIsOpen, loadCalls, vendorBalls, match.id]);
  const matchScore = useMemo(
    () => enteredMatchScore(match.score.sets),
    [match.score.sets],
  );
  const session = useCleanSession(
    points,
    match.adScoring ?? null,
    match.id,
    vendorBalls?.calls,
    Boolean(match.verification),
    matchScore,
    vendorBalls?.netHeights,
  );
  // One beat a minute while someone is at it, as the labelling console counts
  // its own. Not in compare mode, which checks nothing.
  const [cleaning, setCleaning] = useState(false);
  useWorkBeat(
    match.id,
    cleaning && session.compare === null ? recordMinute : null,
  );
  const kit: CleanKit = {
    session,
    ui: CLEAN_UI,
    onRoomOpen: setRoomIsOpen,
    onCleaning: setCleaning,
  };
  return <FilmRoom {...props} cleanKit={kit} />;
}
