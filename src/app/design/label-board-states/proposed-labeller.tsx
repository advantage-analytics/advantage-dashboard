"use client";

import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import { AdminAvatar } from "@/components/admin/admin-cells";
import { UrgencyMark } from "@/components/admin/labels/urgency-mark";
import {
  DueText,
  Hours,
  Lane,
  LaneEmpty,
  ROW_GRID,
  laneCount,
  matchesWord,
} from "@/components/label/label-board";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { agoText } from "@/lib/services/labels/queue";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { MINE, NOW, TODO, labellerBoard, type MineRow } from "./fixture";
import { Bar, leftText, OpenCard, RAISE, RAISED } from "./proposed-admin";

/** The proposed labeller board. No row names a player, program or match. */

const CARD =
  "flex flex-col gap-3 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] px-3 pb-3";
const ROW = "rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3";

/** The viewer's own match in words: what is left, then the one button. */
function mineWords(row: MineRow): {
  state: string;
  detail: string;
  button: string;
} {
  const open = row.open;
  if (row.sentBack) {
    return {
      state: `Sent back ${agoText(row.sentBack.at, NOW)}`,
      detail: open ? leftText(open) : "",
      button: "Fix and publish again",
    };
  }
  if (!open) {
    return {
      state: "Not started",
      detail: row.given ? "an admin gave you this one" : "",
      button: "Start labelling",
    };
  }
  if (open.amber === 0) {
    return {
      state: "Ready to publish",
      detail: leftText(open),
      button: "Open and publish",
    };
  }
  return { state: leftText(open), detail: "", button: "Continue labelling" };
}

export function MineCard({
  row,
  panel = false,
  games,
}: {
  row: MineRow;
  /** Its games in place of the bar. The card then has nothing left to open. */
  games?: React.ReactNode;
  /** The match is open beside the board, which has the button then. */
  panel?: boolean;
}) {
  const { state, detail, button } = mineWords(row);
  return (
    <article data-raise="" className={cn(CARD, RAISE, panel && RAISED)}>
      {games ? null : <OpenCard label="Open your match" />}
      <div className={cn(ROW_GRID, "h-[44px]")}>
        <Hours seconds={row.videoSeconds} />
        <UrgencyMark level={row.urgency} />
        <span className="text-right text-[12px] font-semibold text-[var(--ink-900)]">
          Your match
        </span>
        <span className="pl-2">
          <DueText dueAt={row.dueAt} now={NOW} />
        </span>
      </div>
      <div className="flex flex-col gap-2 text-[12px] text-[var(--ink-600)] tabular-nums">
        {games ? (
          <div className="pb-1">{games}</div>
        ) : row.flags && "total" in row.flags ? (
          <Bar resolved={row.flags.resolved} total={row.flags.total} />
        ) : null}
        <span>
          <span className="font-medium text-[var(--ink-900)]">{state}</span>
          {detail ? <> · {detail}</> : null}
        </span>
        {row.sentBack ? (
          <p className="leading-[1.5] text-[var(--ink-700)]">
            {row.sentBack.note}
          </p>
        ) : null}
      </div>
      {panel ? null : (
        <Link
          href="#"
          className={cn(
            advButton("primary", "md"),
            "w-full gap-1",
            // With no panel to open, the whole card is this button.
            games
              ? "static after:absolute after:inset-0 after:content-['']"
              : "relative",
          )}
        >
          {button}
          <ChevronRight
            className="size-3.5"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </Link>
      )}
      {row.sentBack ? (
        <p className="text-[12px] text-[var(--ink-600)]">
          Your first version stays live until then.
        </p>
      ) : null}
    </article>
  );
}

function OtherRow({ row }: { row: MineRow }) {
  return (
    <div className={cn(ROW_GRID, ROW, "h-[44px]")}>
      <Hours seconds={row.videoSeconds} />
      <UrgencyMark level={row.urgency} />
      <span className="truncate text-right text-[12px] text-[var(--ink-600)]">
        {row.labellerFirstName}
        {row.publishedAt ? ` · ${agoText(row.publishedAt, NOW)}` : null}
      </span>
      <span className="flex pl-2">
        <AdminAvatar
          name={row.labellerFirstName ?? ""}
          photoUrl={null}
          size={26}
        />
      </span>
    </div>
  );
}

