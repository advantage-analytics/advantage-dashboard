"use client";

import { useState } from "react";
import { CountPills } from "@/components/admin/admin-cells";
import { AdminHeader } from "@/components/admin/admin-header";
import { AdminScrollRoot } from "@/components/admin/admin-scroll-root";
import { PilotsPageContent } from "@/components/admin/pilots-page-content";
import { PlanHoursCard } from "@/components/dashboard/settings/teams/plan-hours-card";
import {
  pilotHoursNotice,
  planHoursView,
  planStandingFor,
} from "@/lib/billing/plan-copy";
import type { AdminPilotRow } from "@/lib/data/admin-pilots-view";
import type { SchoolPilotRow } from "@/lib/data/school-pilots-view";

const H = 3600;

/** The two sides of the switch to per-school hours. */
const DAYS = { december: "2026-12-23", january: "2027-01-20" } as const;

type Month = keyof typeof DAYS;
type Surface = "admin" | "coach" | "empty";

const pilot = (
  id: string,
  schoolName: string,
  squad: string,
  usedHours: number,
  rest: Partial<SchoolPilotRow>,
): SchoolPilotRow => ({
  programId: id,
  schoolName,
  squad,
  crestUrl: null,
  usedSeconds: usedHours * H,
  capSeconds: 75 * H,
  pilotHours: null,
  startedOn: null,
  endsOn: "2027-05-31",
  ended: false,
  freeUntil: null,
  lastUploadOn: null,
  note: "",
  ...rest,
});

const ROWS: Record<Month, SchoolPilotRow[]> = {
  december: [
    pilot("a", "Lakeside Tennis Club", "Co-ed", 0, {
      endsOn: "2026-12-31",
      lastUploadOn: "2026-10-09",
    }),
    pilot("b", "Meridian State University", "Men's", 2, {
      endsOn: "2027-01-01",
      lastUploadOn: "2026-12-23",
    }),
    pilot("c", "Northfield University", "Men's", 58.4, {
      freeUntil: "2027-03-31",
      lastUploadOn: "2026-12-23",
    }),
    pilot("d", "Harbor College", "Men's", 5.7, {
      freeUntil: "2027-03-31",
      pilotHours: 30,
      lastUploadOn: "2026-12-14",
      note: "Asked for a call in March.",
    }),
    pilot("e", "Northfield University", "Women's", 0, {
      freeUntil: "2027-03-31",
      pilotHours: 25,
      lastUploadOn: "2026-11-08",
    }),
    pilot("f", "University of Eastmoor", "Women's", 0, {
      freeUntil: "2027-05-31",
      pilotHours: 50,
      lastUploadOn: "2026-11-22",
    }),
    pilot("g", "Ridgeway College", "Women's", 12.5, {
      freeUntil: "2027-05-31",
      pilotHours: 40,
      lastUploadOn: "2026-12-19",
    }),
  ],
  january: [
    pilot("b", "Meridian State University", "Men's", 0, {
      capSeconds: 0,
      endsOn: "2027-01-01",
      lastUploadOn: "2026-12-23",
    }),
    pilot("c", "Northfield University", "Men's", 75, {
      freeUntil: "2027-03-31",
      lastUploadOn: "2027-01-20",
    }),
    pilot("d", "Harbor College", "Men's", 25.5, {
      capSeconds: 30 * H,
      pilotHours: 30,
      freeUntil: "2027-03-31",
      lastUploadOn: "2027-01-18",
      note: "Asked for a call in March.",
    }),
    pilot("e", "Northfield University", "Women's", 0, {
      capSeconds: 25 * H,
      pilotHours: 25,
      freeUntil: "2027-03-31",
      lastUploadOn: "2026-11-08",
    }),
    pilot("f", "University of Eastmoor", "Women's", 9.2, {
      capSeconds: 50 * H,
      pilotHours: 50,
      freeUntil: "2027-05-31",
      lastUploadOn: "2027-01-16",
    }),
    pilot("g", "Ridgeway College", "Women's", 14, {
      capSeconds: 40 * H,
      pilotHours: 40,
      endsOn: "2027-01-31",
      freeUntil: "2027-05-31",
      lastUploadOn: "2027-01-19",
    }),
  ],
};

