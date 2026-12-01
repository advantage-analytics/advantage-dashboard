"use client";

import { useState } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { SettingsCard } from "@/components/dashboard/settings/settings-card";
import { YouPill } from "@/components/ui/you-pill";
import type { ProgramUsage } from "@/lib/data/usage-server";
import type { MemberRole } from "@/lib/data/team-settings-server";
import {
  daysUntil,
  daysUntilReset,
  formatHoursLong,
  formatResetDate,
  hoursSeverity,
  usageFraction,
} from "@/lib/data/usage-format";
import { formatPilotEnd } from "@/lib/services/splitstep/config";
import { capitalize, cn } from "@/lib/utils";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

/**
 * The program's shared hours, as a summary — not the ledger.
 *
 * Settings › Usage keeps `ProgramUsageCard`: the month stepper and the full
 * per-person table, for the workspace you are switched into. This card is for
 * a program's own page, which may not be that workspace, and it answers one
 * question first: can we still send Saturday's match? So it leads with what is
 * LEFT and when it comes back, not `used / cap`, which makes the reader
 * subtract. The breakdown unfolds in place rather than linking to Usage —
 * that page is scoped to the active workspace, and a link from a program you
 * have not switched into would show a different program's numbers.
 *
 * Severity rides the fill: blue, amber from 80%, red at the cap, each with a
 * word beside the figure — never colour alone. The track is a light step of
 * the fill's own blue rather than neutral grey, so the state reads across the
 * whole bar. `pendingSeconds` is a SUBSET of the total (the ledger counts a
 * running job at its reservation), so the line says "includes", never adds.
 */
const FILL: Record<ReturnType<typeof hoursSeverity>, string> = {
  ok: "var(--blue)",
  low: "var(--viz-key)",
  spent: "var(--danger)",
};

/**
 * The bar itself — the track, the fill and the `meter` role that makes it
 * readable without eyes.
 *
 * Extracted so the admin console's `PilotUsageCard` draws this program's
 * hours with the same bar the program's own staff see, rather than a second
 * one that could drift a pixel or lose the ARIA. It takes the numbers and the
 * colour already decided rather than deciding them, because severity belongs
 * to the card that also prints the word beside the figure — a bar that went
 * amber on its own would be colour alone, which this system does not do.
 */
export function HoursMeter({
  usedSeconds,
  capSeconds,
  fraction,
  fill,
  label,
}: {
  usedSeconds: number;
  capSeconds: number;
  fraction: number;
  fill: string;
  label: string;
}) {
  return (
    <div
      className="h-1.5 overflow-hidden rounded-[3px]"
      style={{ background: "var(--blue-soft)" }}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={capSeconds}
      aria-valuenow={usedSeconds}
      aria-label={label}
    >
      <div
        className="h-1.5 rounded-[3px] transition-[width] duration-[var(--duration-enter)]"
        style={{ width: `${fraction * 100}%`, background: fill }}
      />
    </div>
  );
}

/** Severity → the fill's colour, so a card and its meter cannot disagree. */
export const HOURS_FILL = FILL;

