"use client";

import { useState } from "react";
import { ChevronRight, Clock, TriangleAlert } from "lucide-react";
import {
  SettingsCard,
  SettingsCardFootnote,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import { TwoBucketMeter } from "@/components/dashboard/credits/two-bucket-meter";
import {
  HOURS_CLOSING_NOTE,
  HoursBreakdown,
} from "@/components/dashboard/settings/teams/program-hours-summary";
import { CollegePlansDialog } from "@/components/dashboard/billing/college-plans-dialog";
import { OutArrow } from "@/components/ui/out-arrow";
import { walkthroughUrl } from "@/lib/billing/college-plans-view";
import type { PlanHoursView } from "@/lib/billing/plan-copy";
import type { MemberRole } from "@/lib/data/team-settings-server";
import type { ProgramUsage } from "@/lib/data/usage-server";
import { SUPPORT_EMAIL } from "@/lib/constants";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { TEXT_ACTION_CLASS, TEXT_LINK_CLASS } from "@/lib/ui/text-action";

/**
 * Plan & hours — the first card on a team's own page from January 1, 2027,
 * where `ProgramHoursSummary`'s monthly view sat.
 *
 * Three states, decided by `planHoursView()` from the allowance resolver: a
 * season plan shows the season and its dates, never a month; a pilot its end
 * date and this month's hours; a team with neither says so and shows its
 * staff the plans, which are set up on a call (a player is told who to ask). It does not repeat what the page
 * already says — seats are on Members, and every college plan is Verified.
 *
 * The breakdown is the summary's own (`HoursBreakdown`), collapsed, fed the
 * same usage the meter reads — the season's window for a season.
 */
export function PlanHoursCard({
  view,
  usage,
  pendingSeconds,
  roles,
  viewerId,
  canManage,
  notice,
}: {
  view: PlanHoursView;
  usage: ProgramUsage;
  pendingSeconds: number;
  /** userId → role, so a breakdown row can say who spent it. */
  roles: ReadonlyMap<string, MemberRole>;
  viewerId: string;
  /** Owner, coach or staff: who can set the team's plan up. */
  canManage: boolean;
  /** One line under the meter: 80% used, or none left. */
  notice?: { tone: "low" | "spent"; text: string } | null;
}) {
  const [open, setOpen] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);

  if (view.kind === "none") {
    return (
      <SettingsCard className="gap-3 bg-[var(--surface-card)]">
        <SettingsCardTitle
          trailing={
            <span className="text-[11px] text-[var(--ink-600)]">
              {view.trailing}
            </span>
          }
        >
          Plan &amp; hours
        </SettingsCardTitle>
        <div className="flex flex-col gap-1">
          <p className="text-title text-[var(--ink-900)]">{view.title}</p>
          <p className="max-w-[46ch] text-[12px] leading-[1.6] text-pretty text-[var(--ink-600)]">
            {canManage ? view.staffLine : view.playerLine}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setPlansOpen(true)}
              className={advButton("primary", "sm")}
            >
              See plans
            </button>
            <span className="text-[12px] text-[var(--ink-600)]">
              or{" "}
              <a
                href={walkthroughUrl()}
                target="_blank"
                rel="noreferrer"
                className={TEXT_LINK_CLASS}
              >
                book a call
                <OutArrow />
              </a>
            </span>
            <CollegePlansDialog open={plansOpen} onOpenChange={setPlansOpen} />
          </div>
        )}
      </SettingsCard>
    );
  }

  return (
    <SettingsCard className="gap-3 bg-[var(--surface-card)]">
      <SettingsCardTitle
        trailing={
          <span className="mono text-[11px] text-[var(--ink-700)]">
            {view.trailing}
          </span>
        }
      >
        Plan &amp; hours
      </SettingsCardTitle>
      <div className="flex flex-wrap items-baseline gap-2">
        {/* Proportional figures on purpose — `tabular-nums` loosens a
            standalone number at this size; it is for columns. */}
        <span className="text-title-lg text-[var(--ink-900)]">
          {view.figure}
        </span>
        <span className="text-[12px] text-[var(--ink-600)]">{view.sub}</span>
      </div>
      <TwoBucketMeter balance={view.balance} />
      {notice ? (
        <p
          role="status"
          className={cn(
            "flex items-center gap-2 text-[12px]",
            notice.tone === "low"
              ? "text-[var(--warning-text)]"
              : "text-[var(--danger)]",
          )}
        >
          {notice.tone === "low" ? (
            <Clock
              className="size-[13px] shrink-0"
              strokeWidth={1.5}
              aria-hidden
            />
          ) : (
            <TriangleAlert
              className="size-[13px] shrink-0"
              strokeWidth={1.5}
              aria-hidden
            />
          )}
          {notice.text}
        </p>
      ) : null}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`${TEXT_ACTION_CLASS} inline-flex items-center gap-1 self-start`}
      >
        {open ? "Hide breakdown" : "Breakdown by person"}
        <ChevronRight
          className={cn(
            "size-3 transition-transform duration-[var(--duration-hover)]",
            open && "rotate-90",
          )}
          strokeWidth={1.75}
          aria-hidden
        />
      </button>
      {open && (
        <HoursBreakdown
          usage={usage}
          pendingSeconds={pendingSeconds}
          roles={roles}
          viewerId={viewerId}
          period={view.period}
          closing={HOURS_CLOSING_NOTE}
        />
      )}
      <SettingsCardFootnote>
        {view.footnoteLead}
        <a href={`mailto:${SUPPORT_EMAIL}`} className={TEXT_LINK_CLASS}>
          {SUPPORT_EMAIL}
        </a>
        .
      </SettingsCardFootnote>
    </SettingsCard>
  );
}
