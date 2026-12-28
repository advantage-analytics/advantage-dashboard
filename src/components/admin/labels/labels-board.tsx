"use client";

import {
  useRecalledAdminTable,
  useRememberAdminTable,
} from "@/components/admin/admin-table-shape";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  completeLabelSessionAction,
  saveLabelMatchFieldsAction,
  saveLabelUploadEditsAction,
  switchLabelSessionPlayersAction,
  updateLabelSessionFieldsAction,
} from "@/app/admin/labels/actions";
import {
  AdminLaneRow,
  CheckActions,
  FlagLegend,
  JustChecked,
  LABEL_COLUMNS,
  LABEL_GRID,
  LabelJobListRow,
  type AdminLane,
} from "@/components/admin/labels-board/label-job-row";
import { labelJobSeenKey } from "@/components/admin/labels-board/seen-key";
import { AdminPage } from "@/components/admin/admin-page";
import { useStartLabelling } from "@/components/admin/labels/start-labelling-button";
import {
  Lane,
  LaneEmpty,
  ROW_GRID,
  ShowMore,
  TODO_VISIBLE,
  laneCount,
} from "@/components/label/board-parts";
import {
  MatchDialog,
  type MatchDialogOperations,
} from "@/components/label/match-dialog";
import {
  fetchLabelMatch,
  matchKey,
  useMatchReads,
  type MatchReads,
} from "@/components/label/match-reads";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { markAdminRowSeen } from "@/app/admin/seen-actions";
import type { LabelJobOwner } from "@/lib/data/label-overview-server";
import type {
  AdminLabelBoard,
  AdminLabelBoardRow,
} from "@/lib/data/label-queue-server";
import type { LabelJobRow } from "@/lib/data/labels-server";
import type { Labeller } from "@/lib/services/labels/assign-session";
import {
  hours,
  labellerLoads,
  noWorkText,
  type LabellerLoad,
} from "@/lib/services/labels/board-words";
import { jobState, type FlagCounts } from "@/lib/services/labels/job-groups";
import {
  agoText,
  labelDueText,
  labelPublishedText,
} from "@/lib/services/labels/queue";
import { cn } from "@/lib/utils";

/**
 * Admin › Labels (AdminAudit artboard): the labeller queue in lanes — To do,
 * In progress, Published, to check, and Submitted only while it has rows (the
 * sessions handed in before submit published) — each a quiet well of white
 * rows with its "N matches · H.HH h" count. The lanes
 * are `loadAdminLabelBoard()`'s, so they hold only the queue: what an admin
 * added to To do (`label_todo`) and work already past it. Everything else
 * waits in Not in To do under the lanes (`not-in-todo.tsx`).
 *
 * Every card opens its match in a dialog (`MatchDialog`): what is left on it,
 * its details, and the way into the console. The board holds which one is open
 * by its job, so a card that changes lanes under it stays the same match.
 * `RequestedReviews`, above the lanes on the page, is the list of matches a player has reported, which are usually
 * published and so off the queue.
 *
 * The page owns the heading, the lede and the Pay report link
 * (`app/admin/labels/page.tsx`).
 */

const LANES: readonly {
  lane: AdminLane;
  id: string;
  title: string;
  empty: string;
  /** A line under the lane's rows. */
  foot?: string;
  /** Drawn only while it has rows. */
  onlyWithRows?: boolean;
}[] = [
  {
    lane: "todo",
    id: "admin-labels-todo",
    title: "To do",
    empty: "Empty. Add a match from Not in To do below.",
  },
  {
    lane: "inProgress",
    id: "admin-labels-in-progress",
    title: "In progress",
    empty: "Nobody is labelling a match.",
  },
  {
    lane: "toCheck",
    id: "admin-labels-to-check",
    title: "Published, to check",
    empty: "Everything published is checked.",
    foot: "Already live for the player. Yours skip this list.",
  },
  {
    // Sessions handed in before submit published; it empties out.
    lane: "submitted",
    id: "admin-labels-submitted",
    title: "Submitted",
    empty: "Nothing has been submitted.",
    onlyWithRows: true,
  },
];

/** Clears the job's New mark for this admin; never blocks the open. */
function markOpened(jobId: string) {
  void markAdminRowSeen("labels", labelJobSeenKey(jobId)).catch(() => {});
}

