import type { SupabaseClient } from "@supabase/supabase-js";
import {
  pilotHoursOf,
  readProgramPlanRefs,
  withPilotHours,
  type PilotHoursEmbed,
} from "@/lib/billing/plan-fields";
import { readAllPages } from "@/lib/data/admin-range-read";
import { videoUsedSecondsFor } from "@/lib/data/admin-teams-server";
import { utcToday } from "@/lib/data/match-day";
import { isMissingTable } from "@/lib/data/season-points-cache";
import type { SchoolPilotRow } from "@/lib/data/school-pilots-view";
import { squadLabel, toSquad } from "@/lib/data/squad";
import { crestUrl } from "@/lib/data/teams-server";
import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { allowanceFor } from "@/lib/services/splitstep/allowance";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ProgramOrgType } from "@/lib/workspace/types";

/** What only an admin may know about a team's pilot. */
export interface PilotAdminFacts {
  freeUntil: string | null;
  note: string;
}

/**
 * `program_pilot_admin` for these teams, keyed by program id; a team with no
 * row has no entry. `db` is the service role, behind the caller's admin check:
 * no client role can read the table. A database without it yet reads as empty.
 */
export async function readPilotAdminFacts(
  db: SupabaseClient,
  programIds: readonly string[],
): Promise<Map<string, PilotAdminFacts>> {
  const { data, error } = await db
    .from("program_pilot_admin")
    .select("program_id, free_until, note")
    .in("program_id", [...programIds]);
  if (error) {
    // Thrown, not blank: a blank date in the edit form would be saved over the
    // real one.
    if (isMissingTable(error)) return new Map();
    throw new Error(`Could not read pilot details: ${error.message}`);
  }
  return new Map(
    (data ?? []).map((row) => [
      row.program_id as string,
      {
        freeUntil: (row.free_until as string | null) ?? null,
        note: (row.note as string | null) ?? "",
      },
    ]),
  );
}

interface RawPilotProgram {
  id: string;
  school_name: string;
  team: string | null;
  org_type: string | null;
  crest_path: string | null;
  pilot_ends_on: string;
  pilot_ended_at: string | null;
  pilot_approved_at: string | null;
  program_pilot_hours?: PilotHoursEmbed;
}

/** The UTC day of each team's newest upload. */
async function readLastUploads(
  db: SupabaseClient,
  programIds: readonly string[],
): Promise<Map<string, string>> {
  const rows = await readAllPages<{ account_id: string; created_at: string }>(
    db
      .from("processing_usage")
      .select("account_id, created_at")
      .eq("account_type", "program")
      .in("account_id", [...programIds])
      .order("created_at", { ascending: false })
      .order("id"),
    "Could not read the last uploads",
  );
  const last = new Map<string, string>();
  for (const row of rows) {
    if (!last.has(row.account_id)) {
      last.set(row.account_id, utcToday(new Date(row.created_at)));
    }
  }
  return last;
}

/**
 * Admin › Pilots › Schools: every team an admin put on a pilot
 * (`programs.pilot_eligible`), ended ones included. The cap and the hours used
 * are `allowanceFor()`'s, the figure the team's own meter and its uploads read.
 * A team whose season plan is in force is left out: the plan sets its hours,
 * for the season and not the month, so its pilot decides nothing.
 *
 * Service role behind its own admin check, like `listAdminPilots()`.
 */
export async function listSchoolPilots(): Promise<SchoolPilotRow[]> {
  await requireAdminOrNotFound();
  const db = createAdminClient();

  const { data, error } = await withPilotHours((embed) =>
    db
      .from("programs")
      .select(
        `id, school_name, team, org_type, crest_path, pilot_ends_on, pilot_ended_at, pilot_approved_at${embed}`,
      )
      .eq("pilot_eligible", true)
      .not("pilot_ends_on", "is", null)
      .order("school_name"),
  );
  if (error) throw new Error(`Could not read school pilots: ${error.message}`);
  const eligible = (data ?? []) as unknown as RawPilotProgram[];

  const plans = await readProgramPlanRefs(
    db,
    eligible.map((program) => program.id),
  );
  const allowances = new Map(
    eligible.map((program) => [
      program.id,
      allowanceFor({
        kind: "team",
        orgType: program.org_type as ProgramOrgType | null,
        pilotEligible: true,
        pilotEndsOn: program.pilot_ends_on,
        pilotEndedAt: program.pilot_ended_at,
        pilotMonthlyHours: pilotHoursOf(program.program_pilot_hours),
        programPlan: plans.get(program.id) ?? null,
      }),
    ]),
  );
  const programs = eligible.filter(
    (program) => allowances.get(program.id)!.kind !== "season",
  );
  if (programs.length === 0) return [];
  const ids = programs.map((program) => program.id);

  const [used, lastUploads, facts, crests] = await Promise.all([
    videoUsedSecondsFor(db, allowances),
    readLastUploads(db, ids),
    readPilotAdminFacts(db, ids),
    Promise.all(programs.map((program) => crestUrl(program.crest_path))),
  ]);
  if (!used) throw new Error("Could not read school pilot usage");

  return programs.map((program, index) => ({
    programId: program.id,
    schoolName: program.school_name,
    squad: squadLabel(toSquad(program.team)) ?? "",
    crestUrl: crests[index],
    usedSeconds: used.get(program.id) ?? 0,
    capSeconds: allowances.get(program.id)!.capSeconds,
    pilotHours: pilotHoursOf(program.program_pilot_hours),
    startedOn: program.pilot_approved_at
      ? utcToday(new Date(program.pilot_approved_at))
      : null,
    endsOn: program.pilot_ends_on,
    ended: program.pilot_ended_at !== null,
    freeUntil: facts.get(program.id)?.freeUntil ?? null,
    lastUploadOn: lastUploads.get(program.id) ?? null,
    note: facts.get(program.id)?.note ?? "",
  }));
}
