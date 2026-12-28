import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  purgeMatchStorage,
  PurgeRefusedError,
} from "@/lib/services/matches/purge-match-storage";
import { releaseStoragePurgeClaims } from "@/lib/services/matches/release-storage-purge-claim";
import {
  resolveAnalysisStatus,
  retryWouldRun,
  type RetryCandidateRow,
} from "@/lib/data/match-analysis";
import { mayChangeScoring } from "@/lib/services/labels/scoring-change";
import { isUuid } from "@/lib/services/match-video/access";
import { isPlainObject } from "@/lib/services/match-video/http";
import {
  BACKHANDS,
  HANDS,
  normalizeMatchPatch,
  type MatchFormat,
  type MatchScore,
} from "@/lib/matches/patch-match";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { canManageTeamSchedule } from "@/lib/workspace/types";
import { loadManagedMatch } from "@/lib/matches/manage-match";
import { isScoutingMatch } from "@/lib/matches/match-type";
import { takenRoundCodes } from "@/lib/matches/round-options";
import {
  rosterPlayerOptions,
  type RosterFullRow,
} from "@/lib/data/roster-shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Beta gate: every PATCH forces private = true until we surface the toggle.
const BETA_FORCE_PRIVATE = true;

/**
 * The Edit Match dialog's read and write.
 *
 * GET carries what the dialog decides its layout from, not just the editable
 * columns: whether the match was analyzed (format is then fixed), the event
 * line it sits on (E1 — the event owns date, round, type and surface), and
 * whether this viewer may attach a one-off team match to a line, take it off
 * one, or change its round on a tournament line.
 *
 * PATCH rules live in `normalizeMatchPatch` (`src/lib/matches/patch-match.ts`).
 */

// `matches` points at `programs` three times (`program_id`,
// `opponent_program_id`, `player1_program_id`), so each embed names its
// foreign key — without the hint PostgREST refuses the read as ambiguous.
const MATCH_COLUMNS =
  "id, tournament_name, round, date, match_type, court_type, player1_id, player1_name, player2_name, score, private, format, duration, player_hand, player_backhand, opponent_hand, opponent_backhand, program_id, event_entry_id, source_provider, opponent_program_id, opponent_school, verified, verified_at, scouting, scouted_player1_id, scouted_player2_id, player1_program_id, player1_school, opponent_program:programs!matches_opponent_program_id_fkey(id, school_name, school_abbrev, crest_path, conference, division, team), player1_program:programs!matches_player1_program_id_fkey(id, school_name, school_abbrev, crest_path, conference, division, team)";

interface MatchRow {
  id: string;
  score: MatchScore | null;
  format: MatchFormat | null;
  program_id: string | null;
  event_entry_id: string | null;
  source_provider: string | null;
  opponent_program_id?: string | null;
  player1_program_id?: string | null;
  /** Film of two outside players: no roster seat, no line (`isScoutingMatch`). */
  scouting?: boolean | null;
  [key: string]: unknown;
}

/** The event line a match is filed under, as the dialog's header reads it. */
export interface MatchEventContext {
  eventId: string;
  eventName: string;
  eventKind: "dual" | "tournament";
  slot: string | null;
  discipline: string;
  startsOn: string;
  endsOn: string;
  site: string;
  surface: string | null;
  format: { best_of?: number; ad_scoring?: boolean | null } | null;
  /**
   * Rounds the line already holds without this match — its other matches'
   * and its outcomes' — as round codes. The Round menu leaves them out;
   * `set_match_round_on_line` refuses them either way.
   */
  takenRounds: string[];
}

/** Each scouting seat's columns: its id, and what recording it reads. */
const SCOUTING_SEATS = [
  {
    id: "scouted_player1_id",
    name: "player1_name",
    programId: "player1_program_id",
    school: "player1_school",
    hand: "player_hand",
    backhand: "player_backhand",
  },
  {
    id: "scouted_player2_id",
    name: "player2_name",
    programId: "opponent_program_id",
    school: "opponent_school",
    hand: "opponent_hand",
    backhand: "opponent_backhand",
  },
] as const;

type ScoutingSeatColumns = (typeof SCOUTING_SEATS)[number];

/** Trimmed text, or null. */
function textOf(value: unknown): string | null {
  return (typeof value === "string" && value.trim()) || null;
}