/** The viewer's own published match: what became of it, and a way to see it. */
export function MinePublished({
  row,
  selected = false,
}: {
  row: MineRow;
  selected?: boolean;
}) {
  return (
    <Link
      href="#"
      data-raise=""
      className={cn(ROW_GRID, ROW, "h-[44px]", RAISE, selected && RAISED)}
    >
      <Hours seconds={row.videoSeconds} />
      <UrgencyMark level={row.urgency} />
      <span className="truncate text-right text-[12px] text-[var(--ink-600)] tabular-nums">
        <span className="font-medium text-[var(--ink-900)]">
          {row.checked ? "Checked" : "Waiting for a check"}
        </span>
      </span>
      <span className="flex w-[34px] justify-end">
        <ChevronRight
          className="size-[13px] text-[var(--ink-300)] transition-colors duration-200 group-hover:text-[var(--ink-700)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </span>
    </Link>
  );
}

const NOTE = "px-3 text-[12px] text-[var(--ink-600)]";

function Todo({ holding, refusal }: { holding: boolean; refusal?: boolean }) {
  return (
    <Lane id="proposed-todo" title="To do" count={laneCount(TODO)}>
      {holding ? (
        <p className={NOTE}>You can claim again once yours is published.</p>
      ) : null}
      <div className="flex flex-col gap-1">
        {TODO.map((row, i) => (
          <div key={row.jobId} className="flex flex-col gap-1">
            {!holding && i === 3 ? (
              <p className={cn(NOTE, "pt-2 pb-1")}>
                Next up, once one above is claimed
              </p>
            ) : null}
            <div className={ROW}>
              <div className={cn(ROW_GRID, "h-[44px]")}>
                <Hours seconds={row.videoSeconds} />
                <UrgencyMark level={row.urgency} />
                <span className="text-right">
                  <DueText dueAt={row.dueAt} now={NOW} />
                </span>
                {!holding && row.claimable && !(refusal && i === 0) ? (
                  <button
                    type="button"
                    className={cn(
                      advButton(
                        i === (refusal ? 1 : 0) ? "primary" : "outline",
                        "sm",
                      ),
                      "ml-2",
                    )}
                  >
                    Claim
                  </button>
                ) : (
                  <span />
                )}
              </div>
              {refusal && i === 0 ? (
                <p className="pb-2.5 text-[12px] text-[var(--ink-700)]">
                  Someone claimed this one first. Take the next one.
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </Lane>
  );
}

function Heading({ title, lede }: { title: string; lede?: string }) {
  return (
    <div>
      <h1 className="text-display">{title}</h1>
      {lede ? <p className="text-body-sm mt-[9px]">{lede}</p> : null}
    </div>
  );
}

const FOOT =
  "Publishing puts a match in front of the player straight away. An admin checks it afterwards and can send it back.";

export function ProposedLabeller({
  held,
  justPublished = false,
  refusal = false,
  panel = false,
  games,
  scrolled = 0,
}: {
  held: MineRow | null;
  justPublished?: boolean;
  refusal?: boolean;
  /** A match is open beside the board. */
  panel?: boolean;
  /** The held match's games, drawn on its card. */
  games?: React.ReactNode;
  /** How far the lanes are scrolled sideways, in px. */
  scrolled?: number;
}) {
  const board = labellerBoard(held);
  const others = board.inProgress.filter((r) => !r.mine) as MineRow[];
  const published: MineRow[] = [
    ...(justPublished
      ? [{ ...MINE.working, sessionId: "now", publishedAt: "now" }]
      : []),
    MINE.published,
    MINE.checked,
  ];
  const theirs = board.published.filter((r) => !r.mine) as MineRow[];
  return (
    <div className="flex flex-col gap-8">
      <Heading
        title={`${matchesWord(TODO.length)} to label`}
        lede={held ? undefined : "1 is overdue. Claim one to start."}
      />
      {justPublished ? (
        <p
          role="status"
          className="-mt-3 flex items-center gap-2 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-4 py-3 text-[13px] text-[var(--ink-700)]"
        >
          <Check
            className="size-3.5 text-[var(--success)]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>
            <span className="font-medium text-[var(--ink-900)]">
              Published.
            </span>{" "}
            The player can see it now. You can claim your next match.
          </span>
        </p>
      ) : null}
      <div className="flex flex-col gap-4">
        <div
          className="flex flex-wrap items-start gap-4"
          style={{ transform: `translateX(${-scrolled}px)` }}
        >
          <Todo holding={held !== null} refusal={refusal} />
          <Lane
            id="proposed-progress"
            title="In progress"
            count={laneCount(board.inProgress)}
          >
            <div className="flex flex-col gap-1">
              {held ? (
                <MineCard row={held} panel={panel} games={games} />
              ) : (
                <LaneEmpty>Your match appears here once you claim.</LaneEmpty>
              )}
              {others.map((row, i) => (
                <OtherRow key={i} row={row} />
              ))}
            </div>
          </Lane>
          <Lane
            id="proposed-published"
            title="Published"
            count={laneCount([...published, ...theirs])}
          >
            <div className="flex flex-col gap-1">
              {published.map((row, i) => (
                <MinePublished
                  key={row.sessionId}
                  row={row}
                  selected={panel && !held && i === 0}
                />
              ))}
              {theirs.map((row, i) => (
                <OtherRow key={i} row={row} />
              ))}
            </div>
          </Lane>
        </div>
        <p className="text-[12px] text-[var(--ink-600)]">{FOOT}</p>
      </div>
    </div>
  );
}

/** Variation B: your own match first and wide, To do folded while you hold it. */
export function ProposedLabellerYoursFirst({ held }: { held: MineRow }) {
  const board = labellerBoard(held);
  const others = board.inProgress.filter((r) => !r.mine) as MineRow[];
  const theirs = board.published.filter((r) => !r.mine) as MineRow[];
  return (
    <div className="flex flex-col gap-8">
      <Heading title="Your match" />
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-[2_1_0] flex-col gap-4">
          <div className="flex">
            <Lane id="yours" title="Yours" count={laneCount([held])}>
              <MineCard row={held} />
            </Lane>
          </div>
          <div className="flex items-center justify-between rounded-[var(--radius-card)] bg-[var(--surface-subtle)] px-5 py-4 text-[12px] text-[var(--ink-600)] tabular-nums">
            <span>
              <span className="text-[13px] font-semibold text-[var(--ink-900)]">
                To do
              </span>
              <span className="pl-3">
                {matchesWord(TODO.length)} waiting, 1 overdue. You can claim
                again once yours is published.
              </span>
            </span>
            <button type="button" className="font-medium text-[var(--ink-700)]">
              Show
            </button>
          </div>
        </div>
        <div className="flex min-w-0 flex-[1_1_0] flex-col gap-4">
          <div className="flex">
            <Lane
              id="yours-published"
              title="Your published matches"
              count={laneCount([MINE.published, MINE.checked])}
            >
              <div className="flex flex-col gap-1">
                <MinePublished row={MINE.published} />
                <MinePublished row={MINE.checked} />
              </div>
            </Lane>
          </div>
          <div className="flex">
            <Lane
              id="yours-others"
              title="Everyone else"
              count={laneCount([...others, ...theirs])}
            >
              <div className="flex flex-col gap-1">
                {[...others, ...theirs].map((row, i) => (
                  <OtherRow key={i} row={row} />
                ))}
              </div>
            </Lane>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ProposedLabellerEmpty() {
  return (
    <div className="flex flex-col gap-8">
      <Heading title="Nothing to label" />
      <div className="flex flex-col items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 py-14 text-center shadow-[var(--shadow-card)]">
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

export function ProposedLabellerLoading() {
  return (
    <div className="flex flex-col gap-8">
      <PendingBar className="mt-1 h-7 w-56" />
      <div className="flex flex-wrap items-start gap-4">
        {["To do", "In progress", "Published"].map((title, lane) => (
          <Lane
            key={title}
            id={`loading-${lane}`}
            title={title}
            count={<PendingBar className="h-3 w-24" />}
          >
            <div className="flex flex-col gap-1">
              {Array.from({ length: 4 - lane }, (_, i) => (
                <div key={i} className={cn(ROW_GRID, ROW, "h-[44px]")}>
                  <PendingBar className="h-3.5 w-10" />
                  <PendingBar className="h-3 w-16" />
                  <span className="col-span-2 flex justify-end">
                    <PendingBar className="h-3 w-20" />
                  </span>
                </div>
              ))}
            </div>
          </Lane>
        ))}
      </div>
    </div>
  );
}

/** Practice copies: what they are, how far, and the way in. */
export function ProposedPractice() {
  const rows = [
    { name: "Practice set", sub: "Not started", action: "Start" },
    {
      name: "Practice set",
      sub: "34 of 92 points checked",
      action: "Continue",
    },
    { name: "Practice set", sub: "Handed in", action: null },
  ];
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2.5">
        <h2 className="text-[13px] font-semibold text-[var(--ink-900)]">
          Practice sets
        </h2>
        <span className="text-[12px] text-[var(--ink-600)]">
          Graded, never published.
        </span>
      </div>
      <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 shadow-[var(--shadow-card)]">
        {rows.map((row) => (
          <div
            key={row.sub}
            className="flex h-[56px] items-center gap-4 border-b border-[var(--border-hairline)] text-[13px] last:border-b-0"
          >
            <span className="w-[180px] text-[var(--ink-900)]">{row.name}</span>
            <span className="flex-1 text-[var(--ink-600)] tabular-nums">
              {row.sub}
            </span>
            {row.action ? (
              <button type="button" className={advButton("outline", "sm")}>
                {row.action}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