const PLAYERS: AdminPilotRow[] = [
  { id: "p1", name: "Riley Marsh", used: 6.2, matches: 9 },
  { id: "p2", name: "Sam Okafor", used: 9.4, matches: 14 },
].map(({ id, name, used, matches }) => ({
  id,
  name,
  email: `${name.split(" ")[0].toLowerCase()}@example.com`,
  avatarUrl: null,
  capSeconds: 10 * H,
  overrideHours: null,
  usedSeconds: used * H,
  creditSeconds: 0,
  matchCount: matches,
  addedAt: "2026-11-04T16:00:00Z",
  fresh: false,
}));

export function SchoolPilotsPreview() {
  const [surface, setSurface] = useState<Surface>("admin");
  const [month, setMonth] = useState<Month>("december");

  return (
    <>
      {surface === "coach" ? (
        <CoachCards />
      ) : (
        <AdminScrollRoot className="flex flex-col overflow-x-hidden bg-[var(--surface-card)]">
          <AdminHeader
            nav={{ tabs: {} }}
            viewer={{
              name: "Admin",
              email: "admin@example.com",
              initials: "AD",
              avatarUrl: null,
            }}
          />
          <div className="flex flex-1 shrink-0 items-stretch">
            <PilotsPageContent
              key={`${surface}-${month}`}
              today={DAYS[month]}
              schools={surface === "empty" ? [] : ROWS[month]}
              rows={PLAYERS}
            />
          </div>
        </AdminScrollRoot>
      )}

      {/* The preview's own switch, not part of the design. */}
      <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[var(--border-medium)] bg-[var(--surface-card)] px-4 py-2 shadow-[var(--shadow-dropdown)]">
        <span className="text-[11px] whitespace-nowrap text-[var(--ink-600)]">
          Preview only
        </span>
        <CountPills<Surface>
          label="Preview screen"
          options={[
            { value: "admin", label: "Admin page" },
            { value: "empty", label: "No pilots" },
            { value: "coach", label: "What a coach sees" },
          ]}
          value={surface}
          onChange={setSurface}
        />
        {surface === "coach" ? null : (
          <CountPills<Month>
            label="Preview date"
            options={[
              { value: "december", label: "Dec 23" },
              { value: "january", label: "Jan 20" },
            ]}
            value={month}
            onChange={setMonth}
          />
        )}
      </div>
    </>
  );
}

/** Settings › Teams › the team, on a 30-hour pilot in March. */
function CoachCards() {
  const standing = planStandingFor(
    {
      kind: "team",
      orgType: "college",
      pilotEligible: true,
      pilotEndsOn: "2027-05-31",
      pilotEndedAt: null,
      pilotMonthlyHours: 30,
    },
    new Date("2027-03-22T12:00:00Z"),
  );
  const cases = [
    { name: "Plenty left", used: 11.6 },
    { name: "From 80%", used: 24.5 },
    { name: "None left", used: 30 },
  ];
  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-8 px-6 pt-10 pb-28">
      <div>
        <h1 className="text-title">What a coach sees</h1>
        <p className="text-body-sm mt-1">
          The first card in Settings › Teams › their team, on a 30-hour pilot.
        </p>
      </div>
      {cases.map((entry) => (
        <section key={entry.name} className="flex flex-col gap-2">
          <h2 className="text-[12px] text-[var(--ink-600)]">{entry.name}</h2>
          <PlanHoursCard
            view={planHoursView({
              standing,
              usedSeconds: entry.used * H,
              capSeconds: 30 * H,
            })}
            notice={pilotHoursNotice({
              standing,
              usedSeconds: entry.used * H,
              capSeconds: 30 * H,
            })}
            usage={{
              usedSeconds: entry.used * H,
              capSeconds: 30 * H,
              billingMonth: "2027-03-01",
              lines: [
                {
                  userId: "u1",
                  name: "Jordan Reyes",
                  usedSeconds: entry.used * H,
                  matchCount: 14,
                },
              ],
            }}
            pendingSeconds={0}
            roles={new Map([["u1", "coach"]] as const)}
            viewerId="u1"
            canManage
          />
        </section>
      ))}
    </main>
  );
}