/** A style `record_scouted_player` accepts, or null: it refuses any other. */
function styleOf(value: unknown, allowed: readonly string[]): string | null {
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

/**
 * Whether a save should record this seat although the save does not change
 * it: it has no `scouted_players` id (an earlier call failed), and it names
 * somebody at a school that is not the scouting team's own.
 */
function seatUnrecorded(
  row: Record<string, unknown>,
  seat: ScoutingSeatColumns,
): boolean {
  if (textOf(row[seat.id]) || !textOf(row[seat.name])) return false;
  const schoolProgramId = textOf(row[seat.programId]);
  return schoolProgramId
    ? schoolProgramId !== row.program_id
    : textOf(row[seat.school]) !== null;
}

/**
 * The `scouted_players` id for a name at a school, through the same function
 * the upload uses and as the signed-in user; null leaves the seat name-only.
 * A seat at the scouting team's own school is never recorded.
 */
async function recordScoutedSeat(
  supabase: Awaited<ReturnType<typeof createClient>>,
  seat: {
    programId: string;
    name: string;
    schoolProgramId: string | null;
    school: string | null;
    hand: string | null;
    backhand: string | null;
  },
): Promise<string | null> {
  const parts = seat.name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || seat.schoolProgramId === seat.programId) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc("record_scouted_player", {
      p_program_id: seat.programId,
      p_first_name: parts.slice(0, -1).join(" ") || null,
      p_last_name: parts[parts.length - 1],
      p_school_program_id: seat.schoolProgramId,
      p_school: seat.schoolProgramId ? null : seat.school,
      p_hand: seat.hand,
      p_backhand: seat.backhand,
    });
    return !error && typeof data === "string" ? data : null;
  } catch {
    return null;
  }
}

/**
 * The route's answer for a match that does not exist for this caller. A
 * malformed id gets it too, before any Supabase call: Postgres would only
 * refuse it as an invalid uuid, which the lookup turned into a 500.
 */
function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** DELETE's answer when the purge claim failed, or anything else threw. */
const PURGE_UNAVAILABLE_MESSAGE = "Match deletion is unavailable. Try again.";

/** What a Verified match keeps fixed; the database guard is the backstop. */
const VERIFIED_LOCKED_FIELDS = [
  "score",
  "format",
  "player1_id",
  "player1_name",
  "player2_name",
] as const;

/** Key-order-insensitive equality for the JSON values a patch carries. */
function sameValue(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v as object)
              .sort()
              .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
          )
        : (v ?? null);
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/**
 * A refused body: `{ error, code?, field? }`. `error` is the sentence the
 * dialog shows, `code` the slug a client branches on, `field` the key the
 * dialog puts the message under.
 */
function badRequest(
  error: string,
  field?: string,
  code?: string,
  status: 400 | 422 = 400,
) {
  return NextResponse.json(
    { error, ...(code ? { code } : {}), ...(field ? { field } : {}) },
    { status },
  );
}

/**
 * A 500 whose logged detail (the real Supabase error) never reaches the
 * client — only `publicMessage` does.
 */
