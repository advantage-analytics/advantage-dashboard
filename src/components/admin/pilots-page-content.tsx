"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Clock, Plus } from "lucide-react";
import { CountPills } from "@/components/admin/admin-cells";
import { AdminPage } from "@/components/admin/admin-page";
import { AddPilotDialog } from "@/components/admin/pilots/add-pilot-dialog";
import { InertButton } from "@/components/admin/inert-button";
import { PilotsTable } from "@/components/admin/pilots/pilots-table";
import {
  EditSchoolPilot,
  EndSchoolPilot,
  StartSchoolPilot,
} from "@/components/admin/pilots/school-pilot-writes";
import {
  SchoolPilotsTable,
  SchoolPilotsTableSkeleton,
} from "@/components/admin/pilots/school-pilots-table";
import { PendingBar } from "@/components/dashboard/loading/pending";
import {
  isCount,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";
import { SetHoursDialog } from "@/components/admin/pilots/set-hours-dialog";
import {
  pilotPlacesLabel,
  type AdminPilotRow,
} from "@/lib/data/admin-pilots-view";
import {
  schoolPilotStatus,
  schoolPilotsLede,
  type SchoolPilotRow,
} from "@/lib/data/school-pilots-view";
import { PILOT_INDIVIDUAL_MAX_PLAYERS } from "@/lib/services/splitstep/config";
import { advButton } from "@/lib/ui/adv-button";

type PilotsView = "schools" | "players";

/** How many schools the table held, for the skeleton. One list for every admin. */
const PILOTS_SHAPE = "admin-pilots";
const ADMIN = "all";

/** The one school dialog that is open, if any. */
type SchoolDialog =
  | { kind: "start" }
  | { kind: "edit"; row: SchoolPilotRow }
  | { kind: "end"; row: SchoolPilotRow };

/**
 * Admin › Pilots: the schools on a pilot, then the individual players. Both
 * lists arrive with the page, so switching between them asks the server for
 * nothing. The view lives in the address (`?view=players`), so a link from
 * admin search lands on it even from this page.
 *
 * Schools writes through `school-pilot-writes.tsx`. Players is `PilotsTable`,
 * the same rows Admin › Teams' "Pilot players" view shows, with Add pilot and
 * Set hours (any account) in the header.
 */
export function PilotsPageContent({
  rows,
  schools,
  today,
}: {
  rows: readonly AdminPilotRow[];
  schools: readonly SchoolPilotRow[];
  /** `YYYY-MM-DD`, UTC, from the server so both renders agree. */
  today: string;
}) {
  const view: PilotsView =
    useSearchParams().get("view") === "players" ? "players" : "schools";
  useRememberShape(PILOTS_SHAPE, ADMIN, schools.length);
  const [school, setSchool] = useState<SchoolDialog | null>(null);
  const [adding, setAdding] = useState(false);
  const [settingHours, setSettingHours] = useState(false);

  const full = rows.length >= PILOT_INDIVIDUAL_MAX_PLAYERS;
  const lede =
    view === "schools"
      ? schoolPilotsLede(schools, today)
      : `${pilotPlacesLabel(rows.length)} · personal workspace only`;
  const closeSchool = () => setSchool(null);

  return (
    <AdminPage>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-display">Pilots</h1>
          {lede ? (
            <p className="text-body-sm mt-[9px] tabular-nums">{lede}</p>
          ) : null}
        </div>
        {view === "schools" ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={school?.kind === "start"}
            className={advButton("primary", "md")}
            onClick={() => setSchool({ kind: "start" })}
          >
            <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
            Start a pilot
          </button>
        ) : (
          <>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={settingHours}
              className={advButton("outline", "md")}
              onClick={() => setSettingHours(true)}
            >
              <Clock className="size-3.5" strokeWidth={1.5} aria-hidden />
              Set hours
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={adding}
              className={advButton("primary", "md")}
              disabled={full}
              onClick={() => setAdding(true)}
            >
              <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
              Add pilot
            </button>
          </>
        )}
      </div>

      <div className="mt-5">
        <CountPills
          label="View"
          options={[
            { value: "schools", label: "Schools", count: schools.length },
            { value: "players", label: "Players", count: rows.length },
          ]}
          value={view}
          onChange={showView}
        />
      </div>

      {view === "schools" ? (
        <SchoolPilotsTable
          className="mt-3.5"
          rows={schools}
          today={today}
          onEdit={(row) => setSchool({ kind: "edit", row })}
          onEnd={(row) => setSchool({ kind: "end", row })}
        />
      ) : (
        <PilotsTable
          rows={rows}
          className="mt-3.5"
          emptyAction={{ label: "Add pilot", onClick: () => setAdding(true) }}
        />
      )}

      {school?.kind === "start" ? (
        <StartSchoolPilot
          onPilot={schools
            .filter((row) => schoolPilotStatus(row, today) !== "ended")
            .map((row) => row.programId)}
          today={today}
          onClose={closeSchool}
        />
      ) : null}
      {school?.kind === "edit" ? (
        <EditSchoolPilot row={school.row} today={today} onClose={closeSchool} />
      ) : null}
      {school?.kind === "end" ? (
        <EndSchoolPilot
          programId={school.row.programId}
          schoolName={school.row.schoolName}
          today={today}
          onClose={closeSchool}
        />
      ) : null}
      {adding ? <AddPilotDialog onClose={() => setAdding(false)} /> : null}
      {settingHours ? (
        <SetHoursDialog
          initialEmail=""
          onClose={() => setSettingHours(false)}
        />
      ) : null}
    </AdminPage>
  );
}

/**
 * Puts the view in the address without asking the server for the page. The
 * state is null, not `history.state`: Next skips a call carrying its own
 * state, and `useSearchParams` would not see the change.
 */
function showView(view: PilotsView) {
  const url = new URL(window.location.href);
  if (view === "players") url.searchParams.set("view", view);
  else url.searchParams.delete("view");
  window.history.replaceState(null, "", url);
}

/**
 * Admin › Pilots while the page loads (`app/admin/pilots/loading.tsx`): the
 * title, Start a pilot (inert), the two views without their counts, and the
 * Schools table's real header over as many rows of bars as it last had.
 */
export function PilotsPageSkeleton() {
  // An empty table's body is about as tall as the six rows drawn unasked.
  const rows = useRecalledShape(PILOTS_SHAPE, ADMIN, isCount) || undefined;
  return (
    <AdminPage>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-display">Pilots</h1>
          <PendingBar className="mt-[12px] mb-[3px] h-3 w-64" />
        </div>
        <InertButton variant="primary" size="md">
          <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
          Start a pilot
        </InertButton>
      </div>

      <div className="pointer-events-none mt-5" inert>
        <CountPills
          label="View"
          options={[
            { value: "schools", label: "Schools" },
            { value: "players", label: "Players" },
          ]}
          value="schools"
          onChange={() => {}}
        />
      </div>

      <SchoolPilotsTableSkeleton rows={rows} className="mt-3.5" />
    </AdminPage>
  );
}