function LaneRows({
  lane,
  rows,
  now,
  labellers,
  loads,
  onOpen,
  onNear,
  onChecked,
}: {
  lane: AdminLane;
  rows: readonly AdminLabelBoardRow[];
  now: number;
  labellers: readonly Labeller[];
  loads: ReadonlyMap<string, LabellerLoad>;
  onOpen: (row: AdminLabelBoardRow) => void;
  onNear: (row: AdminLabelBoardRow) => void;
  onChecked: (row: AdminLabelBoardRow) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  // Only To do runs long; the other lanes are as long as the team.
  const visible =
    lane === "todo" && !expanded ? rows.slice(0, TODO_VISIBLE) : rows;
  const hidden = rows.length - visible.length;
  return (
    <>
      <div className="flex flex-col gap-1">
        {visible.map((row) => (
          <AdminLaneRow
            key={row.jobId}
            row={row}
            lane={lane}
            now={now}
            labellers={labellers}
            loads={loads}
            onOpen={() => onOpen(row)}
            onNear={() => onNear(row)}
            onChecked={() => onChecked(row)}
          />
        ))}
      </div>
      <ShowMore hidden={hidden} onClick={() => setExpanded(true)} />
    </>
  );
}

/**
 * The page's heading: the title, the Pay report link and the lede under them.
 * The page and its skeleton both draw it, so the two cannot drift.
 */
export function LabelsHeading({ lede }: { lede: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-display">Labels</h1>
        <Link
          href="/admin/labels/pay"
          className="text-[13px] font-medium text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)]"
        >
          Pay report
        </Link>
      </div>
      {lede}
    </div>
  );
}

/** What the dialog calls, each the console page's own action. */
const OPERATIONS: MatchDialogOperations = {
  read: fetchLabelMatch("admin"),
  publish: completeLabelSessionAction,
  saveFields: updateLabelSessionFieldsAction,
  saveEdits: saveLabelUploadEditsAction,
  saveMatch: saveLabelMatchFieldsAction,
  switchPlayers: switchLabelSessionPlayersAction,
};

/** "Lena Kovac, no work in 3 days.", or "Lena Kovac has it." */
function whoText(row: AdminLabelBoardRow, now: number): string {
  if (!row.labellerName) return "Nobody is on it.";
  const quiet = noWorkText(row.lastBeatAt, now);
  return quiet
    ? `${row.labellerName}, ${quiet}.`
    : `${row.labellerName} has it.`;
}

/** The open card's match. */
function AdminMatchDialog({
  row,
  now,
  reads,
  operations,
  onClose,
  onChecked,
}: {
  row: AdminLabelBoardRow;
  now: number;
  reads: MatchReads;
  operations: MatchDialogOperations;
  onClose: () => void;
  onChecked: () => void;
}) {
  const router = useRouter();
  const { start, isPending, error } = useStartLabelling(row.jobId);
  const { sessionId, publishedAt } = row;
  const players = `${row.player1Name} vs ${row.player2Name}`;
  const timeliness = publishedAt
    ? labelPublishedText(publishedAt, row.dueAt).toLowerCase()
    : null;
  return (
    <MatchDialog
      audience="admin"
      opened={matchKey(row)}
      reads={reads}
      name={players}
      about={[
        row.programName,
        `${hours(row.videoSeconds)} h`,
        publishedAt
          ? row.urgency === "express"
            ? "Express"
            : null
          : labelDueText(row.dueAt, now),
      ]
        .filter(Boolean)
        .join(" · ")}
      who={whoText(row, now)}
      published={
        publishedAt
          ? {
              by: row.labellerName ?? "an admin",
              photoUrl: row.labellerPhotoUrl,
              when: `${agoText(publishedAt, now)}, ${timeliness}`,
            }
          : null
      }
      sentBack={
        row.sentBack
          ? { ago: agoText(row.sentBack.at, now), note: row.sentBack.note }
          : null
      }
      href={`/admin/labels/${sessionId}`}
      reportHref={`/admin/matches/${encodeURIComponent(row.matchId)}`}
      operations={operations}
      start={sessionId ? undefined : { run: start, pending: isPending, error }}
      publishedActions={
        publishedAt && sessionId ? (
          <CheckActions
            look="dialog"
            sessionId={sessionId}
            players={players}
            labellerName={row.labellerName}
            onChecked={onChecked}
            onSentBack={onClose}
          />
        ) : null
      }
      onPublished={() => {
        onClose();
        router.refresh();
      }}
      onClose={onClose}
    />
  );
}

export function LabelsBoard({
  board,
  now,
  labellers = [],
  operations = OPERATIONS,
}: {
  board: AdminLabelBoard;
  /** Epoch ms, read once on the server, for every due text. */
  now: number;
  /** Who the Assign menu offers (`listLabellers`). */
  labellers?: readonly Labeller[];
  /** The dialog's reads and writes; `/design/labels` passes made-up ones. */
  operations?: MatchDialogOperations;
}) {
  const [openJobId, setOpenJobId] = useState<string | null>(null);
  const [checked, setChecked] = useState<{
    sessionId: string;
    players: string;
  } | null>(null);
  useRememberAdminTable(
    "labels",
    board.toCheck.length,
    LANES.map(({ lane }) => ({ value: lane, count: board[lane].length })),
  );
  const loads = labellerLoads(board, now);
  // Read once the pointer rests on a card, not all on arrival: one match is
  // about twenty database requests.
  const reads = useMatchReads(operations.read);
  const near = (row: AdminLabelBoardRow) => {
    const key = matchKey(row);
    if (key && !reads.fresh(key)) void reads.read(key);
  };
  // Read off the board each time: a match that left it closes its dialog.
  const openRow = openJobId
    ? Object.values(board)
        .flat()
        .find((row: AdminLabelBoardRow) => row.jobId === openJobId)
    : undefined;
  const open = (row: AdminLabelBoardRow) => {
    setOpenJobId(row.jobId);
    markOpened(row.jobId);
  };
  const markChecked = (row: AdminLabelBoardRow) => {
    setOpenJobId(null);
    if (!row.sessionId) return;
    setChecked({
      sessionId: row.sessionId,
      players: `${row.player1Name} vs ${row.player2Name}`,
    });
  };
  // A match sent back or published again since is not "just checked".
  const undoable =
    checked && !board.toCheck.some((r) => r.sessionId === checked.sessionId)
      ? checked
      : null;
  return (
    <div data-labels-board="" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-4">
        {LANES.map(({ lane, id, title, empty, foot, onlyWithRows }) => {
          const rows = board[lane];
          if (onlyWithRows && rows.length === 0) return null;
          return (
            <Lane key={id} id={id} title={title} count={laneCount(rows)}>
              {lane === "toCheck" && undoable ? (
                <JustChecked
                  key={undoable.sessionId}
                  {...undoable}
                  onUndone={() => setChecked(null)}
                />
              ) : null}
              {rows.length === 0 ? (
                <LaneEmpty>{empty}</LaneEmpty>
              ) : (
                <LaneRows
                  lane={lane}
                  rows={rows}
                  now={now}
                  labellers={labellers}
                  loads={loads}
                  onOpen={open}
                  onNear={near}
                  onChecked={markChecked}
                />
              )}
              {foot ? (
                <p className="px-3 pb-2 text-[12px] leading-[1.5] text-[var(--ink-600)]">
                  {foot}
                </p>
              ) : null}
            </Lane>
          );
        })}
      </div>
      {openRow ? (
        <AdminMatchDialog
          key={openRow.jobId}
          row={openRow}
          now={now}
          reads={reads}
          operations={operations}
          onClose={() => setOpenJobId(null)}
          onChecked={() => markChecked(openRow)}
        />
      ) : null}
    </div>
  );
}

/** Rows each lane's skeleton draws: To do runs longest. */
const PENDING_LANE_ROWS: Readonly<Record<AdminLane, number>> = {
  todo: 3,
  inProgress: 2,
  toCheck: 2,
  submitted: 0,
};

/**
 * Admin › Labels while the page loads (`app/admin/labels/loading.tsx`): the
 * heading, the lane wells under their real names and the lines the page
 * always prints, with bars for the lede, each lane's count and its rows.
 * Each lane draws as many rows as it last had on this device. Submitted
 * appears only when it last had some, and Requested reviews not at all.
 */
export function LabelsPageSkeleton() {
  const { counts } = useRecalledAdminTable("labels");
  const rowsOf = (lane: AdminLane) =>
    Math.min(
      counts?.[lane] ?? PENDING_LANE_ROWS[lane],
      lane === "todo" ? TODO_VISIBLE : 10,
    );
  return (
    <AdminPage className="gap-8">
      <LabelsHeading lede={<PendingBar className="mt-3 mb-[3px] h-3 w-80" />} />
      <div className="flex flex-col gap-3">
        <PendingRegion
          label="the label queue"
          innerClassName="flex flex-wrap items-start gap-4"
        >
          {LANES.filter(
            (lane) => !lane.onlyWithRows || rowsOf(lane.lane) > 0,
          ).map(({ lane, id, title, foot }) => (
            <Lane
              key={id}
              id={`${id}-pending`}
              title={title}
              count={<PendingBar className="h-3 w-24" />}
            >
              {rowsOf(lane) === 0 ? (
                <LaneEmpty>
                  <span className="flex h-[1.5em] items-center justify-center">
                    <PendingBar className="h-3 w-44" />
                  </span>
                </LaneEmpty>
              ) : (
                <div className="flex flex-col gap-1">
                  {Array.from({ length: rowsOf(lane) }, (_, i) => (
                    <div
                      key={i}
                      className="flex flex-col rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3 pb-2.5"
                    >
                      <span className={cn(ROW_GRID, "h-[40px] w-full")}>
                        <PendingBar className="h-3.5 w-10" />
                        <PendingBar className="h-3 w-16" />
                        <span className="col-span-2 flex justify-end">
                          <PendingBar className="h-3 w-20" />
                        </span>
                      </span>
                      <span className="flex h-[18px] items-center">
                        <PendingBar className="h-3 w-48" />
                      </span>
                      {/* `FlagBar`, on every match being labelled. */}
                      {lane === "inProgress" ? (
                        <span className="pt-2.5">
                          <PendingBar className="h-1.5 rounded-full" />
                        </span>
                      ) : null}
                      <span className="flex h-[36px] items-center justify-between pt-2">
                        <PendingBar className="h-3 w-24" />
                        <PendingBar className="h-7 w-24 rounded-full" />
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {foot ? (
                <p className="px-3 pb-2 text-[12px] leading-[1.5] text-[var(--ink-600)]">
                  {foot}
                </p>
              ) : null}
            </Lane>
          ))}
        </PendingRegion>
      </div>
    </AdminPage>
  );
}

/* -------------------------------------------------------------------------
 * Requested reviews
 * ---------------------------------------------------------------------- */

const NO_FLAGS: FlagCounts = { amber: 0, grey: 0 };

/**
 * A job's open amber and grey: none once labelled; what the console last
 * counted on its session when it has been opened; before that, what the
 * analysis flagged at upload.
 */
function openOf(
  job: LabelJobRow,
  flagCounts: Readonly<Record<string, FlagCounts | undefined>>,
): FlagCounts {
  if (jobState(job) === "done") return NO_FLAGS;
  return job.session?.openCounts ?? flagCounts[job.matchId] ?? NO_FLAGS;
}

/**
 * "Requested reviews": the jobs of a match a player has reported through
 * "Something still wrong? Tell us" (an open `match_issue` request). They
 * leave the section when the report is resolved or dismissed on the Requests
 * page — not when the job is labelled, because a report almost always lands
 * on a match that was already labelled, which is why these are not lane rows.
 * Draws nothing when no report is open.
 */
export function RequestedReviews({
  rows,
  owners,
  flagCounts = {},
  freshJobIds = [],
  labellers = [],
}: {
  /** The reported matches' jobs (`listLabelJobs`), newest first. */
  rows: readonly LabelJobRow[];
  /** Each match's owner, by match id (`getLabelJobOwners`). */
  owners: Readonly<Record<string, LabelJobOwner | undefined>>;
  /** Each match's flagCounts, by match id (`getLabelJobFlagCounts`). */
  flagCounts?: Readonly<Record<string, FlagCounts | undefined>>;
  /** Jobs that are New since this admin last looked (`lookAtSurface`). */
  freshJobIds?: readonly string[];
  /** Who a session can be assigned to (`listLabellers`). */
  labellers?: readonly Labeller[];
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  if (rows.length === 0) return null;

  const fresh = new Set(freshJobIds.filter((id) => !opened.has(id)));
  const open = (jobId: string) => {
    setOpened((prev) => (prev.has(jobId) ? prev : new Set(prev).add(jobId)));
    markOpened(jobId);
  };

  return (
    <section aria-labelledby="labels-reviews" className="flex flex-col">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h2
          id="labels-reviews"
          className="m-0 text-[13px] font-semibold text-[var(--ink-900)]"
        >
          Requested reviews
        </h2>
        <span className="text-[12px] text-[var(--ink-600)]">
          A player is waiting on these
        </span>
        <span className="flex-1" />
        <FlagLegend />
      </div>
      <div className="mt-2.5 overflow-x-auto rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]">
        <div className="min-w-[1120px] px-6 pt-0.5 pb-1.5">
          <div
            className={cn(
              LABEL_GRID,
              "border-b border-[var(--border-hairline)] pt-3.5 pb-2.5",
            )}
          >
            {LABEL_COLUMNS.map((column) => (
              <span key={column} className="eyebrow-sm">
                {column}
              </span>
            ))}
            <span aria-hidden="true" />
          </div>
          {rows.map((job) => (
            <LabelJobListRow
              key={job.jobId}
              job={job}
              owner={owners[job.matchId]}
              openFlags={openOf(job, flagCounts)}
              fresh={fresh.has(job.jobId)}
              onOpen={() => open(job.jobId)}
              labellers={labellers}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
