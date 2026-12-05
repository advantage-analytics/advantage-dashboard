import { providerKindOrNull } from "@/lib/services/upload";
import { createClient } from "@/lib/supabase/server";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import { crestUrl } from "@/lib/data/teams-server";
import { scoutingSubjectOffered } from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import {
  scoutingRefillFrom,
  type ScoutingRefill,
  type ScoutingRefillRow,
} from "@/components/dashboard/matches/new-match-wizard/scouting-refill";
import type { OpponentTeamProgram } from "@/components/dashboard/matches/new-match-wizard/types";
import type { Workspace } from "@/lib/workspace/types";

/**
 * What an upload visit naming a scouting match opens: the scouting wizard on
 * that match, or the match's own page because it takes no new video.
 */
export type ScoutingRefillTarget =
  { kind: "wizard"; refill: ScoutingRefill } | { kind: "closed"; href: string };

interface ProgramEmbed {
  id: string;
  school_name: string;
  school_abbrev: string | null;
  crest_path: string | null;
  conference: string | null;
  division: string | null;
  team: string | null;
}

type Row = ScoutingRefillRow & {
  created_by: string | null;
  source_provider: string | null;
  player1_program_id: string | null;
  opponent_program_id: string | null;
  // A to-one embed is an object; an untyped client may hand back an array.
  player1_program: ProgramEmbed | ProgramEmbed[] | null;
  opponent_program: ProgramEmbed | ProgramEmbed[] | null;
};

const PROGRAM_COLUMNS =
  "id, school_name, school_abbrev, crest_path, conference, division, team";

async function programOf(
  embed: ProgramEmbed | ProgramEmbed[] | null,
): Promise<OpponentTeamProgram | null> {
  const program = (Array.isArray(embed) ? embed[0] : embed) ?? null;
  return program
    ? {
        id: program.id,
        schoolName: program.school_name,
        shortCode: program.school_abbrev,
        crestUrl: await crestUrl(program.crest_path),
        conference: program.conference,
        division: program.division,
        team: program.team,
      }
    : null;
}

/**
 * Resolve `matchId` as a scouting match whose video can be uploaded again.
 *
 * Null when it is not one this visitor may work on at all: not staff of the
 * active team, not a scouting match, another program's, or not readable
 * (RLS). The caller keeps whatever it did for those before.
 *
 * Closed, with the way back to the match, when:
 *
 * - **The viewer did not create it.** The upload and job routes take a video
 *   from the match's creator alone. The program's owner may edit the row, so
 *   letting them in would save their answers and then refuse the video.
 * - **It is an import.** Its points came from the export; a video would write
 *   a second set (`getAddVideoTarget()`).
 * - **Its latest job is anything but failed**, as `getAddVideoTarget()`
 *   decides it: a live job refuses a second one, and an analysed match must
 *   not have its court end rewritten under the statistics built on it.
 *
 * An unreadable job state is closed too. A failed read of the match throws.
 */
export async function getScoutingRefillTarget(
  workspace: Pick<Workspace, "id" | "kind" | "role">,
  viewerId: string,
  matchId: string,
): Promise<ScoutingRefillTarget | null> {
  if (!scoutingSubjectOffered(workspace)) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("matches")
    .select(
      `id, created_by, source_provider, player1_name, player2_name, player1_program_id, player1_school, opponent_program_id, opponent_school, player_hand, player_backhand, opponent_hand, opponent_backhand, tournament_name, round, date, court_type, match_type, result, stop_reason, format, score, player1_program:programs!matches_player1_program_id_fkey(${PROGRAM_COLUMNS}), opponent_program:programs!matches_opponent_program_id_fkey(${PROGRAM_COLUMNS})`,
    )
    .eq("id", matchId)
    .eq("program_id", workspace.id)
    .eq("scouting", true)
    .maybeSingle();
  // A failed read is not "no such match": null would open a new upload.
  if (error) {
    throw new Error(`Could not read the scouting match: ${error.message}`);
  }
  if (!data) return null;
  const row = data as unknown as Row;
  const closed: ScoutingRefillTarget = {
    kind: "closed",
    href: `/dashboard/matches/${row.id}`,
  };

  if (row.created_by !== viewerId) return closed;
  if (
    row.source_provider &&
    providerKindOrNull(row.source_provider) === "import"
  )
    return closed;

  try {
    const jobs = await loadMatchAnalysis(supabase, [row.id], {
      reap: true,
      strict: true,
    });
    const analysis = jobs.get(row.id);
    if (analysis && analysis.status !== "failed") return closed;
  } catch {
    return closed;
  }

  const [playerOne, playerTwo] = await Promise.all([
    programOf(row.player1_program),
    programOf(row.opponent_program),
  ]);
  // A school the row names and this read could not bring back would be saved
  // as cleared.
  if (
    (row.player1_program_id && !playerOne) ||
    (row.opponent_program_id && !playerTwo)
  )
    return closed;

  return {
    kind: "wizard",
    refill: scoutingRefillFrom(row, { playerOne, playerTwo }),
  };
}

/**
 * The wizard's props for a resolved target, spread last so they win: a refill
 * is always the scouting subject, whatever a saved draft said. Nothing for an
 * upload that refills no scouting match.
 *
 * `closedHref` is a prop rather than a redirect here; see `UploadMatchFlow`.
 */
export function scoutingRefillProps(target: ScoutingRefillTarget | null) {
  if (!target) return {};
  if (target.kind === "closed") return { closedHref: target.href };
  return {
    scoutingRefill: target.refill,
    initialSubject: { kind: "scouting" as const },
  };
}
