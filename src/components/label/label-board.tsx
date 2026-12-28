"use client";

import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronRight } from "lucide-react";
import {
  claimLabelMatchAction,
  saveLabelUploadEditsAction,
  submitLabelSessionAction,
  switchLabelSessionPlayersAction,
  updateLabelSessionFieldsAction,
} from "@/app/label/actions";
import { AdminAvatar } from "@/components/admin/admin-cells";
import { AdminPage } from "@/components/admin/admin-page";
import {
  UrgencyMark,
  urgencyWord,
} from "@/components/admin/labels/urgency-mark";
import { PendingBar } from "@/components/dashboard/loading/pending";
import {
  isCount,
  isTally,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";
import {
  CARD_RAISE,
  DueText,
  FlagBar,
  Hours,
  Lane,
  LaneEmpty,
  OpenCard,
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
import { YouPill } from "@/components/ui/you-pill";
import { track } from "@/lib/analytics";
import type {
  LabellerBoard,
  LabellerSessionRow,
  LabellerTodoRow,
} from "@/lib/data/label-queue-server";
import {
  hours,
  labellerLede,
  matchesWord,
  mineWords,
} from "@/lib/services/labels/board-words";
import { labelJobClaimedProperties } from "@/lib/services/labels/job-claimed";
import { agoText, labelDueText } from "@/lib/services/labels/queue";
import {
  CONNECTION_DROPPED,
  labelSessionSubmittedProperties,
} from "@/lib/services/labels/session-submitted";
import { actionRejected } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * The labeller's board on `/label`: three lanes (To do, In progress,
 * Published), plus a fourth, Submitted, only while sessions handed in before
 * submit published still sit in it. The viewer's own match leads In progress
 * as a card that opens in a dialog (`MatchDialog`); its button goes straight
 * to the console. A match an admin sent back carries the admin's note.
 *
 * Nothing here can name a match: the rows (`toLabellerBoard`) carry video
 * length, urgency, due time, flags and, on a held row, the labeller's first
 * name and photo. Another labeller's row has no id at all, so those rows are
 * keyed by index, and they do not open.
 *
 * `now` comes from the server render and is used for every due text, so the
 * server's HTML and the browser's first render agree; the board does not tick.
 */

/* -------------------------------------------------------------------------
 * To do
 * ---------------------------------------------------------------------- */

const TAKEN = "Someone claimed this one first. Take the next one.";

const LANE_NOTE = "px-3 text-[12px] text-[var(--ink-600)]";

function Refusal({ message, taken }: { message: string; taken: boolean }) {
  return (
    <p
      role="alert"
      className={cn(
        "px-3 pb-2.5 text-[12px]",
        taken ? "text-[var(--ink-700)]" : "text-[var(--danger)]",
      )}
    >
      {message}
    </p>
  );
}

function TodoLane({
  rows,
  now,
  canClaim,
  holding,
}: {
  rows: readonly LabellerTodoRow[];
  now: number;
  /** The viewer is a labeller. */
  canClaim: boolean;
  /** They have a match already, and hold one at a time. */
  holding: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{
    jobId: string;
    message: string;
    /** Someone was faster: nothing went wrong, so it is not drawn as one. */
    taken: boolean;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = expanded ? rows : rows.slice(0, TODO_VISIBLE);
  const hidden = rows.length - visible.length;
  const offered = canClaim && !holding;
  const first = offered ? visible.findIndex((row) => row.claimable) : -1;
  const next =
    first < 0 ? -1 : visible.findIndex((row, i) => i > first && !row.claimable);
  // A match someone else claimed leaves the lane with the refresh.
  const refusedGone =
    refusal !== null && !rows.some((row) => row.jobId === refusal.jobId);

  function claim(jobId: string) {
    setRefusal(null);
    setClaiming(jobId);
    startTransition(async () => {
      // A rejection inside the transition would reach the root error boundary
      // (there is no `error.tsx` under /label) and swap the whole board for an
      // error screen; `actionRejected` makes it one more refusal on the row.
      const result = await claimLabelMatchAction(jobId).catch(actionRejected);
      track("label_job_claimed", labelJobClaimedProperties(jobId, result));
      if ("sessionId" in result) {
        router.push(`/label/${result.sessionId}`);
        return;
      }
      setClaiming(null);
      const taken = "code" in result && result.code === "taken";
      setRefusal({ jobId, taken, message: taken ? TAKEN : result.error });
      // The rows may have moved under the refusal (someone claimed first).
      router.refresh();
    });
  }

  return (
    <Lane id="label-board-todo" title="To do" count={laneCount(rows)}>
      {canClaim && holding && rows.length > 0 ? (
        <p className={LANE_NOTE}>
          You can claim again once yours is published.
        </p>
      ) : null}
      {refusal && refusedGone ? <Refusal {...refusal} /> : null}
      {rows.length === 0 ? (
        <LaneEmpty>Nothing is waiting to be labelled.</LaneEmpty>
      ) : (
        <div className="flex flex-col gap-1">
          {visible.map((row, i) => {
            const showClaim = offered && row.claimable;
            const busy = pending && claiming === row.jobId;
            return (
              <Fragment key={row.jobId}>
                {i === next ? (
                  <p className={cn(LANE_NOTE, "pt-2 pb-1")}>
                    Next up, once one above is claimed
                  </p>
                ) : null}
                <div
                  data-label-todo-row=""
                  className="rounded-[var(--radius-element)] bg-[var(--surface-card)]"
                >
                  <div className={cn(ROW_GRID, "h-[44px] px-3")}>
                    <Hours seconds={row.videoSeconds} />
                    <UrgencyMark level={row.urgency} />
                    <span className="min-w-0 text-right">
                      <DueText dueAt={row.dueAt} now={now} />
                    </span>
                    {showClaim ? (
                      <button
                        type="button"
                        data-label-claim=""
                        onClick={() => claim(row.jobId)}
                        disabled={pending}
                        aria-label={`Claim, ${hours(row.videoSeconds)} hours of video`}
                        className={cn(
                          advButton(i === first ? "primary" : "outline", "sm"),
                          "ml-2",
                        )}
                      >
                        {busy ? "Claiming…" : "Claim"}
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                  {refusal?.jobId === row.jobId ? (
                    <Refusal {...refusal} />
                  ) : null}
                </div>
              </Fragment>
            );
          })}
        </div>
      )}
      <ShowMore hidden={hidden} onClick={() => setExpanded(true)} />
    </Lane>
  );
}

/* -------------------------------------------------------------------------
 * In progress and Submitted
 * ---------------------------------------------------------------------- */

/**
 * The viewer's own match: what is left in words, and the way back into it.
 * The card opens the match's dialog; the button goes straight to the console.
 */
function MineCard({
  row,
  now,
  onOpen,
}: {
  row: LabellerSessionRow;
  now: number;
  onOpen: () => void;
}) {
  const { state, detail, button } = mineWords(row, now);
  return (
    <article
      data-label-mine=""
      data-label-sent-back={row.sentBack ? "" : undefined}
      className={cn(
        "flex flex-col gap-3 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] px-3 pb-3",
        CARD_RAISE,
      )}
    >
      <OpenCard label="Open your match" onOpen={onOpen} />
      <div className={cn(ROW_GRID, "h-[44px]")}>
        <Hours seconds={row.videoSeconds} />
        <UrgencyMark level={row.urgency} />
        <span className="text-right text-[12px] font-semibold text-[var(--ink-900)]">
          Your match
        </span>
        <span className="pl-2">
          <DueText dueAt={row.dueAt} now={now} />
        </span>
      </div>
      <div className="flex flex-col gap-2 text-[12px] text-[var(--ink-600)] tabular-nums">
        {row.flags && "total" in row.flags ? (
          <FlagBar resolved={row.flags.resolved} total={row.flags.total} />
        ) : null}
        <span data-label-mine-state="">
          <span className="font-medium text-[var(--ink-900)]">{state}</span>
          {detail ? <> · {detail}</> : null}
        </span>
        {row.sentBack?.note ? (
          <p
            data-label-sent-back-note=""
            className="leading-[1.5] whitespace-pre-line text-[var(--ink-700)]"
          >
            {row.sentBack.note}
          </p>
        ) : null}
      </div>
      <Link
        href={`/label/${row.sessionId}`}
        className={cn(advButton("primary", "md"), "relative w-full gap-1")}
      >
        {button}
        <ChevronRight
          className="size-3.5"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Link>
      {row.sentBack ? (
        <p className="text-[12px] text-[var(--ink-600)]">
          Your first version stays live until then.
        </p>
      ) : null}
    </article>
  );
}

/** Who has, or had, the match; the space is kept when nobody has. */
function Holder({ row }: { row: LabellerSessionRow }) {
  const name = row.labellerFirstName;
  return (
    <span className="flex pl-2">
      {name ? (
        <AdminAvatar name={name} photoUrl={row.labellerPhotoUrl} size={26} />
      ) : (
        <span aria-hidden="true" className="size-[26px]" />
      )}
    </span>
  );
}

/** A published match: who published it and when; the viewer's own, where it stands. */
function PublishedRow({ row, now }: { row: LabellerSessionRow; now: number }) {
  const name = row.labellerFirstName;
  const text = [name, row.publishedAt ? agoText(row.publishedAt, now) : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      data-label-published-row=""
      className={cn(
        ROW_GRID,
        "h-[44px] rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3",
      )}
    >
      <Hours seconds={row.videoSeconds} />
      <UrgencyMark level={row.urgency} />
      <span className="min-w-0 truncate text-right text-[12px] text-[var(--ink-600)] tabular-nums">
        {row.mine ? (
          // The lane holds only what nobody has checked yet.
          <span className="font-medium text-[var(--ink-900)]">
            Waiting for a check
          </span>
        ) : (
          text
        )}
      </span>
      <Holder row={row} />
    </div>
  );
}

/** Someone's held or handed-in match: the labeller, never the match. */
function SessionRow({ row }: { row: LabellerSessionRow }) {
  const name = row.labellerFirstName;
  return (
    <div
      data-label-session-row=""
      className={cn(
        ROW_GRID,
        "h-[44px] rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3",
      )}
    >
      <Hours seconds={row.videoSeconds} />
      <UrgencyMark level={row.urgency} />
      <span className="flex min-w-0 items-center justify-end gap-1.5 text-[12px] text-[var(--ink-600)]">
        <span className="truncate">{name ?? "Unassigned"}</span>
        {row.mine ? <YouPill /> : null}
      </span>
      <Holder row={row} />
    </div>
  );
}

/* -------------------------------------------------------------------------
 * The board
 * ---------------------------------------------------------------------- */

/** What the dialog calls: a labeller's own actions, never an admin's. */
const OPERATIONS: MatchDialogOperations = {
  read: fetchLabelMatch("labeller"),
  publish: async (sessionId) => {
    const result = await submitLabelSessionAction(sessionId).catch(() => ({
      error: CONNECTION_DROPPED,
    }));
    track(
      "label_session_submitted",
      labelSessionSubmittedProperties(sessionId, result),
    );
    return result;
  },
  saveFields: updateLabelSessionFieldsAction,
  saveEdits: saveLabelUploadEditsAction,
  switchPlayers: switchLabelSessionPlayersAction,
};

/** The viewer's own match, opened. Nothing in it names the players. */
function MineDialog({
  row,
  sessionId,
  now,
  reads,
  operations,
  onPublished,
  onClose,
}: {
  row: LabellerSessionRow;
  sessionId: string;
  now: number;
  reads: MatchReads;
  operations: MatchDialogOperations;
  onPublished: () => void;
  onClose: () => void;
}) {
  return (
    <MatchDialog
      audience="labeller"
      opened={matchKey(row)}
      reads={reads}
      name="Your match"
      about={[
        `${hours(row.videoSeconds)} h`,
        urgencyWord(row.urgency),
        labelDueText(row.dueAt, now),
      ].join(" · ")}
      openLabel={
        !row.open && !row.sentBack ? "Start labelling" : "Continue labelling"
      }
      sentBack={
        row.sentBack
          ? { ago: agoText(row.sentBack.at, now), note: row.sentBack.note }
          : null
      }
      href={`/label/${sessionId}`}
      operations={operations}
      onPublished={onPublished}
      onClose={onClose}
    />
  );
}

/** Under the lanes, on the board and while it loads. */
function PublishingNote() {
  return (
    <p className="text-[12px] text-[var(--ink-600)]">
      Publishing puts a match in front of the player straight away. An admin
      checks it afterwards and can send it back.
    </p>
  );
}

/** What the board drew last time on this device, for its loading screen. */
interface BoardShape {
  todo: number;
  /** The viewer's own matches, each a card. */
  mine: number;
  others: number;
  published: number;
  /** Rows under "Practice sets"; none and the section is not drawn. */
  practice: number;
  /** A line under the heading. */
  lede: boolean;
}

const BOARD_SHAPE = "label-board";
/** `/label` has no workspace: one shape for the device. */
const BOARD_SCOPE = "label";

/** Before the board has been drawn here. Nearly every labeller has practice. */
const DEFAULT_BOARD: BoardShape = {
  todo: 4,
  mine: 1,
  others: 2,
  published: 2,
  practice: 2,
  lede: false,
};

/** The Published lane's rows the loading screen draws at most. */
const MOST_PUBLISHED_PENDING = 60;

function isBoardShape(value: unknown): value is BoardShape {
  const shape = value as BoardShape | null;
  return (
    !!shape &&
    [shape.todo, shape.mine, shape.others, shape.practice].every(isCount) &&
    isTally(shape.published) &&
    typeof shape.lede === "boolean"
  );
}

/** Teaches the loading screen this board's rows. Renders nothing. */
export function RememberLabelBoard({
  board,
  now,
  canClaim,
  practice,
}: {
  board: LabellerBoard;
  now: number;
  canClaim: boolean;
  practice: number;
}) {
  const mine = board.inProgress.filter((row) => row.mine).length;
  useRememberShape(BOARD_SHAPE, BOARD_SCOPE, {
    todo: Math.min(board.todo.length, TODO_VISIBLE),
    mine,
    others: board.inProgress.length - mine,
    published: board.published.length,
    practice,
    lede: labellerLede(board.todo, now, canClaim && !isHolding(board)) !== "",
  } satisfies BoardShape);
  return null;
}

function RowsPending({ rows }: { rows: number }) {
  return Array.from({ length: rows }, (_, i) => (
    <div
      key={i}
      className={cn(
        ROW_GRID,
        "h-[44px] rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3",
      )}
    >
      <PendingBar className="h-3.5 w-10" />
      <PendingBar className="h-3 w-16" />
      <span className="col-span-2 flex justify-end">
        <PendingBar className="h-3 w-20" />
      </span>
    </div>
  ));
}

/** `MineCard`'s place: its row, the flag bar, what is left, the way in. */
function MineCardPending() {
  return (
    <div
      data-label-mine-pending=""
      className="flex flex-col gap-3 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] px-3 pb-3"
    >
      <div className={cn(ROW_GRID, "h-[44px]")}>
        <PendingBar className="h-3.5 w-10" />
        <PendingBar className="h-3 w-16" />
        <span className="col-span-2 flex justify-end">
          <PendingBar className="h-3 w-28" />
        </span>
      </div>
      <div className="flex flex-col gap-2 text-[12px]">
        <PendingBar className="h-1.5 rounded-full" />
        <LinePending className="w-36" />
      </div>
      <PendingBar className="h-9 rounded-[var(--radius-button)]" />
    </div>
  );
}

/** A bar in the line box of the text it stands for. */
function LinePending({ className }: { className: string }) {
  return (
    <span className="flex h-[1lh] items-center">
      <PendingBar className={cn("h-2.5", className)} />
    </span>
  );
}

/** The board while it loads: the lanes it will land on, at their last size. */
export function LabelBoardSkeleton() {
  const shape =
    useRecalledShape(BOARD_SHAPE, BOARD_SCOPE, isBoardShape) ?? DEFAULT_BOARD;
  const lanes = [
    { title: "To do", mine: 0, rows: shape.todo },
    { title: "In progress", mine: shape.mine, rows: shape.others },
    {
      title: "Published",
      mine: 0,
      // Every match ever published is listed; the rest is far below the fold.
      rows: Math.min(shape.published, MOST_PUBLISHED_PENDING),
    },
  ];
  return (
    <AdminPage className="gap-10">
      <div role="status" aria-label="Loading the board">
        <div className="flex flex-col gap-10" aria-hidden="true">
          <div className="flex flex-col gap-8">
            <div>
              {/* The heading's 36px line, so the lanes don't move as it lands. */}
              <PendingBar className="my-1 h-7 w-56" />
              {shape.lede ? (
                <div className="text-body-sm mt-[9px]">
                  <LinePending className="w-40" />
                </div>
              ) : null}
            </div>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start gap-4">
                {lanes.map((lane) => (
                  <Lane
                    key={lane.title}
                    id={`label-loading-${lane.title.toLowerCase().replace(" ", "-")}`}
                    title={lane.title}
                    count={<PendingBar className="h-3 w-24" />}
                  >
                    {lane.mine + lane.rows === 0 ? (
                      <LaneEmpty>
                        <LinePending className="w-40" />
                      </LaneEmpty>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {Array.from({ length: lane.mine }, (_, i) => (
                          <MineCardPending key={i} />
                        ))}
                        <RowsPending rows={lane.rows} />
                      </div>
                    )}
                  </Lane>
                ))}
              </div>
              <PublishingNote />
            </div>
          </div>
          {shape.practice > 0 ? (
            <PracticePending rows={shape.practice} />
          ) : null}
        </div>
      </div>
    </AdminPage>
  );
}

/** "Practice sets" under the board (`AssignedSessionsList`'s 56px rows). */
function PracticePending({ rows }: { rows: number }) {
  return (
    <div data-label-practice-pending="" className="flex flex-col gap-3">
      <PracticeHeading />
      <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 shadow-[var(--shadow-card)]">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="flex h-[56px] items-center gap-4 border-b border-[var(--border-hairline)] last:border-b-0"
          >
            <span className="w-[180px] shrink-0">
              <PendingBar className="h-3 w-16" />
            </span>
            <PendingBar className="h-3 w-36" />
            <PendingBar className="ml-auto h-8 w-[70px] rounded-[var(--radius-button)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The section's heading, on the page and while it loads. */
export function PracticeHeading({ id }: { id?: string }) {
  return (
    <div className="flex items-baseline gap-2.5">
      <h2 id={id} className="text-[13px] font-semibold text-[var(--ink-900)]">
        Practice sets
      </h2>
      <span className="text-[12px] text-[var(--ink-600)]">
        Graded, never published.
      </span>
    </div>
  );
}

/** A sent-back match is held like any other: no claim until it is published. */
const isHolding = (board: LabellerBoard) =>
  board.holding || board.inProgress.some((row) => row.mine && row.sentBack);

export function LabelBoard({
  board,
  now,
  canClaim,
  operations = OPERATIONS,
}: {
  board: LabellerBoard;
  /** Epoch ms, read once on the server. */
  now: number;
  /** The viewer is a labeller (an admin who is not one is refused a claim). */
  canClaim: boolean;
  /** The dialog's reads and writes; `/design/labels` passes made-up ones. */
  operations?: MatchDialogOperations;
}) {
  const router = useRouter();
  const [published, setPublished] = useState(false);
  // A sent-back match leads the lane; only the viewer's own row carries one.
  const mine = board.inProgress
    .filter((row) => row.mine)
    .sort((a, b) => Number(Boolean(b.sentBack)) - Number(Boolean(a.sentBack)));
  const reads = useMatchReads(operations.read, mine.map(matchKey));
  const others = board.inProgress.filter((row) => !row.mine);
  const holding = isHolding(board);
  const [openId, setOpenId] = useState<string | null>(null);
  const openRow = mine.find((row) => row.sessionId && row.sessionId === openId);
  const empty =
    board.todo.length +
      board.inProgress.length +
      board.published.length +
      board.submitted.length ===
    0;
  const lede = labellerLede(board.todo, now, canClaim && !holding);

  if (empty) {
    return (
      <div className="flex flex-col gap-8">
        <h1 className="text-display">Nothing to label</h1>
        <div
          data-label-board-empty=""
          className="flex flex-col items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 py-14 text-center shadow-[var(--shadow-card)]"
        >
          <p className="text-[13px] font-medium text-[var(--ink-900)]">
            You are all caught up
          </p>
          <p className="text-[12px] text-[var(--ink-600)]">
            New matches appear here as an admin adds them.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-display">
          {board.todo.length > 0
            ? `${matchesWord(board.todo.length)} to label`
            : "Nothing to label"}
        </h1>
        {lede ? <p className="text-body-sm mt-[9px]">{lede}</p> : null}
      </div>
      {published ? (
        <p
          role="status"
          data-label-just-published=""
          className="-mt-3 flex items-center gap-2 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-4 py-3 text-[13px] text-[var(--ink-700)]"
        >
          <Check
            className="size-3.5 shrink-0 text-[var(--success)]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>
            <span className="font-medium text-[var(--ink-900)]">
              Published.
            </span>{" "}
            The player can see it now.
            {canClaim && !holding ? " You can claim your next match." : null}
          </span>
        </p>
      ) : null}

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start gap-4">
          <TodoLane
            rows={board.todo}
            now={now}
            canClaim={canClaim}
            holding={holding}
          />

          <Lane
            id="label-board-in-progress"
            title="In progress"
            count={laneCount(board.inProgress)}
          >
            <div className="flex flex-col gap-1">
              {mine.map((row, i) => (
                <MineCard
                  key={row.sessionId ?? `mine-${i}`}
                  row={row}
                  now={now}
                  onOpen={() => setOpenId(row.sessionId ?? null)}
                />
              ))}
              {mine.length === 0 && canClaim ? (
                <LaneEmpty>Your match appears here once you claim.</LaneEmpty>
              ) : null}
              {others.map((row, i) => (
                <SessionRow key={i} row={row} />
              ))}
            </div>
          </Lane>

          <Lane
            id="label-board-published"
            title="Published"
            count={laneCount(board.published)}
          >
            {board.published.length === 0 ? (
              <LaneEmpty>Nothing is published yet.</LaneEmpty>
            ) : (
              <div className="flex flex-col gap-1">
                {board.published.map((row, i) => (
                  <PublishedRow
                    key={row.sessionId ?? `published-${i}`}
                    row={row}
                    now={now}
                  />
                ))}
              </div>
            )}
          </Lane>

          {/* Sessions handed in before submit published; gone once drained. */}
          {board.submitted.length > 0 ? (
            <Lane
              id="label-board-submitted"
              title="Submitted"
              count={laneCount(board.submitted)}
            >
              <div className="flex flex-col gap-1">
                {board.submitted.map((row, i) => (
                  <SessionRow key={row.sessionId ?? i} row={row} />
                ))}
              </div>
            </Lane>
          ) : null}
        </div>
        <PublishingNote />
      </div>
      {openRow && openRow.sessionId ? (
        <MineDialog
          key={openRow.sessionId}
          row={openRow}
          sessionId={openRow.sessionId}
          now={now}
          reads={reads}
          operations={operations}
          onPublished={() => {
            setOpenId(null);
            setPublished(true);
            router.refresh();
          }}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </div>
  );
}
