import { markTourDone } from "@/app/dashboard/onboarding-actions";
import { getLabelFirstRun } from "@/lib/data/label-first-run-server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { IntentLink } from "@/components/dashboard/shared/intent-link";
import { AdminBackLink } from "@/components/admin/admin-back-link";
import { AdminPage } from "@/components/admin/admin-page";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import { LABEL_SESSION_PAGE } from "@/components/admin/labels/label-layout";
import { getLabelUploadInfo } from "@/lib/data/label-overview-server";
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
  saveLabelMatchFieldsAction,
  readLabelPlayersSwitchedAction,
  saveLabelUploadEditsAction,
  switchLabelPointsPlayersAction,
  switchLabelSessionPlayersAction,
  redoLabelOpAction,
  undoLabelOpAction,
  addMissingShotsAction,
  recordLabelOpenCountsAction,
  recordLabelWorkBeatAction,
  updateLabelPoint,
  updateLabelSessionFieldsAction,
  updateLabelShot,
  updateLabelShots,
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
 * of `../actions`. The header lives
 * in the console, beside the save line it owns; the page only supplies the
 * way back.
 *
 * THIS PAGE DOES NOT SCROLL: `main` is bounded to the viewport under the
 * admin header and clips, so the console's points rail is the one thing
 * that scrolls — like the Film tab's points list. The bound is on this page's
 * `AdminPage` only; every other admin page keeps the growing column and its
 * 72px foot, which here is 24px since nothing scrolls up to it.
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
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{
    point?: string | string[];
    view?: string | string[];
  }>;
}) {
  const [{ sessionId }, { point, view }] = await Promise.all([
    params,
    searchParams,
  ]);
  const [result, upload, firstRun] = await Promise.all([
    getLabelSession(sessionId),
    // Allowed to fail: the overview says the inputs could not be read.
    getLabelUploadInfo(sessionId).catch(() => null),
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
  // From the board's dialog, which has already shown what the overview says:
  // open on the points, at the one that was pressed or the first to fix.
  const asked = session.points.find((row) => row.id === point)?.id;
  const toPoints = asked !== undefined || view === "label";
  const startAt = asked ?? (toPoints ? firstAmberStop(session, marks) : null);

  return (
    <AdminPage className={LABEL_SESSION_PAGE}>
      {/* The way back sits where every admin detail page keeps it (the team
          and conference pages), above the header, not among its actions. */}
      <AdminBackLink href="/admin/labels" className="shrink-0 self-start">
        Labels
      </AdminBackLink>
      <LabelSessionConsole
        readPlayersSwitched={readLabelPlayersSwitchedAction}
        session={session}
        initialLayoutMode={toPoints ? "black" : "overview"}
        {...(startAt ? { initialExpandedPointId: startAt } : {})}
        firstRun={firstRun}
        onFirstRunSeen={markTourDone}
        upload={upload}
        video={video}
        marks={marks}
        onSaveShot={updateLabelShot}
        onSaveShots={updateLabelShots}
        onSavePoint={updateLabelPoint}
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
          switchSessionPlayers: switchLabelSessionPlayersAction,
          saveUploadEdits: saveLabelUploadEditsAction,
          saveMatchFields: saveLabelMatchFieldsAction,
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
        headerAction={
          <span className="flex shrink-0 items-center gap-4">
            {/* A finished analyst session can be an answer key for practice
                copies; a practice copy links back to its key's grades. */}
            {session.kind === "practice" ? (
              <PracticeKeyLink sessionId={session.id} />
            ) : session.status === "complete" ? (
              <IntentLink
                href={`/admin/labels/${session.id}/practice`}
                className={HEADER_LINK}
              >
                Practice copies
              </IntentLink>
            ) : null}
            {/* The player's report, read-only in the admin chrome: what the
                labels published, or what the analysis shows until they do. */}
            <Link
              key="match-report"
              href={`/admin/matches/${encodeURIComponent(session.matchId)}`}
              className={HEADER_LINK}
            >
              Match report
            </Link>
          </span>
        }
      />
    </AdminPage>
  );
}

const HEADER_LINK =
  "text-[13px] font-medium text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)]";

/** "Practice grades": a practice copy's way to its key's practice page. */
async function PracticeKeyLink({ sessionId }: { sessionId: string }) {
  const sourceId = await readPracticeSourceId(sessionId);
  if (!sourceId) return null;
  return (
    <IntentLink
      href={`/admin/labels/${sourceId}/practice`}
      className={HEADER_LINK}
    >
      Practice grades
    </IntentLink>
  );
}