function serverError(logLabel: string, cause: unknown, publicMessage: string) {
  console.error(logLabel, cause);
  return NextResponse.json({ error: publicMessage }, { status: 500 });
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * The newest job for the match, in the shared status vocabulary, or null —
 * with the read's error beside it, because a failed read must not pass for
 * "not analysed": PATCH would then unlock the format and player edits that an
 * analysed match keeps fixed. Row security shows a user only the jobs they
 * made, so an owner managing film they did not upload reads with the service
 * role, and only once `loadManagedMatch` has admitted them.
 */
async function analysisFor(supabase: Supabase, matchId: string) {
  const { data, error } = await supabase
    .from("processing_jobs")
    .select("status, derivation_version")
    .eq("match_id", matchId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { analysis: null, error };
  if (!data) return { analysis: null, error: null };
  const row = data as { status: string; derivation_version: string | null };
  const status = resolveAnalysisStatus(row.status, row.derivation_version);
  return { analysis: status ? { status } : null, error: null };
}

/**
 * Whether Edit match may change this match's ad scoring for a retry
 * (`retryWouldRun`). Only after the caller's RLS read has returned the match
 * does this read its jobs with the service role: a viewer sees only the jobs
 * they made, and someone else's completed job must still hold the lock. A failed
 * read answers with its error, like `analysisFor`, and never passes for yes.
 */
async function awaitingRetryFor(
  matchId: string,
  viewerId: string,
  analysis: { status: string } | null,
) {
  if (analysis?.status !== "failed" && analysis?.status !== "cancelled") {
    return { awaitingRetry: false, error: null };
  }
  const { data, error } = await createAdminClient()
    .from("processing_jobs")
    .select(
      "id, status, created_by, error_code, error_category, error_step, video_object_key, start_time_seconds, end_time_seconds, resubmitted_from_job_id",
    )
    .eq("match_id", matchId)
    .order("created_at", { ascending: false });
  if (error) return { awaitingRetry: false, error };
  return {
    awaitingRetry: retryWouldRun((data ?? []) as RetryCandidateRow[], viewerId),
    error: null,
  };
}

/**
 * Whether saving a new score should offer to rebuild the statistics, and what
 * the rebuild would cost — null when there is nothing to rebuild.
 *
 * Offered on the newest job only when it is `completed` with its results still
 * stored and was created by this viewer, which is what
 * `/api/splitstep/jobs/[jobId]/rederive` accepts. A rebuild re-creates every
 * point and `point_bookmarks` cascade, so the count is every user's
 * bookmarks on this match, read through the service role: a coach's bookmarks
 * on a player's match go too, and RLS would hide them. Playlist items are not
 * counted: the rebuild moves each onto the nearest new point
 * (`persistTranscript`), and a count would tell a player about playlists
 * staff hold from them.
 */
async function rebuildFor(
  supabase: Supabase,
  matchId: string,
  userId: string,
): Promise<{
  jobId: string;
  bookmarks: number;
} | null> {
  const { data } = await supabase
    .from("processing_jobs")
    .select("id, status, created_by, results_object_key")
    .eq("match_id", matchId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const job = data as {
    id: string;
    status: string;
    created_by: string | null;
    results_object_key: string | null;
  } | null;
  if (
    !job ||
    job.status !== "completed" ||
    !job.results_object_key ||
    job.created_by !== userId
  ) {
    return null;
  }
  const admin = createAdminClient();
  const bookmarks = await admin
    .from("point_bookmarks")
    .select("point_id, points!inner(match_id)", {
      count: "exact",
      head: true,
    })
    .eq("points.match_id", matchId);
  if (bookmarks.error || bookmarks.count === null) {
    // No offer rather than "0 bookmarks": the note is the only warning a
    // rebuild gives before it removes them.
    console.error(
      "GET /api/matches/[matchId]: failed to count bookmarks",
      bookmarks.error,
    );
    return null;
  }
  return {
    jobId: job.id,
    bookmarks: bookmarks.count,
  };
}

async function eventContextFor(
  supabase: Supabase,
  entryId: string,
  matchId: string,
): Promise<MatchEventContext | null> {
  const [{ data }, { data: others }, { data: outcomes }] = await Promise.all([
    supabase
      .from("program_event_entries")
      .select(
        "slot, discipline, event:program_events(id, name, kind, starts_on, ends_on, site, surface, format)",
      )
      .eq("id", entryId)
      .maybeSingle(),
    supabase
      .from("matches")
      .select("round")
      .eq("event_entry_id", entryId)
      .neq("id", matchId),
    supabase
      .from("program_event_outcomes")
      .select("round")
      .eq("entry_id", entryId),
  ]);
  const row = data as {
    slot: string | null;
    discipline: string;
    event: {
      id: string;
      name: string;
      kind: "dual" | "tournament";
      starts_on: string;
      ends_on: string;
      site: string;
      surface: string | null;
      format: MatchEventContext["format"];
    } | null;
  } | null;
  if (!row?.event) return null;
  const takenRounds = takenRoundCodes([
    ...((others ?? []) as { round: string | null }[]),
    ...((outcomes ?? []) as { round: string | null }[]),
  ]);
  return {
    eventId: row.event.id,
    eventName: row.event.name,
    eventKind: row.event.kind,
    slot: row.slot,
    discipline: row.discipline,
    startsOn: row.event.starts_on,
    endsOn: row.event.ends_on,
    site: row.event.site,
    surface: row.event.surface,
    format: row.event.format,
    takenRounds,
  };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const { matchId } = await params;
  if (!isUuid(matchId)) return notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unauthorized();

  const { data, isCreator, error } = await loadManagedMatch(
    supabase,
    matchId,
    user.id,
    MATCH_COLUMNS,
  );
  if (error) {
    return serverError(
      "GET /api/matches/[matchId]: failed to load match",
      error,
      "Could not load the match",
    );
  }
  if (!data) return notFound();
  const match = data as unknown as MatchRow;

  // Attaching needs a team match that isn't on a line yet, in the workspace
  // being viewed, by someone the events policy lets run the schedule. The
  // database re-checks all of it (`attach_match_to_event_line`). Detaching is
  // the inverse on the same terms: a team match that is on a line. The viewer
  // is `created_by` already — an owner manages only film they did not file —
  // and `detach_match_from_event_line` re-checks both.
  //
  // Never scouting film: a line is a match one of ours played, and
  // `matches_scouting_shape` keeps `event_entry_id` null on it.
  const attachable =
    !!match.program_id && !match.event_entry_id && !isScoutingMatch(match);
  const detachable = !!match.program_id && !!match.event_entry_id;
  const [analysisRead, event, workspace, rebuild] = await Promise.all([
    analysisFor(isCreator ? supabase : createAdminClient(), matchId),
    match.event_entry_id
      ? eventContextFor(supabase, match.event_entry_id, matchId)
      : Promise.resolve(null),
    attachable || detachable ? getWorkspaceContext() : Promise.resolve(null),
    rebuildFor(supabase, matchId, user.id),
  ]);
  if (analysisRead.error) {
    return serverError(
      "GET /api/matches/[matchId]: failed to load analysis status",
      analysisRead.error,
      "Could not load the match",
    );
  }
  const { analysis } = analysisRead;
  const retryRead = await awaitingRetryFor(matchId, user.id, analysis);
  if (retryRead.error) {
    return serverError(
      "GET /api/matches/[matchId]: failed to load analysis status",
      retryRead.error,
      "Could not load the match",
    );
  }

  // Analysed and still its owner's to check: the scoring can change, and the
  // points are counted again (`changeMatchScoring`). Never through PATCH.
  const canChangeScoring =
    analysis?.status === "completed" &&
    match.verified !== true &&
    (await mayChangeScoring(matchId));

  const active = workspace?.active;
  const runsSchedule =
    active?.kind === "team" &&
    active.id === match.program_id &&
    canManageTeamSchedule(active);
  const canAttach = attachable && runsSchedule;
  const canDetach = detachable && runsSchedule;
  // A tournament line's round is the match's own, changed through
  // `set_match_round_on_line` on the detach's terms; a dual line's round is
  // its slot, and the line decides it.
  const canEditRound =
    detachable && event?.eventKind === "tournament" && runsSchedule;

  return NextResponse.json({
    match,
    analysis,
    awaitingRetry: retryRead.awaitingRetry,
    canChangeScoring,
    event,
    canAttach,
    canDetach,
    canEditRound,
    rebuild,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const { matchId } = await params;
  if (!isUuid(matchId)) return notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unauthorized();

  // Valid JSON is not enough: `null`, `42`, `"x"` and `[]` all parse, and
  // `normalizeMatchPatch` reads the body with `key in body`, which throws on
  // a primitive. Only an object literal is a patch.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Invalid JSON body");
  }
  if (!isPlainObject(body)) return badRequest("Invalid JSON body");

  // The analysis read is harmless for a match that turns out not to be ours
  // (it returns nothing), so it runs beside the ownership lookup.
  const [{ data: existing, isCreator, error: lookupError }, ownAnalysis] =
    await Promise.all([
      loadManagedMatch(supabase, matchId, user.id, MATCH_COLUMNS),
      analysisFor(supabase, matchId),
    ]);
  if (lookupError) {
    return serverError(
      "PATCH /api/matches/[matchId]: failed to load match",
      lookupError,
      "Could not load the match",
    );
  }
  if (!existing) return notFound();
  const analysisRead = isCreator
    ? ownAnalysis
    : await analysisFor(createAdminClient(), matchId);
  if (analysisRead.error) {
    return serverError(
      "PATCH /api/matches/[matchId]: failed to load analysis status",
      analysisRead.error,
      "Could not load the match",
    );
  }
  const { analysis } = analysisRead;
  const stored = existing as unknown as MatchRow;
  const retryRead =
    "format" in body
      ? await awaitingRetryFor(matchId, user.id, analysis)
      : { awaitingRetry: false, error: null };
  if (retryRead.error) {
    return serverError(
      "PATCH /api/matches/[matchId]: failed to load analysis status",
      retryRead.error,
      "Could not load the match",
    );
  }

  const result = normalizeMatchPatch(body, {
    score: stored.score,
    format: stored.format,
    linked: stored.event_entry_id !== null,
    analyzed: analysis !== null || stored.source_provider !== null,
    awaitingRetry: retryRead.awaitingRetry,
    teamMatch: stored.program_id !== null,
    matchType: (stored.match_type as string | null) ?? null,
    round: (stored.round as string | null) ?? null,
    // Film seats no roster player: a body naming one is refused there as
    // `scouting_no_roster_seat`, and a renamed seat drops its scouted id.
    scouting: isScoutingMatch(stored),
    unrecordedSeat:
      stored.program_id !== null &&
      SCOUTING_SEATS.some((seat) => seatUnrecorded(stored, seat)),
    player1Name: (stored.player1_name as string | null) ?? null,
    player2Name: (stored.player2_name as string | null) ?? null,
    opponentProgramId: (stored.opponent_program_id as string | null) ?? null,
    opponentSchool: (stored.opponent_school as string | null) ?? null,
    player1ProgramId: stored.player1_program_id ?? null,
    player1School: (stored.player1_school as string | null) ?? null,
  });
  if (!result.ok) return badRequest(result.error, result.field, result.code);

  const update = result.update;

  // A match Verified by Advantage locks its score and players (decision D1,
  // docs/plans/advantage-review.md). The dialog shows those fields locked and
  // never sends them; a value equal to the stored one is dropped, and a real
  // change is refused here with a sentence rather than as the database
  // guard's raw 42501. Date, event, round and court stay editable.
  if (stored.verified) {
    for (const key of VERIFIED_LOCKED_FIELDS) {
      if (!(key in update)) continue;
      if (sameValue(update[key], stored[key])) {
        delete update[key];
        continue;
      }
      return badRequest(
        "This match is Verified by Advantage, so its score and players are locked. Something still wrong? Tell us from the Verified fact.",
        key,
        "match_verified",
        422,
      );
    }
  }

  // A roster pick: the id must be a player on this program's roster, and the
  // name comes from that row — a client-sent name never labels someone else.
  if (typeof update.player1_id === "string") {
    if (update.player1_id === stored.player1_id) {
      delete update.player1_id;
    } else {
      const { data: rows, error: rosterError } = await supabase.rpc(
        "program_roster_full",
        { p_program_id: stored.program_id },
      );
      // A failed roster read is not an off-roster pick: answering "Choose a
      // player…" would blame the user for our outage.
      if (rosterError) {
        return serverError(
          "PATCH /api/matches/[matchId]: failed to load roster",
          rosterError,
          "Could not load the roster",
        );
      }
      const pick = rosterPlayerOptions((rows ?? []) as RosterFullRow[]).find(
        (option) => option.playerId === update.player1_id,
      );
      let ownName: string | null = null;
      if (!pick) {
        const { data: own } = await supabase
          .from("program_players")
          .select("first_name, last_name")
          .eq("id", update.player1_id)
          .eq("program_id", stored.program_id as string)
          .eq("claimed_by_user_id", user.id)
          .is("archived_at", null)
          .is("merged_into_id", null)
          .maybeSingle();
        const row = own as { first_name: string; last_name: string } | null;
        if (row) ownName = `${row.first_name} ${row.last_name}`.trim();
      }
      if (!pick && !ownName) {
        return badRequest(
          "Choose a player on this team's roster.",
          "player1_id",
        );
      }
      update.player1_name = pick ? pick.name : ownName;
    }
  }

  // Each player's team, when it is a program: the id must be one this caller
  // can see in the directory. Asked here so a made-up id is a sentence and a
  // code, not the foreign key's raw refusal as a 500. An id the row already
  // holds was checked when it was written.
  for (const key of ["player1_program_id", "opponent_program_id"] as const) {
    if (typeof update[key] !== "string" || update[key] === stored[key]) {
      continue;
    }
    const { data: program, error: programError } = await supabase
      .from("programs")
      .select("id")
      .eq("id", update[key])
      .maybeSingle();
    if (programError) {
      return serverError(
        `PATCH /api/matches/[matchId]: failed to load ${key}`,
        programError,
        "Could not check their team",
      );
    }
    if (!program) {
      return badRequest(
        "That team isn't in the directory. Choose another, or keep the school as typed.",
        key,
        key === "player1_program_id"
          ? "player1_program_not_found"
          : "opponent_program_not_found",
        422,
      );
    }
  }
  if (BETA_FORCE_PRIVATE) update.private = true;

  // A scouting seat renamed, or given another school, let go of the old
  // person's id above. The new name at the new school is recorded the way an
  // upload records one, so a corrected spelling keeps its film on a scouting
  // profile. A seat this save leaves alone is recorded too when an earlier
  // call failed and left it without an id (`seatUnrecorded`). Never a
  // precondition: a refusal or a failed call leaves the seat name-only, which
  // is valid.
  if (isScoutingMatch(stored) && stored.program_id) {
    // The row as it will read once saved.
    const next: Record<string, unknown> = { ...stored, ...update };
    for (const seat of SCOUTING_SEATS) {
      const released = update[seat.id] === null;
      if (!released && !seatUnrecorded(next, seat)) continue;
      const recordedId = await recordScoutedSeat(supabase, {
        programId: stored.program_id,
        name: String(next[seat.name] ?? ""),
        schoolProgramId: textOf(next[seat.programId]),
        school: textOf(next[seat.school]),
        hand: styleOf(next[seat.hand], HANDS),
        backhand: styleOf(next[seat.backhand], BACKHANDS),
      });
      if (released || recordedId) update[seat.id] = recordedId;
    }
  }

  // Row security decides again who may write it (`mayManageMatch`).
  const { data, error } = await supabase
    .from("matches")
    .update(update)
    .eq("id", matchId)
    .select(MATCH_COLUMNS)
    .maybeSingle();

  if (error) {
    return serverError(
      "PATCH /api/matches/[matchId]: failed to save match",
      error,
      "Could not save the match",
    );
  }
  if (!data) return notFound();

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/matches");
  revalidatePath(`/dashboard/matches/${matchId}`);

  return NextResponse.json({ match: data });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const { matchId } = await params;
  if (!isUuid(matchId)) return notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unauthorized();

  const { data: existing, error: lookupError } = await loadManagedMatch(
    supabase,
    matchId,
    user.id,
    "id, program_id, scouting",
  );

  if (lookupError) {
    return serverError(
      "DELETE /api/matches/[matchId]: failed to load match",
      lookupError,
      "Could not load the match",
    );
  }
  if (!existing) return notFound();

  // Storage first, then the row. The ordering is load-bearing and the reason
  // this is a function call rather than a foreign-key cascade — see
  // purgeMatchStorage().
  //
  // A user may delete any match they manage, so this claim never refuses: a
  // console or hand-labeled match goes too, and its labels move to
  // `label_archive` when the row is deleted. The id is the one the
  // `loadManagedMatch` lookup admitted. `error.message` is never
  // forwarded: any failure is a retryable 503.
  //
  // The purge runs as the service role because of that lookup. Through RLS it
  // would read only the jobs and files this user made, and remove nothing from
  // the results bucket, stranding what an admin's analysis left on the match.
  try {
    const admin = createAdminClient();
    await purgeMatchStorage(admin, [matchId], "match delete", {
      sharedKeyReader: admin,
      claimPurge: async (ids) =>
        admin.rpc("admin_claim_match_delete", { p_match_ids: ids }),
    });
  } catch (error) {
    console.error(
      "DELETE /api/matches/[matchId]: storage purge unavailable",
      error instanceof PurgeRefusedError ? (error.cause ?? error) : error,
    );
    return NextResponse.json(
      { error: PURGE_UNAVAILABLE_MESSAGE },
      { status: 503 },
    );
  }

  const { data: deleted, error: deleteError } = await supabase
    .from("matches")
    .delete()
    .eq("id", matchId)
    .select("id");

  // RLS filtering the row out is no error, only no rows: it failed all the same.
  if (deleteError || !deleted?.length) {
    // The 503 above takes no claim (the claim RPC fails before its insert), so
    // only this failed-delete branch releases. Keeping the claim would leave
    // the console refused on this match, and a later delete by any path acting
    // on its labels. The id is the one the `loadManagedMatch` lookup
    // already admitted, never a body field. See `releaseStoragePurgeClaims` for
    // why this matters.
    await releaseStoragePurgeClaims(
      createAdminClient(),
      [matchId],
      "match delete",
    );
    return serverError(
      "DELETE /api/matches/[matchId]: failed to delete match",
      deleteError ?? "no row deleted",
      "Could not delete the match",
    );
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/matches");

  return NextResponse.json({ ok: true });
}
