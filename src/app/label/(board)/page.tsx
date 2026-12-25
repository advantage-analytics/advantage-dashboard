import { AdminPage } from "@/components/admin/admin-page";
import { AssignedSessionsList } from "@/components/label/assigned-sessions-list";
import { LabelBoard } from "@/components/label/label-board";
import { LabelBoardViewed } from "@/components/label/label-board-viewed";
import { listAssignedLabelSessions } from "@/lib/data/label-assignments-server";
import { loadLabellerBoard } from "@/lib/data/label-queue-server";
import { labelBoardViewedProperties } from "@/lib/services/labels/board-viewed";
import { requireLabeller } from "@/lib/services/labels/claim-session";
import { prepareTranscriptsAfterResponse } from "@/lib/services/labels/transcript-cache";
import { requireLabelViewerOrNotFound } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * `/label` — the labeller's board (`loadLabellerBoard`): To do, In progress,
 * Published (and Submitted while old hand-ins remain), with no player,
 * program, owner or match id anywhere on it.
 * Practice sets are not on the queue, so they still list below through
 * `AssignedSessionsList`, filtered to practice copies; so does any assigned
 * analyst session the queue does not carry ("Assigned to you").
 *
 * `force-dynamic`: every read is service-role and per-viewer.
 */
export const dynamic = "force-dynamic";

/** The board's own actions run under this: its dialog publishes a match. */
export const maxDuration = 120;

export const metadata = { title: "Labels" };

export default async function LabelHomePage() {
  const viewer = await requireLabelViewerOrNotFound();
  const [board, sessions, canClaim] = await Promise.all([
    loadLabellerBoard(),
    listAssignedLabelSessions(),
    // The gate answers "admin" before it looks at `is_labeller`; the claim
    // asks only whether the caller is a labeller, so ask the same here.
    viewer.kind === "labeller"
      ? Promise.resolve(true)
      : requireLabeller().then((labeller) => labeller !== null),
  ]);
  // The matches this viewer may claim next, built once the page is out, so
  // the claim is quick. Usually ready since the match was added to To do;
  // this catches one that was not, or whose score or derivation changed since.
  if (canClaim) {
    prepareTranscriptsAfterResponse(
      createAdminClient(),
      board.todo.filter((row) => row.claimable).map((row) => row.jobId),
    );
  }
  const practice = sessions.filter((session) => session.practice);
  // A non-practice session the board does not show: one assigned before the
  // queue, or on a match outside it (no job, or an admin never added it to
  // To do). It still counts as the one the viewer holds, so it
  // must stay reachable here or the board would refuse every claim with
  // nothing to finish.
  const onBoard = new Set(
    [...board.inProgress, ...board.published, ...board.submitted].flatMap(
      (row) => (row.sessionId ? [row.sessionId] : []),
    ),
  );
  const offBoard = sessions.filter(
    (session) => !session.practice && !onBoard.has(session.id),
  );
  // Read once, here, so every due text on the server's HTML and the browser's
  // first render is the same string.
  // eslint-disable-next-line react-hooks/purity -- a request-time clock, not a render-time one
  const now = Date.now();

  return (
    // `AdminPage` is only the shared page column (28 / 56 / 72px) — no admin
    // chrome comes with it.
    <AdminPage className="gap-10">
      <LabelBoard board={board} now={now} canClaim={canClaim} />
      {/* Renders nothing: one analytics event with the board's counts. */}
      <LabelBoardViewed
        properties={labelBoardViewedProperties(board, canClaim, now)}
      />
      {offBoard.length > 0 ? (
        <section
          aria-labelledby="label-assigned"
          className="flex flex-col gap-3"
        >
          <h2
            id="label-assigned"
            className="text-[13px] font-semibold text-[var(--ink-900)]"
          >
            Assigned to you
          </h2>
          <AssignedSessionsList sessions={offBoard} />
        </section>
      ) : null}
      {practice.length > 0 ? (
        <section
          aria-labelledby="label-practice"
          className="flex flex-col gap-3"
        >
          <div className="flex items-baseline gap-2.5">
            <h2
              id="label-practice"
              className="text-[13px] font-semibold text-[var(--ink-900)]"
            >
              Practice sets
            </h2>
            <span className="text-[12px] text-[var(--ink-600)]">
              Graded, never published.
            </span>
          </div>
          <AssignedSessionsList sessions={practice} />
        </section>
      ) : null}
    </AdminPage>
  );
}