export function ProgramHoursSummary({
  usage,
  pendingSeconds,
  roles,
  viewerId,
}: {
  usage: ProgramUsage;
  pendingSeconds: number;
  /** userId → role, so a breakdown row can say who spent it. */
  roles: ReadonlyMap<string, MemberRole>;
  viewerId: string;
}) {
  const [open, setOpen] = useState(false);

  const fraction = usageFraction(usage.usedSeconds, usage.capSeconds);
  const severity = hoursSeverity(fraction);
  const left = Math.max(0, usage.capSeconds - usage.usedSeconds);
  // The period the figures were read over: the allowance's own window (a
  // season, a pilot month), which `getProgramUsage()` names. Null means
  // nothing comes back — a team with no plan and no pilot.
  const resetDate =
    usage.resetsOn === undefined
      ? formatResetDate(usage.billingMonth)
      : usage.resetsOn;
  const days = usage.windowEnd
    ? daysUntil(usage.windowEnd)
    : daysUntilReset(usage.billingMonth);
  const matches = usage.lines.reduce(
    (total, line) => total + line.matchCount,
    0,
  );
  const people = usage.lines.length;
  const fill = FILL[severity];
  const figureColor = severity === "ok" ? "var(--ink-900)" : fill;

  return (
    <SettingsCard className="gap-3.5">
      <div className="flex items-baseline gap-2.5">
        <span className="text-[13px] font-medium text-[var(--ink-900)]">
          Program hours
        </span>
        <span className="flex-1" />
        {resetDate && (
          <span className="text-[11px] text-[var(--ink-600)]">
            Resets {resetDate} · in {days} {days === 1 ? "day" : "days"}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-baseline gap-2">
        {/* Proportional figures on purpose — `tabular-nums` loosens a
            standalone number at this size; it is for columns. */}
        <span className="text-title-lg" style={{ color: figureColor }}>
          {formatHoursLong(left)}
        </span>
        <span className="text-[12px] text-[var(--ink-600)]">
          left of {formatHoursLong(usage.capSeconds)}
        </span>
        {severity !== "ok" && (
          <span
            className="ml-1 flex items-center gap-1.5 text-[11px]"
            style={{ color: fill }}
          >
            <AlertTriangle
              className="size-3"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            {severity === "spent"
              ? resetDate
                ? `Spent — uploads pause until ${resetDate}`
                : "Spent"
              : "Running low"}
          </span>
        )}
      </div>

      <HoursMeter
        usedSeconds={usage.usedSeconds}
        capSeconds={usage.capSeconds}
        fraction={fraction}
        fill={fill}
        label="Program hours used this month"
      />

      <div className="flex items-center gap-2.5">
        <span className="text-[11px] text-[var(--ink-600)]">
          {formatHoursLong(usage.usedSeconds)} used · {matches}{" "}
          {matches === 1 ? "match" : "matches"} · {people}{" "}
          {people === 1 ? "person" : "people"}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className={`${TEXT_ACTION_CLASS} flex items-center gap-1`}
        >
          {open ? "Hide breakdown" : "Breakdown by person"}
          <ChevronRight
            className={cn(
              "size-[11px] transition-transform duration-[var(--duration-hover)]",
              open && "rotate-90",
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      </div>

      {open && (
        <HoursBreakdown
          usage={usage}
          pendingSeconds={pendingSeconds}
          roles={roles}
          viewerId={viewerId}
          period="this month"
          closing={`${HOURS_CLOSING_NOTE} · Pilot ends ${formatPilotEnd()}`}
        />
      )}
    </SettingsCard>
  );
}

/** The breakdown's closing sentence, which each hours card may extend. */
export const HOURS_CLOSING_NOTE =
  "Hours reserve at submit and reconcile on completion — a failed job gives them back. Players see their own line plus the team total.";

/**
 * The per-person breakdown a hours card unfolds in place: one row per person
 * with an 88px share bar, ordered as the ledger returned them, then the
 * in-flight total the meter already includes, then the closing note.
 *
 * Shared by this summary and the team page's Plan & hours card
 * (`PlanHoursCard`), which feeds it the season's window instead of a month's
 * — so `period` names the window the lines were read over.
 */
export function HoursBreakdown({
  usage,
  pendingSeconds,
  roles,
  viewerId,
  period,
  closing,
}: {
  usage: ProgramUsage;
  pendingSeconds: number;
  roles: ReadonlyMap<string, MemberRole>;
  viewerId: string;
  /** "this month" or "this season" — the empty line's own words. */
  period: string;
  closing: string;
}) {
  return (
    <div className="flex flex-col border-t border-[var(--border-hairline)] pt-1">
      {usage.lines.length === 0 ? (
        <p className="py-2 text-[12px] text-[var(--ink-600)]">
          No analysis hours used {period}.
        </p>
      ) : (
        usage.lines.map((line) => {
          const share =
            usage.usedSeconds > 0 ? line.usedSeconds / usage.usedSeconds : 0;
          const role = roles.get(line.userId);
          return (
            <div
              key={line.userId}
              className="flex items-center gap-3 border-b border-[var(--border-hairline)] py-2"
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-[12px] text-[var(--ink-900)]">
                  {line.name}
                </span>
                {role && (
                  <span className="text-[11px] text-[var(--ink-600)]">
                    {capitalize(role)}
                  </span>
                )}
                {line.userId === viewerId && <YouPill />}
              </span>
              <span className="text-[11px] text-[var(--ink-600)]">
                {line.matchCount} {line.matchCount === 1 ? "match" : "matches"}
              </span>
              <span
                aria-hidden="true"
                className="h-1 w-[88px] shrink-0 overflow-hidden rounded-[2px]"
                style={{ background: "var(--blue-soft)" }}
              >
                <span
                  className="block h-1 rounded-[2px]"
                  style={{
                    width: `${share * 100}%`,
                    background: "var(--blue)",
                  }}
                />
              </span>
              <span className="mono w-[56px] text-right text-[11px] text-[var(--ink-700)]">
                {formatHoursLong(line.usedSeconds)}
              </span>
            </div>
          );
        })
      )}

      {pendingSeconds > 0 && (
        <div className="flex items-center gap-3 py-[9px]">
          <span className="min-w-0 flex-1 text-[11px] text-[var(--ink-600)]">
            Includes {formatHoursLong(pendingSeconds)} reserved by jobs still
            running
          </span>
        </div>
      )}

      <span className="border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-[1.5] text-[var(--ink-600)]">
        {closing}
      </span>
    </div>
  );
}
