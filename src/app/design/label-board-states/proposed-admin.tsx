"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  UserPlus,
} from "lucide-react";
import { LabelsHeading } from "@/components/admin/labels/labels-board";
import { UrgencyMark } from "@/components/admin/labels/urgency-mark";
import {
  DueText,
  Hours,
  Lane,
  LaneEmpty,
  ROW_GRID,
  laneCount,
} from "@/components/label/label-board";
import {
  ChosenCheck,
  FloatMenu,
  FloatMenuDivider,
} from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { noWorkText } from "@/components/admin/labels-board/label-job-row";
import { agoText, labelPublishedText } from "@/lib/services/labels/queue";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { FACES } from "./faces";
import { NOW, ROWS, type StateRow } from "./fixture";

/** The proposed admin board: one state line and one next step on every card. */

type AdminCardLane = "todo" | "inProgress" | "toCheck";

const laneOf = (row: StateRow): AdminCardLane =>
  row.publishedAt ? "toCheck" : row.labellerId ? "inProgress" : "todo";

/** What is left, amber apart from grey: "3 to fix · 11 worth a look". */
export function leftText(
  open: { amber: number; grey: number },
  /** Only what must be fixed, where the state's own words need the room. */
  short = false,
): string {
  return [
    open.amber > 0 ? `${open.amber} to fix` : null,
    open.grey > 0 && !short ? `${open.grey} worth a look` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A card's state in words: the state first, then its detail. */
export function stateOf(row: StateRow): { state: string; detail: string } {
  const open = row.open;
  if (row.publishedAt) {
    return {
      state: "Published",
      detail: agoText(row.publishedAt, NOW),
    };
  }
  if (row.sentBack) {
    return {
      state: `Sent back ${agoText(row.sentBack.at, NOW)}`,
      detail: open ? leftText(open) : "",
    };
  }
  if (!row.labellerId) {
    return row.sessionId && open
      ? { state: "Started, nobody on it", detail: leftText(open, true) }
      : { state: "Not started", detail: "" };
  }
  const quiet = noWorkText(row.lastBeatAt, NOW);
  if (quiet) {
    return {
      state: quiet[0].toUpperCase() + quiet.slice(1),
      detail: open ? leftText(open, true) : "",
    };
  }
  if (!row.flags) {
    return {
      state: "Not opened yet",
      detail: row.assignedAt ? `assigned ${agoText(row.assignedAt, NOW)}` : "",
    };
  }
  if (open && open.amber === 0) {
    return { state: "Ready to publish", detail: leftText(open) };
  }
  return { state: open ? leftText(open) : "", detail: "" };
}

export function Bar({ resolved, total }: { resolved: number; total: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Flags resolved"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={resolved}
      className="h-1.5 overflow-hidden rounded-full bg-[var(--ink-200)]"
    >
      <div
        className="h-full rounded-full bg-[var(--blue)]"
        style={{ width: `${(resolved / total) * 100}%` }}
      />
    </div>
  );
}

const initialsOf = (name: string) =>
  name
    .split(" ")
    .map((part) => part[0])
    .join("");

function Face({
  id,
  name,
  className,
}: {
  id: string;
  name: string;
  className: string;
}) {
  return (
    <PersonAvatar
      initials={initialsOf(name)}
      photoUrl={FACES[id]}
      className={className}
    />
  );
}

/** Who the menu offers, whoever has the least on their plate first. */
const TEAM = [
  { id: "ana-duarte", name: "Ana Duarte", load: "Free" },
  { id: "kofi-mensah", name: "Kofi Mensah", load: "Free" },
  { id: "lena", name: "Lena Kovac", load: "1 match · no work in 3 days" },
  { id: "maya-rao", name: "Maya Rao", load: "2 matches · 2.20 h" },
  { id: "sam-ortiz", name: "Sam Ortiz", load: "2 matches · 2.28 h" },
];

const MENU_ROW =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 text-left hover:bg-[var(--surface-subtle)]";

/** The labeller on a card: a picture and a name, and the menu to change it. */
function PersonPill({
  person,
  open = false,
  fixed = false,
}: {
  person: { id: string; name: string } | null;
  /** Draw the menu open. */
  open?: boolean;
  /** Published: who did it, no longer a choice. */
  fixed?: boolean;
}) {
  if (person && fixed) {
    return (
      <span className="inline-flex h-7 min-w-0 items-center gap-1.5 text-[12px] text-[var(--ink-900)]">
        <Face
          id={person.id}
          name={person.name}
          className="size-5 text-[8px] ring-1 ring-[var(--border-hairline)]"
        />
        <span className="truncate">{person.name}</span>
      </span>
    );
  }
  return (
    <FloatMenu
      open={open}
      onOpenChange={() => {}}
      onOpenAutoFocus={(event) => event.preventDefault()}
      label="Assign to a labeller"
      width={272}
      trigger={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          className={cn(
            "relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-medium)] text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)]",
            person
              ? "bg-[var(--surface-subtle)] pr-2.5 pl-[3px]"
              : "bg-[var(--surface-card)] px-2.5",
            open && "bg-[var(--surface-subtle)]",
          )}
        >
          {person ? (
            <Face
              id={person.id}
              name={person.name}
              className="size-5 text-[8px]"
            />
          ) : (
            <UserPlus
              className="size-3.5 text-[var(--ink-700)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
          {person?.name ?? "Assign"}
          {person ? (
            <ChevronDown
              className="size-3 text-[var(--ink-500)]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          ) : null}
        </button>
      }
    >
      {TEAM.map(({ id, name, load }) => (
        <button
          key={id}
          type="button"
          role="menuitemradio"
          aria-checked={person?.id === id}
          className={cn(MENU_ROW, "h-[46px]")}
        >
          <Face
            id={id}
            name={name}
            className="size-7 border border-[var(--border-hairline)] text-[10px]"
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[12px] font-medium text-[var(--ink-900)]">
              {name}
            </span>
            <span className="truncate text-[11px] leading-[1.4] text-[var(--ink-600)] tabular-nums">
              {load}
            </span>
          </span>
          <ChosenCheck chosen={person?.id === id} />
        </button>
      ))}
      {person ? (
        <>
          <FloatMenuDivider />
          <button
            type="button"
            role="menuitem"
            className={cn(MENU_ROW, "h-8 text-[12px] text-[var(--ink-900)]")}
          >
            Move back to To do
          </button>
        </>
      ) : null}
    </FloatMenu>
  );
}

const personOf = (row: StateRow) =>
  row.labellerId && row.labellerName
    ? { id: row.labellerId, name: row.labellerName }
    : null;

/** The same shape as Assign, in the same corner of the card. */
/**
 * A card that opens something: all of it is the button, and all of it lifts.
 * A card that lifts always opens; one that does nothing stays flat.
 */
export const RAISE =
  "group relative transition-[transform,box-shadow] duration-200 ease-out hover:z-10 hover:shadow-[var(--shadow-card-emphasis)] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 motion-safe:active:duration-75";
/** Its match is open beside the board, so it stays lifted. */
export const RAISED =
  "z-10 shadow-[var(--shadow-card-emphasis)] motion-safe:-translate-y-0.5";

/** The button that covers a card. What else can be pressed sits above it. */
export function OpenCard({
  label,
  busy,
  expanded,
}: {
  label: string;
  busy?: boolean;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy}
      aria-expanded={expanded}
      disabled={busy}
      className="absolute inset-0 cursor-pointer rounded-[var(--radius-element)] disabled:cursor-default"
    />
  );
}

const PILL_ACTION =
  "relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full border border-[var(--border-medium)] bg-[var(--surface-card)] px-3 text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)] hover:bg-[var(--surface-subtle)]";

const QUIET_ACTION =
  "relative shrink-0 cursor-pointer whitespace-nowrap text-[12px] font-medium text-[var(--ink-700)] hover:text-[var(--ink-900)]";

export function AdminCard({
  row,
  hovered = false,
  opening = false,
  justChecked = false,
  assigning = false,
  selected = false,
  inside,
  beside,
}: {
  row: StateRow;
  /** Draw the hover state: the ⋯ that holds Remove from To do. */
  hovered?: boolean;
  /** The click has landed and the match is being prepared. */
  opening?: boolean;
  /** Just passed: stays a moment with Undo. */
  justChecked?: boolean;
  /** Draw the Assign menu open. */
  assigning?: boolean;
  /** Its match is open beside the board. */
  selected?: boolean;
  /** Opened in place: what the card shows once clicked, for its bar. */
  inside?: React.ReactNode;
  /** Opened in a small card next to it. */
  beside?: React.ReactNode;
}) {
  const lane = laneOf(row);
  const { state, detail } = stateOf(row);
  const published = row.publishedAt
    ? labelPublishedText(row.publishedAt, row.dueAt)
    : null;
  if (justChecked) {
    return (
      <div className="flex h-[44px] items-center gap-2 rounded-[var(--radius-element)] bg-[var(--surface-card)] px-3 text-[12px] text-[var(--ink-700)]">
        <Check
          className="size-3.5 text-[var(--success)]"
          strokeWidth={2}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">
          Checked {row.player1Name} vs {row.player2Name}
        </span>
        <button type="button" className="font-medium text-[var(--blue)]">
          Undo
        </button>
      </div>
    );
  }
  return (
    <div
      data-raise=""
      className={cn(
        "flex flex-col rounded-[var(--radius-element)] bg-[var(--surface-card)] pb-2.5",
        RAISE,
        (selected || hovered) && RAISED,
      )}
    >
      <OpenCard
        label={`Open ${row.player1Name} vs ${row.player2Name}`}
        busy={opening}
        expanded={inside || beside ? true : undefined}
      />
      <div className="flex flex-col px-3">
        <span className={cn(ROW_GRID, "h-[40px] w-full")}>
          <Hours seconds={row.videoSeconds} />
          <UrgencyMark level={row.urgency} />
          <span className="col-span-2 text-right">
            {published && row.publishedAt ? (
              <span className="text-[12px] whitespace-nowrap text-[var(--ink-600)] tabular-nums">
                {agoText(row.publishedAt, NOW)} ·{" "}
                <span
                  className={
                    published === "On time"
                      ? undefined
                      : "font-semibold text-[var(--ink-900)]"
                  }
                >
                  {published}
                </span>
              </span>
            ) : (
              <DueText dueAt={row.dueAt} now={NOW} />
            )}
          </span>
        </span>
        <span className="flex w-full items-center justify-between gap-3">
          <span className="min-w-0 truncate text-[12px] text-[var(--ink-900)]">
            {row.player1Name} vs {row.player2Name}{" "}
            <span className="text-[var(--ink-600)]">· {row.programName}</span>
          </span>
          {opening ? (
            <span className="shrink-0 text-[12px] text-[var(--ink-600)]">
              Opening…
            </span>
          ) : (
            <ChevronRight
              className={cn(
                "size-[13px] shrink-0 text-[var(--ink-300)] transition-[color,rotate] duration-200 group-hover:text-[var(--ink-700)]",
                inside && "rotate-90 text-[var(--ink-700)]",
              )}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
        </span>
      </div>

      {!inside && row.flags && "total" in row.flags ? (
        <div className="px-3 pt-2.5">
          <Bar resolved={row.flags.resolved} total={row.flags.total} />
        </div>
      ) : null}

      {lane === "toCheck" ? (
        <div className="flex items-center gap-3 px-3 pt-2 text-[12px]">
          <span className="flex min-w-0 flex-1">
            <PersonPill person={personOf(row)} fixed />
          </span>
          <button type="button" className={QUIET_ACTION}>
            Send back
          </button>
          <button type="button" className={PILL_ACTION}>
            Mark checked
          </button>
        </div>
      ) : (
        <div className="flex min-h-[28px] items-center gap-2 px-3 pt-2 text-[12px] text-[var(--ink-600)] tabular-nums">
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-[var(--ink-900)]">{state}</span>
            {detail ? <> · {detail}</> : null}
          </span>
          {hovered && row.removable ? (
            <button
              type="button"
              aria-label="More"
              className="relative flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-button)] bg-[var(--surface-subtle)] text-[var(--ink-700)]"
            >
              <MoreHorizontal
                className="size-3.5"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>
          ) : null}
          <PersonPill person={personOf(row)} open={assigning} />
        </div>
      )}

      {row.sentBack ? (
        <p className="line-clamp-3 px-3 pt-1.5 text-[12px] leading-[1.5] text-[var(--ink-700)]">
          {row.sentBack.note}
        </p>
      ) : null}
      {inside ? <div className="px-3 pt-3 pb-0.5">{inside}</div> : null}
      {beside ? (
        <div className="absolute top-0 left-[calc(100%+12px)] z-20 w-[352px] cursor-default rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-dropdown)]">
          {beside}
        </div>
      ) : null}
    </div>
  );
}

const LEDE =
  "2 published matches to check. 1 match is overdue with nobody on it. 1 has had no work in 3 days.";

export function ProposedAdminLanes({
  assigning,
  swap = {},
  open,
  inside,
  beside,
  scrolled = 0,
}: {
  /** The `jobId` of the card whose Assign menu is open. */
  assigning?: string;
  /** Rows to draw in place of the fixture's, by `jobId`. */
  swap?: Record<string, StateRow>;
  /** The `jobId` of the card whose match is open beside the board. */
  open?: string;
  /** What that card shows once opened: in place, or in a card next to it. */
  inside?: React.ReactNode;
  beside?: React.ReactNode;
  /** How far the lanes are scrolled sideways, in px. */
  scrolled?: number;
}) {
  const lanes = [
    { title: "To do", rows: [ROWS.overdue, ROWS.notStarted, ROWS.handedBack] },
    {
      title: "In progress",
      rows: [
        ROWS.quiet,
        ROWS.ready,
        ROWS.working,
        ROWS.notOpened,
        ROWS.sentBack,
      ],
    },
    { title: "Published, to check", rows: [ROWS.late, ROWS.published] },
  ];
  return (
    <>
      <LabelsHeading lede={<p className="text-body-sm mt-[9px]">{LEDE}</p>} />
      <div
        className="flex flex-wrap items-start gap-4"
        style={{ transform: `translateX(${-scrolled}px)` }}
      >
        {lanes.map(({ title, rows }, i) => (
          <Lane
            key={title}
            id={`proposed-admin-${i}`}
            title={title}
            count={laneCount(rows)}
          >
            <div className="flex flex-col gap-1">
              {rows.map((row) => (
                <AdminCard
                  key={row.jobId}
                  row={swap[row.jobId] ?? row}
                  assigning={row.jobId === assigning}
                  selected={row.jobId === open}
                  inside={row.jobId === open ? inside : undefined}
                  beside={row.jobId === open ? beside : undefined}
                />
              ))}
            </div>
            {i === 2 ? (
              <p className="px-3 pb-2 text-[12px] leading-[1.5] text-[var(--ink-600)]">
                Already live for the player. Yours skip this list.
              </p>
            ) : null}
          </Lane>
        ))}
      </div>
    </>
  );
}

/* ── Variation B: one list, grouped by who acts next ─────────────────────── */

const LIST_GRID =
  "grid grid-cols-[64px_100px_minmax(0,1.5fr)_minmax(0,1.2fr)_100px_200px] items-center gap-x-4";

function ListRow({ row, action }: { row: StateRow; action: React.ReactNode }) {
  const { state, detail } = stateOf(row);
  return (
    <div
      className={cn(
        LIST_GRID,
        "h-[52px] border-b border-[var(--border-hairline)] last:border-b-0",
      )}
    >
      <Hours seconds={row.videoSeconds} />
      <UrgencyMark level={row.urgency} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] text-[var(--ink-900)]">
          {row.player1Name} vs {row.player2Name}
        </span>
        <span className="truncate text-[12px] text-[var(--ink-600)]">
          {row.programName}
        </span>
      </span>
      <span className="truncate text-[12px] text-[var(--ink-600)] tabular-nums">
        <span className="font-medium text-[var(--ink-900)]">{state}</span>
        {row.publishedAt ? <> · {row.labellerName}</> : null}
        {detail ? <> · {detail}</> : null}
      </span>
      {row.publishedAt ? (
        <span className="text-[12px] text-[var(--ink-600)]">
          {labelPublishedText(row.publishedAt, row.dueAt)}
        </span>
      ) : (
        <DueText dueAt={row.dueAt} now={NOW} />
      )}
      <span className="flex justify-end">{action}</span>
    </div>
  );
}

export function ProposedAdminList() {
  const check = (
    <span className="flex items-center gap-3">
      <button type="button" className={QUIET_ACTION}>
        Send back
      </button>
      <button type="button" className={advButton("outline", "sm")}>
        Mark checked
      </button>
    </span>
  );
  const groups: { title: string; rows: StateRow[] }[] = [
    {
      title: "Waiting on you",
      rows: [ROWS.late, ROWS.published, ROWS.overdue, ROWS.quiet],
    },
    {
      title: "With a labeller",
      rows: [ROWS.ready, ROWS.working, ROWS.notOpened, ROWS.sentBack],
    },
    {
      title: "Waiting for a labeller",
      rows: [ROWS.notStarted, ROWS.handedBack],
    },
  ];
  return (
    <>
      <LabelsHeading lede={<p className="text-body-sm mt-[9px]">{LEDE}</p>} />
      <div className="flex flex-col gap-7">
        {groups.map(({ title, rows }) => (
          <section key={title} className="flex flex-col gap-2.5">
            <h2 className="flex items-baseline gap-2.5 text-[13px] font-semibold text-[var(--ink-900)]">
              {title}
              <span className="text-[12px] font-normal text-[var(--ink-600)] tabular-nums">
                {laneCount(rows)}
              </span>
            </h2>
            <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 shadow-[var(--shadow-card)]">
              {rows.map((row) => (
                <ListRow
                  key={row.jobId}
                  row={row}
                  action={
                    row.publishedAt ? (
                      check
                    ) : (
                      <PersonPill person={personOf(row)} />
                    )
                  }
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export function ProposedAdminEmpty() {
  return (
    <>
      <LabelsHeading
        lede={
          <p className="text-body-sm mt-[9px]">Nothing needs you right now.</p>
        }
      />
      <div className="flex flex-wrap items-start gap-4">
        {[
          ["To do", "Empty. Add a match from Not in To do below."],
          ["In progress", "Nobody is labelling a match."],
          ["Published, to check", "Everything published is checked."],
        ].map(([title, text], i) => (
          <Lane
            key={title}
            id={`proposed-empty-${i}`}
            title={title}
            count={laneCount([])}
          >
            <LaneEmpty>{text}</LaneEmpty>
          </Lane>
        ))}
      </div>
    </>
  );
}
