"use client";

import { useState } from "react";
import {
  CirclePlay,
  CircleStop,
  Clock,
  CloudOff,
  MoreHorizontal,
  Pencil,
  School,
  StickyNote,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import { shortDay } from "@/lib/billing/plan-copy";
import {
  daysPastFree,
  hoursInJanuary,
  pilotTeamName,
  schoolPilotStatus,
  schoolPilotStatusLabel,
  sortSchoolPilots,
  type SchoolPilotRow,
  type SchoolPilotStatus,
} from "@/lib/data/school-pilots-view";
import { HOURS_FILL } from "@/components/dashboard/settings/teams/program-hours-summary";
import {
  formatHoursShort,
  hoursSeverity,
  usageFraction,
} from "@/lib/data/usage-format";
import { cn } from "@/lib/utils";

/**
 * Admin › Pilots › Schools: one row per school on a pilot, what needs
 * attention first (`sortSchoolPilots`). The row's writes, Edit pilot and End
 * pilot, sit in its `⋯` (table law 5), as they do on the players' list.
 *
 * A school's January hours sit beside "This month" until January, and only when
 * they change. A free-until date the pilot runs past is amber, with the days in
 * its tooltip.
 */

const COL = {
  school: "min-w-0 flex-1",
  month: "w-[168px] shrink-0",
  upload: "w-[92px] shrink-0",
  ends: "w-[84px] shrink-0",
  free: "w-[104px] shrink-0",
  status: "w-[162px] shrink-0",
  action: "w-[28px] shrink-0",
} as const;

const ROW = "flex items-center gap-3.5";
const CELL = "text-[12px] whitespace-nowrap tabular-nums text-[var(--ink-700)]";
const MENU_ICON = "size-[13px] shrink-0 text-[var(--ink-400)]";
const DESTRUCTIVE_ROW =
  "group hover:[&>span:last-child>span:first-child]:text-[var(--danger)] focus-visible:[&>span:last-child>span:first-child]:text-[var(--danger)]";

const STATUS_ICON: Record<
  SchoolPilotStatus,
  { icon: LucideIcon; color: string }
> = {
  ending: { icon: Clock, color: "var(--viz-key)" },
  quiet: { icon: CloudOff, color: "var(--ink-500)" },
  active: { icon: CirclePlay, color: "var(--viz-good)" },
  ended: { icon: CircleStop, color: "var(--ink-500)" },
};

const TABLE_CARD =
  "overflow-x-auto rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";
const TABLE_INNER = "min-w-[860px] px-6 pt-0.5 pb-1.5";

const COLUMNS = [
  { label: "School", col: COL.school },
  { label: "This month", col: COL.month },
  { label: "Last upload", col: COL.upload },
  { label: "Last day", col: COL.ends },
  { label: "Free until", col: COL.free },
  { label: "Status", col: COL.status },
];

function SchoolsHeaderRow() {
  return (
    <div
      className={cn(
        ROW,
        "border-b border-[var(--border-hairline)] pt-3.5 pb-2.5",
      )}
    >
      {COLUMNS.map((column) => (
        <span key={column.label} className={cn(column.col, "eyebrow-sm")}>
          {column.label}
        </span>
      ))}
      <span className={COL.action} aria-hidden />
    </div>
  );
}

export function SchoolPilotsTable({
  rows,
  today,
  onEdit,
  onEnd,
  className,
}: {
  rows: readonly SchoolPilotRow[];
  /** `YYYY-MM-DD`, UTC. */
  today: string;
  onEdit: (row: SchoolPilotRow) => void;
  onEnd: (row: SchoolPilotRow) => void;
  className?: string;
}) {
  return (
    <div className={cn(TABLE_CARD, className)}>
      <div className={TABLE_INNER}>
        <SchoolsHeaderRow />
        {rows.length === 0 ? (
          <TableEmptyBody icon={School} title="No school pilots yet" />
        ) : (
          sortSchoolPilots(rows, today).map((row) => (
            <SchoolRow
              key={row.programId}
              row={row}
              today={today}
              onEdit={() => onEdit(row)}
              onEnd={() => onEnd(row)}
            />
          ))
        )}
      </div>
    </div>
  );
}

/** The table while the page loads: its real header over rows of bars. */
export function SchoolPilotsTableSkeleton({
  rows = 6,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn(TABLE_CARD, className)}>
      <div className={TABLE_INNER}>
        <SchoolsHeaderRow />
        <PendingRegion label="school pilots">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className={cn(ROW, "h-[56px]")}>
              <span className={cn(COL.school, "flex items-center gap-3")}>
                <PendingBar className="size-8 shrink-0 rounded-full" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <PendingBar className="h-3 w-40" />
                  <PendingBar className="h-2.5 w-14" />
                </span>
              </span>
              <span className={cn(COL.month, "flex flex-col gap-1.5")}>
                <PendingBar className="h-3 w-24" />
                <PendingBar className="h-[3px] w-full" />
              </span>
              <span className={COL.upload}>
                <PendingBar className="h-3 w-12" />
              </span>
              <span className={COL.ends}>
                <PendingBar className="h-3 w-12" />
              </span>
              <span className={COL.free}>
                <PendingBar className="h-3 w-12" />
              </span>
              <span className={COL.status}>
                <PendingBar className="h-3 w-20" />
              </span>
              <span className={COL.action} />
            </div>
          ))}
        </PendingRegion>
      </div>
    </div>
  );
}

