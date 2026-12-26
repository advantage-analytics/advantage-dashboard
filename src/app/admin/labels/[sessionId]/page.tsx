import { markTourDone } from "@/app/dashboard/onboarding-actions";
import { getLabelFirstRun } from "@/lib/data/label-first-run-server";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import {
  getLabelSession,
  readLabelSessionNames,
} from "@/lib/data/labels-server";
import { firstAmberStop } from "@/lib/services/labels/labeller-view";
import { readPracticeSourceId } from "@/lib/data/practice-server";
import {
  addLabelShotAction,
  combineLabelPointsAction,
  completeLabelSessionAction,
  submitLabelSessionAction,
  deleteLabelPointAction,
  deleteLabelShotAction,
  moveLabelPointAction,
  moveLabelPointsAction,
  pullLabelGamePointsAction,
  combineLabelGamesAction,
  cutLabelSetAction,
  foldLabelTiebreakAction,
  removeLabelShotsAfterAction,
  reopenLabelSessionAction,
  resetLabelPointAction,
  resetLabelShotAction,
  restoreLabelPointAction,
  restoreLabelShotAction,
  restoreLabelShotsAction,
  dismissLabelSuggestionAction,
  insertLabelPointAction,
  restoreLabelSiteRemovalAction,
  setLabelGameServerAction,
  setLabelGameServersAction,
  setLabelGameTypeAction,
  setLabelPointCheckedAction,
  shiftLabelGameOverflowAction,
  splitLabelGameAction,
  splitLabelPointAction,
  switchLabelPointPlayersAction,
  setLabelPointsUnseenAction,
  readLabelPlayersSwitchedAction,
  switchLabelPointsPlayersAction,
  redoLabelOpAction,
  undoLabelOpAction,
  addMissingShotsAction,
  recordLabelOpenCountsAction,
  recordLabelWorkBeatAction,
  saveLabelMatchFieldsAction,
  saveLabelUploadEditsAction,
  switchLabelSessionPlayersAction,
  updateLabelPoint,
  updateLabelSessionFieldsAction,
  updateLabelShot,
  updateLabelShots,
  saveHeldLabelWritesAction,
} from "../actions";

/**
 * Admin › Labels › one session — the hand-labelling console (board 08): the
 * header, the video, the court and the points rail, every label field
 * autosaving through `updateLabelShot` / `updateLabelPoint`, and the row
 * operations (delete and Undo, add a shot, move a point, mark it checked,
 * reset an edited row to its seed, set a game's server or type, put back a
 * stroke the site removed, dismiss a suggestion, add a suggested point, move
 * a game's leftover points into the next game, store the score the labeller
 * read or that the video ends early, mark the session complete or reopen it)
 * through the rest
 * of `../actions`. The console covers the window and carries its own way
 * back (`exit`); its points rail is the one thing that scrolls.
 *
 * `force-dynamic` for the same reason as `admin/labels/page.tsx`: every read
 * is service-role and per request, and the video URL is signed per render.
 * `getLabelSession` re-checks `requireAdmin` even though `admin/layout.tsx`
 * already gates the route.
 */
export const dynamic = "force-dynamic";

/**
 * The page's server actions run under this too. "Mark complete" publishes:
 * it rewrites a match's points and shots and recomputes its statistics, which
 * takes longer than an ordinary label write.
 */
export const maxDuration = 120;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const names = await readLabelSessionNames(sessionId).catch(() => null);
  if (!names) return { title: "Label match" };
  const { player1Name, player2Name } = names;
  return { title: `${player1Name} vs ${player2Name} · Labels` };
}

export default async function AdminLabelSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const [result, firstRun] = await Promise.all([
    getLabelSession(sessionId),
    getLabelFirstRun(),
  ]);

  if (!result.ok) {
    if (result.reason === "not-found") notFound();
    return (
      <AdminPage className="gap-4">
        <h1 className="text-display">Label match</h1>
        <p className="text-body-sm">{result.message}</p>
      </AdminPage>
    );
  }

  const { session, video, marks } = result;
  const startAt = firstAmberStop(session, marks);
  // A finished analyst session can be an answer key for practice copies; a
  // practice copy links back to its key's grades.
  const sourceId =
    session.kind === "practice" ? await readPracticeSourceId(session.id) : null;
  const practiceOf =
    session.kind !== "practice" && session.status === "complete"
      ? session.id
      : null;

  return (
    <LabelSessionConsole
      readPlayersSwitched={readLabelPlayersSwitchedAction}
      session={session}
      {...(startAt ? { initialExpandedPointId: startAt } : {})}
      firstRun={firstRun}
      onFirstRunSeen={markTourDone}
      video={video}
      marks={marks}
      onSaveShot={updateLabelShot}
      onSaveShots={updateLabelShots}
      onSavePoint={updateLabelPoint}
      saveHeld={saveHeldLabelWritesAction}
      operations={{
        deleteShot: deleteLabelShotAction,
        restoreShot: restoreLabelShotAction,
        removeShotsAfter: removeLabelShotsAfterAction,
        restoreShots: restoreLabelShotsAction,
        deletePoint: deleteLabelPointAction,
        restorePoint: restoreLabelPointAction,
        addShot: addLabelShotAction,
        movePoint: moveLabelPointAction,
        movePoints: moveLabelPointsAction,
        setChecked: setLabelPointCheckedAction,
        resetShot: resetLabelShotAction,
        resetPoint: resetLabelPointAction,
        setGameServer: setLabelGameServerAction,
        setGameServers: setLabelGameServersAction,
        setGameType: setLabelGameTypeAction,
        restoreSiteRemoval: restoreLabelSiteRemovalAction,
        dismissSuggestion: dismissLabelSuggestionAction,
        insertPoint: insertLabelPointAction,
        shiftGameOverflow: shiftLabelGameOverflowAction,
        splitGame: splitLabelGameAction,
        pullGamePoints: pullLabelGamePointsAction,
        combineGames: combineLabelGamesAction,
        foldTiebreak: foldLabelTiebreakAction,
        cutSet: cutLabelSetAction,
        splitPoint: splitLabelPointAction,
        combinePoints: combineLabelPointsAction,
        switchPlayers: switchLabelPointPlayersAction,
        setPointsUnseen: setLabelPointsUnseenAction,
        switchPlayersByEnd: switchLabelPointsPlayersAction,
        updateSessionFields: updateLabelSessionFieldsAction,
        completeSession: completeLabelSessionAction,
        // A practice copy's button: it is submitted, never published.
        submitSession: submitLabelSessionAction,
        reopenSession: reopenLabelSessionAction,
        undo: undoLabelOpAction,
        redo: redoLabelOpAction,
        addMissingShots: addMissingShotsAction,
        recordOpenCounts: recordLabelOpenCountsAction,
        recordWorkBeat: recordLabelWorkBeatAction,
      }}
      details={{
        saveFields: updateLabelSessionFieldsAction,
        saveEdits: saveLabelUploadEditsAction,
        saveMatch: saveLabelMatchFieldsAction,
        switchPlayers: switchLabelSessionPlayersAction,
      }}
      exit={{ href: "/admin/labels", label: "Back to Labels" }}
      links={[
        ...(practiceOf
          ? [
              {
                href: `/admin/labels/${practiceOf}/practice`,
                label: "Practice copies",
              },
            ]
          : []),
        ...(sourceId
          ? [
              {
                href: `/admin/labels/${sourceId}/practice`,
                label: "Practice grades",
              },
            ]
          : []),
        {
          href: `/admin/matches/${encodeURIComponent(session.matchId)}`,
          label: "Player report",
        },
      ]}
    />
  );
}
