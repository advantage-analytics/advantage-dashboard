"use client";

import { PlanMeterPill } from "@/components/dashboard/beta-header-meter";
import { PlanHomeCard } from "@/components/dashboard/home-feed/pilot-card";
import { FooterMeter } from "@/components/dashboard/matches/new-match-wizard/FooterMeter";
import { PlanHoursCard } from "@/components/dashboard/settings/teams/plan-hours-card";
import {
  homeCardView,
  planHoursView,
  planStandingFor,
  teamMeterSuffix,
} from "@/lib/billing/plan-copy";
import type { ProgramUsage } from "@/lib/data/usage-server";
import {
  allowanceFor,
  type AllowanceWorkspace,
} from "@/lib/services/splitstep/allowance";

const noop = () => {};
const H = 3600;
const PROGRAM_ID = "22222222-2222-2222-2222-222222222222";
const DAY_ONE = new Date("2027-01-01T12:00:00Z");
const MID_MONTH = new Date("2027-01-12T12:00:00Z");
const ROLES = new Map([
  ["u1", "coach"],
  ["u2", "player"],
  ["u3", "player"],
] as const);

interface Team {
  title: string;
  owner: string;
  workspace: AllowanceWorkspace;
  /** Hours used by January 12. */
  used: number;
  analyzed: number;
}

const pilot = (hours: number): AllowanceWorkspace => ({
  kind: "team",
  orgType: "college",
  pilotEligible: true,
  pilotEndsOn: "2027-05-31",
  pilotEndedAt: null,
  pilotMonthlyHours: hours,
});

const TEAMS: Team[] = [
  {
    title: "A pilot team on 30 hours a month",
    owner: "Northfield College",
    workspace: pilot(30),
    used: 8.5,
    analyzed: 5,
  },
  {
    title: "A pilot team on 50 hours a month",
    owner: "Lakeshore University",
    workspace: pilot(50),
    used: 14,
    analyzed: 8,
  },
];

function usageFor(team: Team, cap: number): ProgramUsage {
  const total = team.used * H;
  return {
    usedSeconds: total,
    capSeconds: cap,
    billingMonth: "2027-01-01",
    lines: [
      {
        userId: "u1",
        name: "Jordan Reyes",
        usedSeconds: total * 0.5,
        matchCount: Math.ceil(team.analyzed / 2),
      },
      {
        userId: "u2",
        name: "Sam Okafor",
        usedSeconds: total * 0.5,
        matchCount: Math.floor(team.analyzed / 2),
      },
    ],
  };
}

export function PilotHoursPreview() {
  return (
    <main className="min-h-dvh bg-[var(--surface-card)] px-10 py-10">
      <p className="eyebrow">Pilot teams with their own hours</p>
      <div className="mt-6 grid max-w-[1180px] grid-cols-2 gap-x-12">
        {TEAMS.map((team) => (
          <TeamColumn key={team.title} team={team} />
        ))}
      </div>
    </main>
  );
}

function TeamColumn({ team }: { team: Team }) {
  const cap = allowanceFor(team.workspace, MID_MONTH).capSeconds;
  const used = team.used * H;
  const dayOne = planStandingFor(team.workspace, DAY_ONE);
  const mid = planStandingFor(team.workspace, MID_MONTH);
  const usage = usageFor(team, cap);
  return (
    <section className="flex flex-col gap-8">
      <h2 className="text-title-sm text-[var(--ink-900)]">{team.title}</h2>
      <Case name="Header pill · January 1, nothing used">
        <span>
          <PlanMeterPill
            standing={dayOne}
            hours={{ remainingSeconds: cap, capSeconds: cap }}
            onClick={noop}
          />
        </span>
      </Case>
      <Case name="Header pill · January 12">
        <span>
          <PlanMeterPill
            standing={mid}
            hours={{ remainingSeconds: cap - used, capSeconds: cap }}
            onClick={noop}
          />
        </span>
      </Case>
      <Case name="Team home · January 12">
        <PlanHomeCard
          view={homeCardView({
            standing: mid,
            owner: team.owner,
            programId: PROGRAM_ID,
            usedSeconds: used,
            capSeconds: cap,
            analyzed: team.analyzed,
            today: "2027-01-12",
          })}
        />
      </Case>
      <Case name="Team page · Plan & hours · January 12">
        <PlanHoursCard
          view={planHoursView({
            standing: mid,
            usedSeconds: used,
            capSeconds: cap,
          })}
          usage={usage}
          pendingSeconds={0}
          roles={ROLES}
          viewerId="u1"
          canManage
        />
      </Case>
      <Case name="Upload wizard · footer meter · January 12">
        <span className="flex">
          <FooterMeter
            remainingSeconds={cap - used}
            capSeconds={cap}
            suffix={teamMeterSuffix(mid) ?? ""}
            pilotNote={false}
          />
        </span>
      </Case>
    </section>
  );
}

function Case({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[11px] text-[var(--ink-500)]">{name}</span>
      {children}
    </div>
  );
}
