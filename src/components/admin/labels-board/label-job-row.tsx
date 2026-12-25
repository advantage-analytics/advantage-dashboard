"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  UserPlus,
} from "lucide-react";
import { IntentLink } from "@/components/dashboard/shared/intent-link";
import {
  assignLabelSessionAction,
  checkLabelSessionAction,
  removeFromLabelTodoAction,
  seedLabelSessionAction,
  sendBackLabelSessionAction,
  uncheckLabelSessionAction,
} from "@/app/admin/labels/actions";
import {
  AdminMatchCell,
  RowChevron,
  TwoLineDate,
  WorkspaceCell,
} from "@/components/admin/admin-cells";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useStartLabelling } from "@/components/admin/labels/start-labelling-button";
import { UrgencyMark } from "@/components/admin/labels/urgency-mark";
import { SendBackDialog } from "@/components/admin/labels-board/send-back-dialog";
import {
  CARD_RAISE,
  DueText,
  FlagBar,
  Hours,
  OpenCard,
  ROW_GRID,
} from "@/components/label/board-parts";
import {
  ChosenCheck,
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { StatePill } from "@/components/ui/state-pill";
import type { LabelJobOwner } from "@/lib/data/label-overview-server";
import type { AdminLabelBoardRow } from "@/lib/data/label-queue-server";
import type { LabelJobRow } from "@/lib/data/labels-server";
import { getInitials } from "@/lib/data/match-utils";
import type { Labeller } from "@/lib/services/labels/assign-session";
import {
  jobState,
  jobStatusText,
  type FlagCounts,
} from "@/lib/services/labels/job-groups";
import {
  adminCardWords,
  FREE,
  type LabellerLoad,
} from "@/lib/services/labels/board-words";
import { agoText, labelPublishedText } from "@/lib/services/labels/queue";
import { actionRejected } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * Two kinds of row for Admin › Labels. `AdminLaneRow` (at the foot) is a
 * card on the board's lanes. `LabelJobListRow` is a row of the Requested
 * reviews table, drawn as the Labels list (LabelsFlat, "Labels B") drew it:
 *
 * One row of the Labels list: Match · Workspace ·
 * Analyzed · Points · Flags · Status · Assigned · Worked · chevron. A match is a
 * record row, so the whole row is the way in and carries the chevron the
 * table laws give a row that navigates; a match nobody has started seeds its
 * session on the click.
 *
 * A row with a session carries the Assign menu in its Assigned column. The
 * menu is NOT inside the row's `Link`: it sits in a second grid laid over the
 * row on the same template, so a click on it — or on the menu, which Radix
 * portals but React still bubbles up its own tree — never reaches the link.
 */

/** The grid the header and every row share. */
export const LABEL_GRID =
  "grid grid-cols-[minmax(260px,1fr)_170px_96px_56px_88px_170px_150px_64px_13px] items-center gap-x-4";

export const LABEL_COLUMNS = [
  "Match",
  "Workspace",
  "Analyzed",
  "Points",
  "Flags",
  "Status",
  "Assigned",
  "Worked",
] as const;

export function LabelJobListRow({
  job,
  owner,
  openFlags,
  fresh,
  onOpen,
  labellers = [],
}: {
  job: LabelJobRow;
  owner: LabelJobOwner | undefined;
  /** The open amber and grey flags (see `openOf` in labels-board). */
  openFlags: FlagCounts;
  fresh: boolean;
  /** Ran on the click, before navigating: clears the New dot. */
  onOpen: () => void;
  /** Who the Assign menu offers (`listLabellers`). */
  labellers?: readonly Labeller[];
}) {
  const state = jobState(job);
  const player = owner?.playerName ?? job.player1Name;
  const opponent = owner?.opponentName ?? job.player2Name;
  const verb =
    state === "todo"
      ? "Start labelling"
      : job.session?.status === "submitted"
        ? "Review"
        : state === "doing"
          ? "Continue labelling"
          : "View";
  const label = `${verb} ${player} vs ${opponent}`;

  const cells = (
    <>
      <AdminMatchCell
        player={player}
        opponent={opponent}
        photoUrl={owner?.playerPhotoUrl ?? null}
        won={owner?.won ?? null}
        sets={owner?.sets ?? []}
        fresh={fresh}
      />
      <WorkspaceCell
        workspace={
          owner?.programId
            ? {
                kind: "team",
                name: owner.programName ?? "Unnamed program",
                crestUrl: owner.programCrestUrl,
              }
            : { kind: "personal" }
        }
      />
      <TwoLineDate at={job.completedAt} fresh={fresh} />
      <span className="tabular text-[13px] text-[var(--ink-700)]">
        {job.pointCount}
      </span>
      <FlagChips counts={openFlags} />
      <span className="flex min-w-0 items-center">
        <StatePill className="max-w-full truncate">
          {jobStatusText(job)}
        </StatePill>
      </span>
      {/* Assigned: the Assign menu is laid over this cell (see the overlay
          below), outside the link. */}
      <span aria-hidden="true" />
      <MinutesWorked minutes={job.session?.minutesWorked ?? 0} />
      <RowChevron />
    </>
  );

  const rowClass = cn(
    LABEL_GRID,
    "-mx-4 h-[60px] w-[calc(100%+32px)] cursor-pointer rounded-[var(--radius-element)] px-4 text-left transition-colors duration-100 hover:bg-[var(--surface-muted)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
  );

  return job.session ? (
    <div className="group relative">
      <IntentLink
        href={`/admin/labels/${job.session.id}`}
        aria-label={label}
        data-labels-job={job.jobId}
        data-labels-state={state}
        onClick={onOpen}
        className={cn(rowClass, "group-hover:bg-[var(--surface-muted)]")}
      >
        {cells}
      </IntentLink>
      {/* Same template as the row, empty but for the Assigned cell; it lets
          pointer events through everywhere else, so the link stays the row. */}
      <div
        className={cn(
          LABEL_GRID,
          "pointer-events-none absolute inset-y-0 -left-4 w-[calc(100%+32px)] px-4",
        )}
      >
        <span className="col-start-7 flex min-w-0 flex-col items-start justify-center">
          <AssignMenu
            key={job.session.id}
            sessionId={job.session.id}
            frozen={job.session.status === "complete"}
            initial={job.session.assignedTo}
            labellers={labellers}
          />
        </span>
      </div>
    </div>
  ) : (
    <StartRow job={job} label={label} className={rowClass} onOpen={onOpen}>
      {cells}
    </StartRow>
  );
}

/** Someone a match can be given to, or who has it. */
interface Person {
  id: string;
  name: string;
  photoUrl?: string | null;
}

function Face({ person, className }: { person: Person; className: string }) {
  return (
    <PersonAvatar
      initials={getInitials(person.name) || "?"}
      photoUrl={person.photoUrl}
      className={className}
    />
  );
}

const MENU_ROW =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 text-left outline-none hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)]";

