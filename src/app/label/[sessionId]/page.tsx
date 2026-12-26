import { markTourDone } from "@/app/dashboard/onboarding-actions";
import { getLabelFirstRun } from "@/lib/data/label-first-run-server";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import { getLabelSession, sessionDefaults } from "@/lib/data/labels-server";
import {
  firstAmberStop,
  labellerSession,
} from "@/lib/services/labels/labeller-view";
import { requireLabelReader } from "@/lib/services/programs/admin-guard";
import {
  addLabelShotAction,
  addMissingShotsAction,
  combineLabelPointsAction,
  deleteLabelPointAction,
  deleteLabelShotAction,
  dismissLabelSuggestionAction,
  combineLabelGamesAction,
  cutLabelSetAction,
  foldLabelTiebreakAction,
  insertLabelPointAction,
  moveLabelPointAction,
  moveLabelPointsAction,
  pullLabelGamePointsAction,
  recordLabelOpenCountsAction,
  recordLabelWorkBeatAction,
  redoLabelOpAction,
  removeLabelShotsAfterAction,
  resetLabelPointAction,
  resetLabelShotAction,
  restoreLabelPointAction,
  restoreLabelShotAction,
  restoreLabelShotsAction,
  restoreLabelSiteRemovalAction,
  setLabelGameServerAction,
  setLabelGameServersAction,
  setLabelGameTypeAction,
  setLabelPointCheckedAction,
  shiftLabelGameOverflowAction,
  splitLabelGameAction,
  splitLabelPointAction,
  submitLabelSessionAction,
  switchLabelPointPlayersAction,
  setLabelPointsUnseenAction,
  readLabelPlayersSwitchedAction,
  switchLabelPointsPlayersAction,
  undoLabelOpAction,
  updateLabelPoint,
  updateLabelSessionFieldsAction,
  updateLabelShot,
  updateLabelShots,
  saveHeldLabelWritesAction,
} from "../actions";

/**
 * `/label/[sessionId]` — the labeller's console: the admin console
 * (`admin/labels/[sessionId]/page.tsx`) with `viewerKind="labeller"`, wired to
 * `../actions` and never to anything under `src/app/admin/`.
 *
 * READ gate: `requireLabelReader`, not `requireLabelActor`. The actor gate
 * refuses a submitted session — right for writes — but a labeller must still
 * be able to open their own submitted session read-only. So this admits an
 * admin, or the assigned labeller while the session is `labelling` or
 * `submitted`; anyone else gets `notFound()`, never a 403. Every write the
 * console makes still goes through the T3-gated services, which take none
 * from a labeller on a submitted session.
 *
 * The loader runs with `requireAdmin` answered by that reader's actor, and
 * what reaches the client is `labellerSession(...)`: no player names, match
 * id, job id or derivation version in the RSC payload — hiding them in the
 * markup alone would still ship them. The signed video URL is expected.
 *
 * Opens at the first amber stop (`firstAmberStop`), else the console's own
 * default. The console covers the window; its rail is what scrolls.
 */
export const dynamic = "force-dynamic";

/**
 * A labeller's submit publishes the session from this route
 * (submit-session.ts), so it takes the budget the admin page gives Mark
 * complete. Still inside the publish lease (`PUBLISH_LEASE_MS`).
 */
export const maxDuration = 120;

export const metadata = { title: "Label match" };

export default async function LabelSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const actor = await requireLabelReader(sessionId);
  if (!actor) notFound();

  const [result, firstRun] = await Promise.all([
    getLabelSession(sessionId, {
      ...sessionDefaults,
      requireAdmin: async () => actor,
    }),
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

  const { video, marks } = result;
  const session = labellerSession(result.session);
  const firstStop = firstAmberStop(session, marks);

  return (
    <LabelSessionConsole
      readPlayersSwitched={readLabelPlayersSwitchedAction}
      session={session}
      viewerKind="labeller"
      firstRun={firstRun}
      onFirstRunSeen={markTourDone}
      video={video}
      marks={marks}
      {...(firstStop ? { initialExpandedPointId: firstStop } : {})}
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
        submitSession: submitLabelSessionAction,
        undo: undoLabelOpAction,
        redo: redoLabelOpAction,
        addMissingShots: addMissingShotsAction,
        recordOpenCounts: recordLabelOpenCountsAction,
        recordWorkBeat: recordLabelWorkBeatAction,
      }}
      exit={{ href: "/label", label: "Back to my matches" }}
    />
  );
}