function SchoolRow({
  row,
  today,
  onEdit,
  onEnd,
}: {
  row: SchoolPilotRow;
  today: string;
  onEdit: () => void;
  onEnd: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const status = schoolPilotStatus(row, today);
  const { icon: StatusIcon, color } = STATUS_ICON[status];
  const past = status === "ended" ? 0 : daysPastFree(row.endsOn, row.freeUntil);
  const pastLabel = `The pilot runs ${past} ${past === 1 ? "day" : "days"} past this`;

  return (
    <div
      className={cn(
        ROW,
        "group/row -mx-4 h-[56px] rounded-[var(--radius-element)] px-4",
        "transition-colors duration-200 focus-within:bg-[var(--surface-muted)] hover:bg-[var(--surface-muted)]",
      )}
    >
      <span className={cn(COL.school, "flex items-center gap-3")}>
        <ProgramCrest name={row.schoolName} crestUrl={row.crestUrl} size={32} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
              {row.schoolName}
            </span>
            {row.note ? (
              <ChromeTooltip label={row.note}>
                <span
                  tabIndex={0}
                  className="flex shrink-0 rounded-[4px] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                >
                  <StickyNote
                    className="size-3 text-[var(--ink-500)]"
                    strokeWidth={1.5}
                    aria-hidden
                  />
                  <span className="sr-only">Private note: {row.note}</span>
                </span>
              </ChromeTooltip>
            ) : null}
          </span>
          <span className="truncate text-[11px] text-[var(--ink-600)]">
            {row.squad}
          </span>
        </span>
      </span>

      <span className={COL.month}>
        <MonthMeter
          usedSeconds={row.usedSeconds}
          capSeconds={row.capSeconds}
          next={hoursInJanuary(row, today)}
        />
      </span>

      <span className={cn(COL.upload, CELL)}>
        {row.lastUploadOn === null
          ? "Never"
          : row.lastUploadOn === today
            ? "Today"
            : shortDay(row.lastUploadOn)}
      </span>

      <span className={cn(COL.ends, CELL)}>{shortDay(row.endsOn)}</span>

      <span className={cn(COL.free, CELL)}>
        {row.freeUntil === null ? (
          <>
            <span aria-hidden className="text-[var(--ink-400)]">
              —
            </span>
            <span className="sr-only">Not set</span>
          </>
        ) : past > 0 ? (
          <ChromeTooltip label={pastLabel}>
            <span
              tabIndex={0}
              className="inline-flex items-center gap-1.5 rounded-[4px] text-[var(--warning-text)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
            >
              {shortDay(row.freeUntil)}
              <TriangleAlert
                className="size-3 shrink-0"
                strokeWidth={1.5}
                aria-hidden
              />
              <span className="sr-only">{pastLabel}</span>
            </span>
          </ChromeTooltip>
        ) : (
          shortDay(row.freeUntil)
        )}
      </span>

      <span className={cn(COL.status, CELL, "flex items-center gap-2")}>
        <StatusIcon
          className="size-3.5 shrink-0"
          style={{ color }}
          strokeWidth={1.5}
          aria-hidden
        />
        {schoolPilotStatusLabel(row, today)}
      </span>

      <span
        className={cn(
          COL.action,
          "flex justify-end opacity-0 transition-opacity duration-200 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
          menuOpen && "opacity-100",
        )}
      >
        <ChromeTooltip label="Pilot actions" hidden={menuOpen}>
          <span className="inline-flex">
            <FloatMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              width={200}
              align="end"
              label={`Actions for ${pilotTeamName(row)}`}
              trigger={
                <button
                  type="button"
                  aria-label={`Actions for ${pilotTeamName(row)}`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                >
                  <MoreHorizontal
                    className="size-3.5"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                </button>
              }
            >
              <FloatMenuItem
                label="Edit pilot…"
                icon={
                  <Pencil className={MENU_ICON} strokeWidth={1.5} aria-hidden />
                }
                onSelect={() => {
                  setMenuOpen(false);
                  onEdit();
                }}
              />
              {status !== "ended" ? (
                <FloatMenuItem
                  label="End pilot…"
                  icon={
                    <CircleStop
                      className={cn(
                        MENU_ICON,
                        "group-hover:text-[var(--danger)] group-focus-visible:text-[var(--danger)]",
                      )}
                      strokeWidth={1.5}
                      aria-hidden
                    />
                  }
                  className={DESTRUCTIVE_ROW}
                  onSelect={() => {
                    setMenuOpen(false);
                    onEnd();
                  }}
                />
              ) : null}
            </FloatMenu>
          </span>
        </ChromeTooltip>
      </span>
    </div>
  );
}

/** "5.7 of 75 h" over the 3px meter, amber from 80% and red once it is gone. */
function MonthMeter({
  usedSeconds,
  capSeconds,
  next,
}: {
  usedSeconds: number;
  capSeconds: number;
  /** The hours a month from January, when they change. */
  next: number | null;
}) {
  // An ended pilot has no hours this month, so there is no "of" to draw.
  if (capSeconds <= 0) {
    return <span className={CELL}>{formatHoursShort(usedSeconds)} h</span>;
  }
  const fraction = usageFraction(usedSeconds, capSeconds);
  const fill = HOURS_FILL[hoursSeverity(fraction)];
  return (
    <span className="flex flex-col gap-1.5">
      <span className={cn(CELL, "flex justify-between gap-3")}>
        <span>
          {formatHoursShort(usedSeconds)} of {formatHoursShort(capSeconds)} h
        </span>
        {next !== null ? (
          <span className="text-[var(--ink-600)]">{next} h in Jan</span>
        ) : null}
      </span>
      <span
        aria-hidden
        className="block h-[3px] overflow-hidden rounded-full bg-[var(--blue-soft)]"
      >
        <span
          className="block h-full rounded-full"
          style={{ width: `${fraction * 100}%`, background: fill }}
        />
      </span>
    </span>
  );
}
