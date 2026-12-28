"use client";

import { useState, useTransition } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  SettingsCard,
  SettingsCardFootnote,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import { useRememberProgramUsageShape } from "@/components/dashboard/settings/plan-shape-memory";
import { SettingsIconButton } from "@/components/dashboard/settings/settings-button";
import { loadProgramUsage } from "@/components/dashboard/settings/usage-actions";
import type { ProgramUsage } from "@/lib/data/usage-server";
import {
  formatAnalysisTime,
  formatBillingMonth,
  shiftBillingMonth,
  usageFraction,
} from "@/lib/data/usage-format";
import { cn } from "@/lib/utils";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
import { teamLabel, type Workspace } from "@/lib/workspace/types";
import { actionRejectedWith } from "@/lib/ui/action-rejected";

/** A read, so "whether the change was saved" would mean nothing here. */
const LOAD_MONTH_ERROR = "Couldn't load that month. Try again.";

/**
 * The program's shared hours, one month at a time.
 *
 * Client only because of the month stepper. The first month is rendered on the
 * server and handed in, so the card is complete on first paint and the
 * transition only ever covers a month the person asked for.
 */
export function ProgramUsageCard({
  program,
  initial,
  currentMonth,
}: {
  /** The team workspace this ledger belongs to — name, squad and crest. */
  program: Pick<
    Workspace,
    "id" | "name" | "kind" | "mark" | "iconUrl" | "team"
  >;
  initial: ProgramUsage;
  /** The live month — the stepper will not walk past it. */
  currentMonth: string;
}) {
  // The month the page opens on, for the next visit's skeleton.
  useRememberProgramUsageShape(program.id, {
    lines: initial.lines.length,
    scouting: Math.round(initial.scoutingSeconds ?? 0) >= 60,
  });
  const [usage, setUsage] = useState(initial);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const step = (months: number) => {
    const month = shiftBillingMonth(usage.billingMonth, months);
    if (month > currentMonth) return;
    startTransition(async () => {
      // A rejection inside a transition is thrown to the error boundary, and
      // there is none below the root here: one month-step would swap the whole
      // app for the global error screen. The month on screen is still good, so
      // it stays, with the reason beside it.
      const next = await loadProgramUsage(program.id, month).catch(
        actionRejectedWith(LOAD_MONTH_ERROR),
      );
      if ("ok" in next) {
        setLoadError(next.error);
        return;
      }
      setLoadError(null);
      setUsage(next);
    });
  };

  const atCurrentMonth = usage.billingMonth >= currentMonth;
  const fraction = usageFraction(usage.usedSeconds, usage.capSeconds);
  const squad = teamLabel(program.team);
  // Under a minute would print as "0:00", so it draws as none.
  const scoutingSeconds = usage.scoutingSeconds ?? 0;
  const showScouting = Math.round(scoutingSeconds) >= 60;

  return (
    <SettingsCard className="gap-3">
      <SettingsCardTitle
        trailing={
          <div className="flex items-center gap-2.5">
            <SettingsIconButton
              label="Previous month"
              onClick={() => step(-1)}
              disabled={isPending}
            >
              <ChevronLeft className="size-3" strokeWidth={1.5} />
            </SettingsIconButton>
            <span
              className={cn(
                "mono min-w-[64px] text-center text-[11px] text-[var(--ink-700)] transition-opacity",
                isPending && "opacity-40",
              )}
            >
              {formatBillingMonth(usage.billingMonth)}
            </span>
            <SettingsIconButton
              label="Next month"
              onClick={() => step(1)}
              disabled={isPending || atCurrentMonth}
            >
              <ChevronRight className="size-3" strokeWidth={1.5} />
            </SettingsIconButton>
          </div>
        }
      >
        {/* The page is already "Usage", so the program itself is the title:
            crest, name, and the squad as a quiet qualifier. A square, never a
            circle — circles are for people. */}
        <span className="flex min-w-0 items-center gap-3">
          <WorkspaceMark
            workspace={program}
            className="size-8 rounded-[var(--radius-element)] text-[13px]"
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
              {program.name}
            </span>
            <span className="truncate text-[11px] font-normal text-[var(--ink-600)]">
              {squad ? `${squad} · Shared hours` : "Shared hours"}
            </span>
          </span>
        </span>
      </SettingsCardTitle>

      {loadError && (
        <p role="alert" className="text-[12px] text-[var(--danger)]">
          {loadError}
        </p>
      )}

      <div className="flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-[var(--ink-100)]">
          <div
            className="h-1.5 rounded-[3px] bg-[var(--blue)] transition-[width] duration-[var(--duration-enter)]"
            style={{ width: `${fraction * 100}%` }}
          />
        </div>
        <span className="mono text-[11px] text-[var(--ink-700)]">
          {formatAnalysisTime(usage.usedSeconds)} /{" "}
          {formatAnalysisTime(usage.capSeconds)}
        </span>
      </div>

      {/* Part of the total above, never added to it. 6px under the meter,
          inside the card's 12px gap. */}
      {showScouting && (
        <p className="tabular -mt-1.5 text-right text-[11px] text-[var(--ink-600)]">
          Scouting film · {formatAnalysisTime(scoutingSeconds)} of{" "}
          {formatAnalysisTime(usage.usedSeconds)}
        </p>
      )}

      <div className="mt-0.5 flex flex-col">
        {usage.lines.length === 0 ? (
          <p className="py-2 text-[12px] text-[var(--ink-600)]">
            No analysis hours used this month.
          </p>
        ) : (
          usage.lines.map((line) => (
            <div
              key={line.userId}
              className="flex items-center border-b border-[var(--border-hairline)] py-2 last:border-b-0"
            >
              <span className="text-[12px] text-[var(--ink-900)]">
                {line.name}
              </span>
              <span className="ml-2 text-[11px] text-[var(--ink-600)]">
                {line.matchCount} {line.matchCount === 1 ? "match" : "matches"}
              </span>
              <span className="mono ml-auto text-[11px] text-[var(--ink-700)]">
                {formatAnalysisTime(line.usedSeconds)}
              </span>
            </div>
          ))
        )}
      </div>

      <SettingsCardFootnote>
        Hours reserve at submit and reconcile on completion; failed jobs give
        hours back. Players see their own line plus the team total.
      </SettingsCardFootnote>
    </SettingsCard>
  );
}