/**
 * Who has the match: their picture and name, and the menu that gives it to
 * someone else. It reads "Assign" until someone has it. The menu lists every
 * labeller with what they hold now, the least busy first, and "Move back to
 * To do" once someone has it. A complete session is frozen for assignment too,
 * so it shows the name as text, or the dash.
 *
 * A match nobody has started has no session to assign: `jobId` starts one
 * first, then gives it out.
 */
function AssignMenu({
  sessionId,
  jobId,
  frozen,
  initial,
  labellers,
  loads,
  align = "start",
  onAssigned,
}: {
  sessionId: string | null;
  jobId?: string;
  frozen: boolean;
  initial: Person | null;
  labellers: readonly Labeller[];
  /** What each labeller holds (`labellerLoads`); absent: the email instead. */
  loads?: ReadonlyMap<string, LabellerLoad>;
  align?: "start" | "end";
  /** Ran after the assignment is saved (the board re-reads its lanes). */
  onAssigned?: () => void;
}) {
  const [assignee, setAssignee] = useState(initial);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (frozen) {
    return assignee ? (
      <span className="pointer-events-auto max-w-full truncate text-[13px] text-[var(--ink-700)]">
        <span className="sr-only">Assigned to </span>
        {assignee.name}
      </span>
    ) : (
      <span
        aria-label="Unassigned"
        className="pointer-events-auto text-[12px] text-[var(--ink-400)]"
      >
        —
      </span>
    );
  }

  const loadOf = (id: string) => loads?.get(id) ?? FREE;
  const listed: (Person & { email?: string })[] =
    // Someone assigned before their flag was taken away still shows as chosen.
    assignee && !labellers.some((person) => person.id === assignee.id)
      ? [...labellers, assignee]
      : [...labellers];
  const people = loads
    ? listed.sort((a, b) => loadOf(a.id).matches - loadOf(b.id).matches)
    : listed;
  // A row's own copy of the person may have no picture; the list's does.
  const shown = assignee && {
    ...assignee,
    photoUrl:
      assignee.photoUrl ??
      labellers.find((person) => person.id === assignee.id)?.photoUrl,
  };

  const choose = (next: Person | null) => {
    setOpen(false);
    if ((next?.id ?? null) === (assignee?.id ?? null)) return;
    const before = assignee;
    setAssignee(next);
    setError(null);
    startTransition(async () => {
      let id = sessionId;
      if (!id && jobId) {
        const seeded =
          await seedLabelSessionAction(jobId).catch(actionRejected);
        if ("error" in seeded) {
          setAssignee(before);
          setError(seeded.error);
          return;
        }
        id = seeded.sessionId;
      }
      if (!id) return;
      const result = await assignLabelSessionAction(id, next?.id ?? null).catch(
        actionRejected,
      );
      if ("error" in result) {
        setAssignee(before);
        setError(result.error);
        // A match started on the way there has a session now.
        if (!sessionId) onAssigned?.();
        return;
      }
      setAssignee(
        result.assignedTo && {
          ...result.assignedTo,
          photoUrl: next?.photoUrl,
        },
      );
      onAssigned?.();
    });
  };

  return (
    <>
      <FloatMenu
        open={open}
        onOpenChange={setOpen}
        label="Assign to a labeller"
        align={align}
        width={272}
        className="max-h-[360px] overflow-y-auto"
        trigger={
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-busy={isPending}
            disabled={isPending}
            data-labels-assign={sessionId ?? jobId}
            className={cn(
              "pointer-events-auto relative inline-flex h-7 max-w-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-medium)] text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)] transition-colors duration-200 outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-progress",
              shown
                ? "bg-[var(--surface-subtle)] pr-2.5 pl-[3px]"
                : "bg-[var(--surface-card)] px-2.5",
              open && "bg-[var(--surface-subtle)]",
            )}
          >
            {shown ? (
              <>
                <Face person={shown} className="size-5 text-[8px]" />
                <span className="truncate">
                  <span className="sr-only">Assigned to </span>
                  {shown.name}
                </span>
                <ChevronDown
                  className="size-3 shrink-0 text-[var(--ink-500)]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </>
            ) : (
              <>
                <UserPlus
                  className="size-3.5 text-[var(--ink-700)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                Assign
              </>
            )}
          </button>
        }
      >
        {people.map((person) => {
          const chosen = assignee?.id === person.id;
          const under = loads ? loadOf(person.id).text : person.email;
          return (
            <button
              key={person.id}
              type="button"
              role="menuitemradio"
              aria-checked={chosen}
              onClick={() =>
                choose({
                  id: person.id,
                  name: person.name,
                  photoUrl: person.photoUrl,
                })
              }
              className={cn(MENU_ROW, "h-[46px]")}
            >
              <Face person={person} className="size-7 text-[10px]" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[12px] font-medium text-[var(--ink-900)]">
                  {person.name}
                </span>
                {under ? (
                  <span className="truncate text-[11px] leading-[1.4] text-[var(--ink-600)] tabular-nums">
                    {under}
                  </span>
                ) : null}
              </span>
              <ChosenCheck chosen={chosen} />
            </button>
          );
        })}
        {people.length === 0 ? (
          <p className="px-2.5 py-2 text-[12px] text-[var(--ink-600)]">
            There are no labellers yet.
          </p>
        ) : null}
        {assignee ? (
          <>
            <FloatMenuDivider />
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(null)}
              className={cn(MENU_ROW, "h-8 text-[12px] text-[var(--ink-900)]")}
            >
              Move back to To do
            </button>
          </>
        ) : null}
      </FloatMenu>
      {error ? (
        <p
          role="alert"
          className="pointer-events-auto relative mt-0.5 line-clamp-2 max-w-full text-[11px] leading-[1.3] text-[var(--danger)]"
        >
          {error}
        </p>
      ) : null}
    </>
  );
}

