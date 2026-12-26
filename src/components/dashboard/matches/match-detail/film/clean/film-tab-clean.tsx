"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { sideNames } from "@/components/admin/labels/label-format";
import { useWorkBeat } from "@/components/admin/labels/use-work-beat";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";

import { FilmRoom, type FilmRoomProps } from "../film-tab";
import { checkWindow } from "./check-window";
import { CleanBar } from "./clean-bar";
import type { VendorBalls } from "./clean-checks";
import { CleanCourtOverlay } from "./clean-court-overlay";
import { cleanCallOf } from "./clean-edits";
import { cleanGuide, nextAfterCheck } from "./clean-flags";
import type { CleanKit, CleanUi } from "./clean-kit";
import { CleanPageBar } from "./clean-page-bar";
import { CLEAN_LIST_WIDTH } from "./clean-point-list";
import { CleanRail, cleanPermissions } from "./clean-rail";
import { useCleanRequest } from "./clean-request-context";
import { enteredMatchScore } from "../entered-score";
import { AfterLeftSave } from "./left-save";
import { useCleanAutosave } from "./use-clean-autosave";
import { useCleanSession } from "./use-clean-session";

/** The parts the room draws Check match with, handed down with the session. */
const CLEAN_UI: CleanUi = {
  Rail: CleanRail,
  Bar: CleanBar,
  PageBar: CleanPageBar,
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
 * the report around it never sees them until they are saved, which happens by
 * itself as the checking goes (`useCleanAutosave`).
 *
 * The session is a hook's, called here and passed DOWN, so the room reads
 * this render's rows: a session reported up from below would arrive a commit
 * late, and the room's own picks (the shot just added) would not find their
 * shot in it.
 */
function CheckedFilmRoom(props: FilmRoomProps) {
  const { match, points } = useMatchData();
  const { loadCalls, recordMinute, reportLeft, save } = useCleanRequest();
  const verified = Boolean(match.verification);
  // The vendor's own ball calls: cleaning's checks on how a point ended ask
  // for them. Read as the tab opens, since the page's bar says how much is
  // left and must say what the room will; on a verified match, which has no
  // bar, only once the room opens.
  const [roomIsOpen, setRoomIsOpen] = useState(false);
  const [vendorBalls, setVendorBalls] = useState<VendorBalls>();
  const [callsFailed, setCallsFailed] = useState(false);
  const wantsCalls = roomIsOpen || !verified;
  useEffect(() => {
    if (!wantsCalls || !loadCalls || vendorBalls) return;
    let gone = false;
    loadCalls(match.id).then(
      (balls) => {
        if (!gone) setVendorBalls(balls);
      },
      // Offline or refused: the other checks still run.
      () => {
        if (!gone) setCallsFailed(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [wantsCalls, loadCalls, vendorBalls, match.id]);
  const counted = !loadCalls || vendorBalls !== undefined || callsFailed;
  const matchScore = useMemo(
    () => enteredMatchScore(match.score.sets),
    [match.score.sets],
  );
  const session = useCleanSession(
    points,
    match.adScoring ?? null,
    match.id,
    vendorBalls?.calls,
    verified,
    matchScore,
    vendorBalls?.netHeights,
    useOptionalWorkspace()?.viewer.id,
  );
  const names = useMemo(
    () => sideNames(match.player1.name, match.player2.name),
    [match.player1.name, match.player2.name],
  );
  // The session is a new object each render; what is left is worked out from
  // its rows, scoring, start score and vendor calls alone.
  const counts = !verified || session.compare !== null;
  const guide = useMemo(
    () => (counts ? cleanGuide(session, matchScore, names, null) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      counts,
      session.rows,
      session.adScoring,
      session.startScore,
      session.calls,
      matchScore,
      names,
    ],
  );
  // The ⋯ menu and the first-check line say the number this tab counted. Left
  // with edits unsaved, which go with it, they go back to the last saved one.
  const left = counted && !verified ? (guide?.left ?? null) : null;
  const savedLeft = useRef<number | null>(null);
  useEffect(() => {
    if (left === null) return;
    if (!session.unsaved) savedLeft.current = left;
    reportLeft(left);
  }, [left, session.unsaved, reportLeft]);
  useEffect(() => () => reportLeft(savedLeft.current), [reportLeft]);
  // One beat a minute while someone is at it, as the labelling console counts
  // its own. Not in compare mode, which checks nothing.
  const [cleaning, setCleaning] = useState(false);
  useWorkBeat(
    match.id,
    cleaning && session.compare === null ? recordMinute : null,
  );
  // The report, the list and the next check read the saved points.
  const router = useRouter();
  const readAgain = useCallback(() => router.refresh(), [router]);
  const saving = useCleanAutosave({
    clean: session,
    matchId: match.id,
    save,
    cleaning,
    // Until the ball calls are in, nothing left may only be nothing found.
    left: counted ? (guide?.left ?? null) : null,
    onAway: readAgain,
  });
  const kit: CleanKit = {
    session,
    ui: CLEAN_UI,
    guide,
    counted,
    saving,
    onRoomOpen: setRoomIsOpen,
    onCleaning: setCleaning,
  };
  return <FilmRoom {...props} cleanKit={kit} />;
}

/** The room, once the last visit's save is in (`AfterLeftSave`). */
export function FilmRoomWithClean({ pending, ...props }: FilmRoomProps) {
  const { match } = useMatchData();
  return (
    <AfterLeftSave matchId={match.id} pending={pending}>
      <CheckedFilmRoom {...props} />
    </AfterLeftSave>
  );
}
