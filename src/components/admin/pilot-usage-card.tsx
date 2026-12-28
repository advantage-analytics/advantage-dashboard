"use client";

import { useState } from "react";
import {
  SettingsCard,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import {
  HOURS_FILL,
  HoursMeter,
} from "@/components/dashboard/settings/teams/program-hours-summary";
import {
  ConfirmAside,
  ConfirmDialog,
  ConfirmProse,
  Em,
} from "@/components/ui/confirm-dialog";
import {
  formatHoursShort,
  formatResetDate,
  hoursSeverity,
  monthName,
  secondsLeft,
  usageFraction,
} from "@/lib/data/usage-format";
import { shortDate } from "@/lib/data/match-utils";
import {
  EditSchoolPilot,
  EndSchoolPilot,
  StartSchoolPilot,
  useWrite,
} from "@/components/admin/pilots/school-pilot-writes";
import { adminRevokePilotPool } from "@/lib/services/programs/admin-team-actions";
import { shortDayYear } from "@/lib/billing/plan-copy";
import { PLANS_BEGIN } from "@/lib/billing/plans";
import { utcToday } from "@/lib/data/match-day";
import { daysBetween } from "@/lib/data/school-pilots-view";
import { pilotIsRunning } from "@/lib/services/splitstep/allowance";
import { getMonthlyCapSeconds } from "@/lib/services/splitstep/config";
import { advButton } from "@/lib/ui/adv-button";
import type { AdminTeamPilot } from "@/lib/data/admin-team-server";
import type { ProgramUsage } from "@/lib/data/usage-server";
import type { ProgramOrgType } from "@/lib/workspace/types";

/**
 * This program's pilot, and the month of analysis hours it pays for.
 *
 * One card answering the two questions an admin opens this rail for: how much
 * of the pool is gone, and how long the free window has left. The bar is
 * `ProgramHoursSummary`'s own `HoursMeter`, not a second one, so a program's
 * staff and the console cannot draw the same month a pixel apart. What it does
 * not carry is the breakdown-by-person disclosure — the Usage card below it
 * owns that, and a card that opened a per-athlete ledger in passing would be
 * the console reading further into a team than the job needs.
 *
 * **The pilot is a per-program fact now, not a constant.** Every date here
 * comes from `data.pilot` — T1's four `programs.pilot_*` columns — and never
 * from the old site-wide `PILOT_ENDS_AT`: printing that beside a program whose
 * row says something else would state a date the database does not hold.
 * Starting, editing and ending it are Admin › Pilots › Schools' own dialogs.
 *
 * Severity rides the fill exactly as it does on the staff-facing card — blue,
 * amber from 80%, red at the cap — with a word beside the figure, never colour
 * alone.
 */
export function PilotUsageCard({
  programId,
  programName,
  squad,
  usage,
  pilot,
  orgType,
  pilotEligible,
  teamPool,
  plansBegun = false,
}: {
  programId: string;
  /** Named in the dialogs, so each question has an object. */
  programName: string;
  /** "Men's", or empty when the program never said. */
  squad: string;
  usage: ProgramUsage;
  pilot: AdminTeamPilot;
  /**
   * `programs.org_type`. Before `PLANS_BEGIN` a college draws the program pool
   * from it alone, which Revoke's dialog says.
   */
  orgType: ProgramOrgType | null;
  /** `programs.pilot_eligible` — whether an admin already granted the pool. */
  pilotEligible: boolean;
  /**
   * True when the team draws the program pool (`quotaTierFor` → `"program"`),
   * false when it shares the individual figure. Decided on the server: the
   * quota module is not a client import.
   */
  teamPool: boolean;
  /**
   * `plansHaveBegun()`, decided on the server. From then a team draws the
   * pool only while its own pilot is running, so the header says whether it
   * is.
   */
  plansBegun?: boolean;
}) {
  const [dialog, setDialog] = useState<"edit" | "start" | "end" | null>(null);
  const closeDialog = () => setDialog(null);
  // Computed once per render: `endsValue` and the dialogs both want "today",
  // and a second read could land on the other side of midnight UTC.
  const today = utcToday();

  const fraction = usageFraction(usage.usedSeconds, usage.capSeconds);
  const severity = hoursSeverity(fraction);
  const fill = HOURS_FILL[severity];
  const left = secondsLeft(usage.usedSeconds, usage.capSeconds);

  const ended = pilot.endedAt !== null;
  // A program that never had a pilot: no end date, never approved, never
  // ended by hand (an unclaimed program, a custom org).
  const noPilot = !pilot.endsOn && !pilot.approvedAt && !ended;
  // An admin put the team on a pilot; it always has a last day then.
  const onPilot = pilotEligible && pilot.endsOn !== null;
  // Whether the pilot is drawing hours today, by the program's own dates —
  // the same test the allowance resolver applies from January 1, 2027.
  const running = pilotIsRunning(
    {
      pilotEligible,
      pilotEndsOn: pilot.endsOn,
      pilotEndedAt: pilot.endedAt,
    },
    new Date(`${today}T00:00:00Z`),
  );

  return (
    <SettingsCard className="gap-0 bg-[var(--surface-card)] py-6">
      <SettingsCardTitle
        trailing={
          <span className="text-[11px] text-[var(--ink-500)]">
            {pilot.endsOn
              ? plansBegun && !running
                ? `Not running · ${shortDayYear(pilot.endsOn)}`
                : `Through ${shortDayYear(pilot.endsOn)}`
              : noPilot
                ? "No pilot"
                : "No end date set"}
          </span>
        }
      >
        Pilot
      </SettingsCardTitle>

      {/* The month, as one sentence: what has gone, out of what, when. */}
      <div className="mt-1 flex flex-wrap items-baseline gap-2">
        <span className="text-title-lg tabular-nums">
          {formatHoursShort(usage.usedSeconds)} h
        </span>
        <span className="text-[11px] text-[var(--ink-500)]">
          of {formatHoursShort(usage.capSeconds)} h used in{" "}
          {monthName(usage.billingMonth)}
        </span>
      </div>

      <div className="mt-3.5">
        <HoursMeter
          usedSeconds={usage.usedSeconds}
          capSeconds={usage.capSeconds}
          fraction={fraction}
          fill={fill}
          label="Analysis time used this month"
        />
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-3">
        <span className="flex items-baseline gap-1.5 text-[11px] tabular-nums">
          <span className="text-[var(--ink-500)]">
            {formatHoursShort(left)} h left
          </span>
          {/* The severity word. The fill already says it in colour; this is
              the half a reader without colour gets. */}
          {severity !== "ok" && (
            <span style={{ color: fill }}>
              {severity === "spent" ? "Spent" : "Running low"}
            </span>
          )}
        </span>
        <span className="text-[11px] text-[var(--ink-500)]">
          Resets {formatResetDate(usage.billingMonth)}
        </span>
      </div>

      <dl className="mt-4 flex flex-col">
        <Kv
          label="Team pool"
          value={`${formatHoursShort(usage.capSeconds)} h every month`}
        />
        {/* Only where the team draws its own pool. On the individual figure
            the whole team shares one allowance (`quotaTierFor`), so a
            per-member row would contradict the Usage card beside it. Even on
            the program pool there is NO per-member cap on team uploads: the
            figure here is each member's own PERSONAL workspace allowance,
            which never touches this team — the label says "outside this
            team" because "2 h per member" read as a cap on the roster. The
            figure is the tier's own, never a literal 2 beside a cap that
            moves. */}
        {teamPool && (
          <Kv
            label="Members' own workspaces"
            value={`${formatHoursShort(getMonthlyCapSeconds("individual"))} h each, outside this team`}
          />
        )}
        <Kv label="Ends" value={endsValue(pilot, today)} />
        <Kv label="Approved" value={approvedValue(pilot)} />
      </dl>

      {/* One row to change the pilot, and Revoke on its own below: at the
          rail's width three labels would wrap. A team that is not on a pilot
          has only one thing to do, which is start one. */}
      <div className="mt-5 flex items-center gap-2">
        {onPilot ? (
          <>
            <button
              type="button"
              className={`${advButton("outline", "sm")} grow`}
              onClick={() => setDialog("edit")}
            >
              Edit pilot
            </button>
            {running && (
              <button
                type="button"
                className={`${advButton("danger", "sm")} grow`}
                onClick={() => setDialog("end")}
              >
                End pilot
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className={`${advButton("primary", "sm")} grow`}
            onClick={() => setDialog("start")}
          >
            Start a pilot
          </button>
        )}
      </div>
      {onPilot && (
        <div className="mt-2 flex">
          <RevokePool
            programId={programId}
            programName={programName}
            college={orgType === "college"}
            plansBegun={plansBegun}
          />
        </div>
      )}

      {dialog === "edit" && pilot.endsOn ? (
        <EditSchoolPilot
          row={{
            programId,
            schoolName: programName,
            squad,
            usedSeconds: usage.usedSeconds,
            pilotHours: pilot.monthlyHours,
            endsOn: pilot.endsOn,
            freeUntil: pilot.freeUntil,
            note: pilot.note,
          }}
          today={today}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === "start" ? (
        <StartSchoolPilot
          school={{ programId, schoolName: programName, squad, onPilot: false }}
          today={today}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === "end" ? (
        <EndSchoolPilot
          programId={programId}
          schoolName={programName}
          today={today}
          onClose={closeDialog}
        />
      ) : null}
    </SettingsCard>
  );
}

/** One fact line — label left at ink-500, value right at ink-900. */
export function Kv({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4 py-1.5">
      <dt className="text-[12px] text-[var(--ink-500)]">{label}</dt>
      <dd className="text-[12px] text-[var(--ink-900)] tabular-nums">
        {value}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/**
 * The `Ends` row.
 *
 * Three states, because three things can be true of a free window: it is
 * running (how long), an admin stopped it by hand (`pilot_ended_at`), or it
 * simply ran out on its own — which is the migration's own word for the null
 * `pilot_ended_at` case, not a coinage.
 */
function endsValue(pilot: AdminTeamPilot, today: string): string {
  if (!pilot.endsOn) {
    return pilot.endedAt ? `Ended ${shortDate(pilot.endedAt)}` : "—";
  }
  const date = shortDayYear(pilot.endsOn);
  if (pilot.endedAt) return `${date} · Ended ${shortDate(pilot.endedAt)}`;
  // `endsOn` is the last free day, inclusive: ending today is one day left.
  const days = daysBetween(today, pilot.endsOn) + 1;
  if (days <= 0) return `${date} · Ran out`;
  return `${date} · ${days} ${days === 1 ? "day" : "days"} left`;
}

/**
 * The `Approved` row — `Sep 2 by Avery Lin`, or `by you` for the admin reading.
 *
 * `—` when either half is missing. A date with nobody's name against it is not
 * an approval anybody can follow up on, and the backfill leaves both null
 * together for a program activated without a reviewed claim (T1).
 */
function approvedValue(pilot: AdminTeamPilot): string {
  const who = pilot.approvedByIsViewer ? "you" : pilot.approvedByName;
  if (!pilot.approvedAt || !who) return "—";
  return `${shortDate(pilot.approvedAt)} by ${who}`;
}

/**
 * Take a team off the pilot's program pool: `adminRevokePilotPool`. Putting one
 * on is Start a pilot, which asks for the hours and the last day.
 *
 * Danger tone: it takes spend away from a team mid-month, and the dialog says
 * the dates stay so nobody reads it as ending the pilot.
 */
function RevokePool({
  programId,
  programName,
  college,
  plansBegun,
}: {
  programId: string;
  programName: string;
  /** `org_type = 'college'`: draws the pool from its org type until plans begin. */
  college: boolean;
  plansBegun: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { pending, problem, run, clearProblem } = useWrite(() =>
    setOpen(false),
  );

  const programHours = formatHoursShort(getMonthlyCapSeconds("program"));
  const individualHours = formatHoursShort(getMonthlyCapSeconds("individual"));
  // Before plans begin a college already draws the program figure for being
  // one, so a revoke changes nothing it can spend yet. Once they have begun,
  // every kind of team draws hours only from a season plan or a running pilot
  // (`allowanceFor`), so the dialog stops naming the individual figure.
  const collegeInBeta = college && !plansBegun;
  const plansBeginDay = shortDayYear(PLANS_BEGIN);

  return (
    <>
      <button
        type="button"
        className={`${advButton("outline", "sm")} grow`}
        onClick={() => setOpen(true)}
      >
        Revoke team pool
      </button>

      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          if (pending) return;
          setOpen(next);
          if (!next) clearProblem();
        }}
        tone="danger"
        title={`Take ${programName} off the team pool?`}
        description={
          collegeInBeta
            ? `Nothing changes for the team before ${plansBeginDay}, and the change is recorded in the program's history.`
            : plansBegun
              ? "The team has no video hours unless it is on a plan, and the change is recorded in the program's history."
              : "The team goes back to the individual figure, and the change is recorded in the program's history."
        }
        confirmLabel="Revoke pool"
        pendingLabel="Revoking…"
        pending={pending}
        error={problem}
        onConfirm={() => run(() => adminRevokePilotPool(programId))}
      >
        <ConfirmProse>
          {collegeInBeta ? (
            <p>
              <Em>{programName}</Em> keeps its {programHours} h a month as a
              college until {plansBeginDay}; from then it no longer draws the
              team pool.
            </p>
          ) : plansBegun ? (
            <p>
              <Em>{programName}</Em> has no video hours from its next upload
              unless it is on a plan. Analysis already running is not affected.
            </p>
          ) : (
            <p>
              <Em>{programName}</Em> will draw the individual {individualHours}{" "}
              h a month, shared by every member, from its next upload. Analysis
              already running is not affected.
            </p>
          )}
        </ConfirmProse>
        <ConfirmAside>
          Start a pilot puts the team back on, with its hours and last day.
        </ConfirmAside>
      </ConfirmDialog>
    </>
  );
}