/** A match nobody has started: the click seeds its session, then opens it. */
function StartRow({
  job,
  label,
  className,
  onOpen,
  children,
}: {
  job: LabelJobRow;
  label: string;
  className: string;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  const { start, isPending, error } = useStartLabelling(job.jobId);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-busy={isPending}
        disabled={isPending}
        data-labels-job={job.jobId}
        data-labels-state="todo"
        onClick={() => {
          onOpen();
          start();
        }}
        className={cn(className, "disabled:cursor-progress")}
      >
        {children}
      </button>
      {error ? (
        <p role="alert" className="pb-2 text-[11px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * Minutes of active work on the session (its `label_work_beats`), "N min";
 * none recorded reads as the dash.
 */
function MinutesWorked({ minutes }: { minutes: number }) {
  if (!minutes) {
    return (
      <span
        aria-label="No time recorded"
        className="text-[12px] text-[var(--ink-400)]"
      >
        —
      </span>
    );
  }
  return (
    <span
      data-labels-minutes=""
      className="tabular text-[13px] whitespace-nowrap text-[var(--ink-700)]"
    >
      {minutes} min
    </span>
  );
}

/**
 * Amber (to fix first) and grey (worth a look) as two small count
 * chips; a zero draws nothing, and a match with neither reads as the
 * unmeasured-or-none dash.
 */
export function FlagChips({ counts }: { counts: FlagCounts }) {
  if (!counts.amber && !counts.grey) {
    return (
      <span
        aria-label="No open flags"
        className="text-[12px] text-[var(--ink-400)]"
      >
        —
      </span>
    );
  }
  const chip = (n: number, tone: "amber" | "grey") => (
    <span
      role="img"
      aria-label={tone === "amber" ? `${n} to fix` : `${n} worth a look`}
      className={cn(
        "tabular inline-flex h-5 min-w-[22px] items-center justify-center rounded-[4px] px-1.5 text-[11px] font-medium",
        tone === "amber"
          ? "bg-[var(--warning-border)] text-[var(--warning-text)]"
          : "bg-[var(--ink-100)] text-[var(--ink-700)]",
      )}
    >
      {n}
    </span>
  );
  return (
    <span data-labels-flag-counts="" className="inline-flex gap-1.5">
      {counts.amber ? chip(counts.amber, "amber") : null}
      {counts.grey ? chip(counts.grey, "grey") : null}
    </span>
  );
}

/** The legend the filter row ends with: what amber and grey mean. */
export function FlagLegend() {
  return (
    <span className="inline-flex items-center gap-3.5 text-[12px] text-[var(--ink-600)]">
      <span className="inline-flex items-center gap-1.5">
        <i
          aria-hidden="true"
          className="block size-2 rounded-[2px] bg-[var(--warning-border)]"
        />
        Can change the score
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i
          aria-hidden="true"
          className="block size-2 rounded-[2px] bg-[var(--ink-300)]"
        />
        Wrong data
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------------
 * The board's lanes
 * ---------------------------------------------------------------------- */

export type AdminLane = "todo" | "inProgress" | "toCheck" | "submitted";

/**
 * Timeliness of a published card, in the due slot: "On time", or "N h late" in
 * the overdue weight the due text uses.
 */
function PublishedTimeliness({
  publishedAt,
  dueAt,
}: {
  publishedAt: string;
  dueAt: string;
}) {
  const text = labelPublishedText(publishedAt, dueAt);
  const late = text !== "On time";
  return (
    <span
      data-label-published-late={late ? "true" : "false"}
      className={late ? "font-semibold text-[var(--ink-900)]" : undefined}
    >
      {text}
    </span>
  );
}

const PILL_ACTION =
  "relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full border border-[var(--border-medium)] bg-[var(--surface-card)] px-3 text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)] transition-colors duration-200 outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-progress disabled:opacity-60";

const QUIET_ACTION =
  "relative shrink-0 cursor-pointer rounded-[var(--radius-cell)] text-[12px] font-medium whitespace-nowrap text-[var(--ink-700)] transition-colors duration-200 outline-none hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-progress disabled:opacity-60";

/**
 * A published match's two answers. Mark checked passes it and takes it off the
 * board; Send back opens the note dialog and returns it to its labeller. A
 * refusal prints its sentence under them (inside the dialog while it is open);
 * a success re-reads the board. The card and the match dialog both draw it.
 */
export function CheckActions({
  sessionId,
  players,
  labellerName,
  look = "card",
  onChecked,
  onSentBack,
  children,
}: {
  sessionId: string;
  players: string;
  labellerName: string | null;
  look?: "card" | "dialog";
  onChecked?: () => void;
  onSentBack?: () => void;
  /** What the card's line starts with: who published it. */
  children?: React.ReactNode;
}) {
  const [isPending, startTransition] = useTransition();
  const [running, setRunning] = useState<"check" | "sendBack" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [note, setNote] = useState("");
  const card = look === "card";

  const run = (
    kind: "check" | "sendBack",
    action: () => Promise<{ error: string } | { ok: true }>,
  ) => {
    setError(null);
    setRunning(kind);
    startTransition(async () => {
      const result = await action().catch(actionRejected);
      setRunning(null);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setDialogOpen(false);
      setNote("");
      if (kind === "check") onChecked?.();
      else onSentBack?.();
    });
  };

  return (
    <div className={cn("flex min-w-0 flex-col", card ? "gap-1.5" : "gap-2")}>
      <div className={cn("flex items-center", card ? "gap-3" : "gap-2")}>
        {children}
        <button
          type="button"
          data-labels-send-back={sessionId}
          disabled={isPending}
          onClick={() => {
            setError(null);
            setDialogOpen(true);
          }}
          className={card ? QUIET_ACTION : advButton("outline", "sm")}
        >
          Send back
        </button>
        <button
          type="button"
          data-labels-check={sessionId}
          aria-busy={running === "check" || undefined}
          disabled={isPending}
          onClick={() => run("check", () => checkLabelSessionAction(sessionId))}
          className={card ? PILL_ACTION : advButton("primary", "sm")}
        >
          {running === "check" ? "Checking…" : "Mark checked"}
        </button>
      </div>
      {error && !dialogOpen ? (
        <p role="alert" className="relative text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      <SendBackDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        players={players}
        labellerName={labellerName}
        note={note}
        onNoteChange={setNote}
        pending={running === "sendBack"}
        error={dialogOpen ? error : null}
        onConfirm={() =>
          run("sendBack", () => sendBackLabelSessionAction(sessionId, note))
        }
      />
    </div>
  );
}

/** A match just checked: gone from the lane, and one press away from back. */
export function JustChecked({
  sessionId,
  players,
  onUndone,
}: {
  sessionId: string;
  players: string;
  onUndone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div
      data-labels-just-checked={sessionId}
      className="flex min-h-[44px] flex-col justify-center rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3 text-[12px] text-[var(--ink-700)]"
    >
      <div className="flex items-center gap-2">
        <Check
          className="size-3.5 shrink-0 text-[var(--success)]"
          strokeWidth={2}
          aria-hidden="true"
        />
        <span role="status" className="min-w-0 flex-1 truncate">
          Checked {players}
        </span>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const result =
                await uncheckLabelSessionAction(sessionId).catch(
                  actionRejected,
                );
              if ("error" in result) setError(result.error);
              else onUndone();
            });
          }}
          className="cursor-pointer rounded-[var(--radius-cell)] font-medium text-[var(--blue)] transition-colors outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-progress disabled:opacity-60"
        >
          {pending ? "Undoing…" : "Undo"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="pb-2.5 text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One match on the admin's board: hours, urgency and the due time, then
 * "Player vs Player · Team", then one line that says where it stands and who
 * has it. The whole card opens the match (`MatchDialog`) and lifts under the
 * pointer; its own controls (Assign, Send back, Mark checked, the menu) sit
 * above that and never open it.
 */
export function AdminLaneRow({
  row,
  lane,
  now,
  labellers = [],
  loads,
  onOpen,
  onNear,
  onChecked,
}: {
  row: AdminLabelBoardRow;
  lane: AdminLane;
  /** Epoch ms, read once on the server. */
  now: number;
  /** Who the Assign menu offers (`listLabellers`). */
  labellers?: readonly Labeller[];
  /** What each of them holds now (`labellerLoads`). */
  loads?: ReadonlyMap<string, LabellerLoad>;
  /** Opens the match. */
  onOpen: () => void;
  /** The pointer is on the card. */
  onNear?: () => void;
  /** Ran after Mark checked, so the board can offer Undo. */
  onChecked?: () => void;
}) {
  const router = useRouter();
  const players = `${row.player1Name} vs ${row.player2Name}`;
  const { state, detail } = adminCardWords(row, now);
  const toCheck = lane === "toCheck" && row.sessionId ? row.sessionId : null;
  const person: Person | null =
    row.labellerId && row.labellerName
      ? {
          id: row.labellerId,
          name: row.labellerName,
          photoUrl: row.labellerPhotoUrl,
        }
      : null;

  return (
    <div
      data-admin-label-row=""
      data-labels-job={row.jobId}
      className={cn(
        "flex flex-col rounded-[var(--radius-element)] bg-[var(--surface-card)] pb-2.5",
        CARD_RAISE,
      )}
    >
      <OpenCard label={`Open ${players}`} onOpen={onOpen} onNear={onNear} />
      <div className="flex flex-col px-3">
        <span className={cn(ROW_GRID, "h-[40px] w-full")}>
          <Hours seconds={row.videoSeconds} />
          <UrgencyMark level={row.urgency} />
          <span className="col-span-2 min-w-0 text-right">
            {toCheck && row.publishedAt ? (
              <span className="text-[12px] whitespace-nowrap text-[var(--ink-600)] tabular-nums">
                {agoText(row.publishedAt, now)} ·{" "}
                <PublishedTimeliness
                  publishedAt={row.publishedAt}
                  dueAt={row.dueAt}
                />
              </span>
            ) : (
              <DueText dueAt={row.dueAt} now={now} />
            )}
          </span>
        </span>
        <span className="flex w-full items-center justify-between gap-3">
          <span className="min-w-0 truncate text-[12px] text-[var(--ink-900)]">
            {players}{" "}
            <span className="text-[var(--ink-600)]">· {row.programName}</span>
          </span>
          <ChevronRight
            className="size-[13px] shrink-0 text-[var(--ink-300)] transition-colors duration-[var(--duration-hover)] ease-[var(--ease-out-expo)] group-hover:text-[var(--ink-700)] group-hover:duration-[var(--duration-enter)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </span>
      </div>

      {lane === "inProgress" && row.flags && "total" in row.flags ? (
        <div className="px-3 pt-2.5">
          <FlagBar resolved={row.flags.resolved} total={row.flags.total} />
        </div>
      ) : null}

      {toCheck ? (
        <div className="px-3 pt-2">
          <CheckActions
            sessionId={toCheck}
            players={players}
            labellerName={row.labellerName}
            onChecked={onChecked}
          >
            <span className="flex h-7 min-w-0 flex-1 items-center gap-1.5 text-[12px] text-[var(--ink-900)]">
              {person ? (
                <Face person={person} className="size-5 text-[8px]" />
              ) : null}
              <span className="truncate">{person?.name ?? "No labeller"}</span>
            </span>
          </CheckActions>
        </div>
      ) : (
        <div className="flex min-h-[28px] items-center gap-2 px-3 pt-2 text-[12px] text-[var(--ink-600)] tabular-nums">
          <span
            data-admin-label-progress=""
            className="min-w-0 flex-1 truncate"
          >
            <span className="font-medium text-[var(--ink-900)]">{state}</span>
            {detail ? <> · {detail}</> : null}
          </span>
          {row.removable ? <RemoveFromTodo row={row} /> : null}
          <span className="flex max-w-[60%] min-w-0 shrink-0 flex-col items-end">
            <AssignMenu
              key={`${row.sessionId}-${row.labellerId}`}
              sessionId={row.sessionId}
              jobId={row.jobId}
              frozen={false}
              initial={person}
              labellers={labellers}
              loads={loads}
              align="end"
              onAssigned={() => router.refresh()}
            />
          </span>
        </div>
      )}

      {row.sentBack ? (
        <p
          data-admin-label-note=""
          className="line-clamp-3 px-3 pt-1.5 text-[12px] leading-[1.5] text-[var(--ink-700)]"
        >
          {row.sentBack.note}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A To do card's menu, with the one thing in it: take the match back out of
 * the labellers' To do and into Not in To do. Only on a match an admin added
 * that nobody holds (`row.removable`); quiet until the card is hovered or
 * focused, like every row action.
 */
function RemoveFromTodo({ row }: { row: AdminLabelBoardRow }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const players = `${row.player1Name} vs ${row.player2Name}`;
  return (
    <ChromeTooltip label="More" hidden={open}>
      <span className="relative flex shrink-0">
        <FloatMenu
          open={open}
          onOpenChange={setOpen}
          label={`More for ${players}`}
          width={error ? 260 : 180}
          trigger={
            <button
              type="button"
              aria-label={`More for ${players}`}
              aria-haspopup="menu"
              aria-expanded={open}
              data-labels-more={row.jobId}
              className={cn(
                "relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-[var(--ink-700)] transition-[opacity,background-color] duration-200 outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-[var(--surface-subtle)] focus-visible:opacity-100 focus-visible:shadow-[var(--focus-ring)]",
                open ? "bg-[var(--surface-subtle)] opacity-100" : "opacity-0",
              )}
            >
              <MoreHorizontal
                className="size-3.5"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>
          }
        >
          <FloatMenuItem
            label={pending ? "Removing…" : "Remove from To do"}
            disabled={pending}
            onSelect={() => {
              setError(null);
              startTransition(async () => {
                const result = await removeFromLabelTodoAction(row.jobId).catch(
                  actionRejected,
                );
                if ("error" in result) setError(result.error);
              });
            }}
          />
          {error ? (
            <p
              role="alert"
              className="px-2.5 pb-1.5 text-[12px] text-[var(--danger)]"
            >
              {error}
            </p>
          ) : null}
        </FloatMenu>
      </span>
    </ChromeTooltip>
  );
}
