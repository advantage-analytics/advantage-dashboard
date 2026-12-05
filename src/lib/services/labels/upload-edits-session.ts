/**
 * The "Entered at upload" card's writes.
 *
 *   - `switchLabelSessionPlayers`: the whole-match switch, one database call
 *     (`switch_label_session_players`). An admin or the assigned labeller.
 *   - `saveLabelUploadEdits`: corrections kept with the session
 *     (upload-edits.ts). `nextAnalysis` is an admin's: it decides what a paid
 *     vendor run is sent.
 *   - `saveLabelMatchFields`: the match record itself — score, format, event,
 *     round, date, type and court. An admin's alone: a labeller is an outside
 *     vendor, and this is what the player and their coach read. The rules are
 *     Edit match's own (`normalizeMatchPatch`), so a scheduled line still
 *     decides its event, date and court, and a Verified match keeps its score
 *     and format. The one difference: an analysed match's format may change
 *     here, since a labeller is the person reading the film it describes.
 *
 * Same shape as every `*-session.ts` write: resolve the actor, then the
 * service role, and never throw.
 */

import type { AdminClient } from "@/lib/supabase/admin";
import {
  normalizeMatchPatch,
  type MatchFormat,
  type MatchScore,
} from "@/lib/matches/patch-match";
import { isScoutingMatch } from "@/lib/matches/match-type";
import {
  checkSessionOpen,
  defaultLabelWriteDependencies,
  racedMessage,
  type LabelWriteDependencies,
} from "./edit-session";
import { targetId } from "./label-actor";
import { gated, normaliseId, type LabelOpResult } from "./operations-session";
import {
  mergeUploadEdits,
  parseUploadEditsPatch,
  readUploadEdits,
} from "./upload-edits";

export type LabelUploadWriteResult = LabelOpResult<object>;

export const ADMIN_ONLY_FIELD = "Only an admin can change this.";
export const SWITCH_NOT_PRACTICE =
  "A practice copy's players can't be switched: its answer key has them this way round.";
const VERIFIED =
  "This match is Verified by Advantage, so its score and format are locked.";
const RACED = racedMessage("session");

// ── The switch ───────────────────────────────────────────────────────────────

export function switchLabelSessionPlayers(
  sessionId: unknown,
  to: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<LabelOpResult<{ changed: boolean }>> {
  return gated<{ changed: boolean }>(
    deps,
    async (supabase, actor) => {
      const id = normaliseId(sessionId);
      if (!id) return { error: "Invalid session id." };
      if (typeof to !== "boolean") return { error: "Nothing to switch to." };
      const refused = await checkSessionOpen(supabase, id);
      if (refused) return { error: refused };
      const { data: session, error: readError } = await supabase
        .from("label_sessions")
        .select("kind")
        .eq("id", id)
        .maybeSingle<{ kind: string }>();
      if (readError || !session) return { error: RACED };
      if (session.kind === "practice") return { error: SWITCH_NOT_PRACTICE };

      const { data, error } = await supabase.rpc(
        "switch_label_session_players",
        { p_session_id: id, p_to: to, p_by: actor.kind },
      );
      if (error) {
        return {
          error:
            error.code === "P0001"
              ? error.message
              : "Could not switch the players. Nothing was changed.",
        };
      }
      return { ok: true, changed: data === true };
    },
    "switch the match's players",
    { sessionId: targetId(sessionId) },
  );
}

/**
 * Which way round the session's rows are now, for a console that may have been
 * open since before a switch. Null when the caller may not ask.
 */
export async function readLabelPlayersSwitched(
  sessionId: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<boolean | null> {
  const id = normaliseId(sessionId);
  if (!id) return null;
  const actor = await deps.requireLabelActor({ sessionId: id });
  if (!actor) return null;
  try {
    const state = await readSessionUploadState(deps.createAdminClient(), id);
    return state.playersSwitched;
  } catch {
    return null;
  }
}

// ── Kept with the session ────────────────────────────────────────────────────

export async function writeLabelUploadEdits(params: {
  supabase: AdminClient;
  sessionId: unknown;
  patch: unknown;
  /** Whether the caller may set what the next vendor run is sent. */
  admin: boolean;
}): Promise<LabelUploadWriteResult> {
  const { supabase } = params;
  const id = normaliseId(params.sessionId);
  if (!id) return { error: "Invalid session id." };
  const parsed = parseUploadEditsPatch(params.patch);
  if ("error" in parsed) return parsed;
  if (parsed.patch.nextAnalysis && !params.admin) {
    return { error: ADMIN_ONLY_FIELD };
  }
  const refused = await checkSessionOpen(supabase, id);
  if (refused) return { error: refused };

  // Merged into what is stored, and written only over what was read: two
  // picks in a row both land, and one made in another tab is not lost.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await supabase
      .from("label_sessions")
      .select("upload_edits, updated_at, job_id")
      .eq("id", id)
      .maybeSingle<{
        upload_edits: unknown;
        updated_at: string;
        job_id: string | null;
      }>();
    if (error || !data) {
      return { error: "Could not read the session. Nothing was changed." };
    }
    const next = mergeUploadEdits(
      readUploadEdits(data.upload_edits),
      parsed.patch,
    );
    if (parsed.patch.nextAnalysis) {
      // One end may be corrected alone: the other is what the job was sent.
      const { data: job, error: jobError } = data.job_id
        ? await supabase
            .from("processing_jobs")
            .select("start_time_seconds, end_time_seconds")
            .eq("id", data.job_id)
            .maybeSingle<{
              start_time_seconds: number | string | null;
              end_time_seconds: number | string | null;
            }>()
        : { data: null, error: null };
      if (jobError) {
        return { error: "Could not read the analysis. Nothing was changed." };
      }
      const start = Number(
        next.nextAnalysis?.start ?? job?.start_time_seconds ?? 0,
      );
      const end = next.nextAnalysis?.end ?? job?.end_time_seconds ?? null;
      if (end !== null && Number(end) <= start) {
        return { error: "The end must come after the start." };
      }
    }
    const { data: written, error: writeError } = await supabase
      .from("label_sessions")
      .update({ upload_edits: next })
      .eq("id", id)
      .eq("status", "labelling")
      .eq("updated_at", data.updated_at)
      .select("id");
    if (writeError) {
      return { error: `Could not save the change: ${writeError.message}` };
    }
    if (written && written.length > 0) return { ok: true };
  }
  return { error: RACED };
}

export function saveLabelUploadEdits(
  sessionId: unknown,
  patch: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<LabelUploadWriteResult> {
  return gated<object>(
    deps,
    (supabase, actor) =>
      writeLabelUploadEdits({
        supabase,
        sessionId,
        patch,
        admin: actor.kind === "admin",
      }),
    "save the change",
    { sessionId: targetId(sessionId) },
  );
}

// ── The match record ─────────────────────────────────────────────────────────

/** The only `matches` fields the card writes. Never a player, never a name. */
const MATCH_FIELDS = new Set([
  "score",
  "format",
  "tournament_name",
  "round",
  "date",
  "match_type",
  "court_type",
]);

interface StoredMatch {
  id: string;
  score: MatchScore | null;
  format: MatchFormat | null;
  event_entry_id: string | null;
  program_id: string | null;
  match_type: string | null;
  round: string | null;
  verified: boolean | null;
  scouting: boolean | null;
}

export async function writeLabelMatchFields(params: {
  supabase: AdminClient;
  sessionId: unknown;
  patch: unknown;
}): Promise<LabelUploadWriteResult> {
  const { supabase } = params;
  const id = normaliseId(params.sessionId);
  if (!id) return { error: "Invalid session id." };
  if (
    !params.patch ||
    typeof params.patch !== "object" ||
    Array.isArray(params.patch)
  ) {
    return { error: "The change must be an object." };
  }
  const body = params.patch as Record<string, unknown>;
  const stray = Object.keys(body).find((key) => !MATCH_FIELDS.has(key));
  if (stray) return { error: `"${stray}" is not a field this card saves.` };
  if (Object.keys(body).length === 0) return { error: "Nothing to change." };
  const refused = await checkSessionOpen(supabase, id);
  if (refused) return { error: refused };

  const { data: session, error: sessionError } = await supabase
    .from("label_sessions")
    .select("match_id, kind")
    .eq("id", id)
    .maybeSingle<{ match_id: string; kind: string }>();
  if (sessionError || !session) {
    return { error: "Could not read the session. Nothing was changed." };
  }
  if (session.kind !== "analyst") {
    return { error: "A practice copy can't change its match." };
  }
  const { data: match, error: matchError } = await supabase
    .from("matches")
    .select(
      "id, score, format, event_entry_id, program_id, match_type, round, verified, scouting",
    )
    .eq("id", session.match_id)
    .maybeSingle<StoredMatch>();
  if (matchError || !match) {
    return { error: "Could not read the match. Nothing was changed." };
  }
  if (match.verified && ("score" in body || "format" in body)) {
    return { error: VERIFIED };
  }

  const result = normalizeMatchPatch(body, {
    score: match.score,
    format: match.format,
    linked: match.event_entry_id !== null,
    // See the header: the format may change here on an analysed match.
    analyzed: false,
    teamMatch: match.program_id !== null,
    matchType: match.match_type,
    round: match.round,
    scouting: isScoutingMatch(match),
  });
  if (!result.ok) return { error: result.error };

  const { data: written, error } = await supabase
    .from("matches")
    .update(result.update)
    .eq("id", match.id)
    .select("id");
  if (error) return { error: `Could not save the match: ${error.message}` };
  if (!written || written.length === 0) {
    return { error: "Could not save the match. Nothing was changed." };
  }
  return { ok: true };
}

export function saveLabelMatchFields(
  sessionId: unknown,
  patch: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<LabelUploadWriteResult> {
  return gated<object>(
    deps,
    (supabase, actor) =>
      actor.kind === "admin"
        ? writeLabelMatchFields({ supabase, sessionId, patch })
        : Promise.resolve({ error: ADMIN_ONLY_FIELD }),
    "save the match",
    { sessionId: targetId(sessionId) },
  );
}

// ── Reads ────────────────────────────────────────────────────────────────────

export interface SessionUploadState {
  playersSwitched: boolean;
  switchedBy: "admin" | "labeller" | null;
  edits: ReturnType<typeof readUploadEdits>;
}

const NO_STATE: SessionUploadState = {
  playersSwitched: false,
  switchedBy: null,
  edits: {},
};

/** The columns are not there yet: the migration has not run. */
const UNDEFINED_COLUMN = "42703";

const UPLOAD_STATE_COLUMNS =
  "players_switched, players_switched_by, upload_edits";

interface UploadStateRow {
  players_switched: boolean | null;
  players_switched_by: "admin" | "labeller" | null;
  upload_edits: unknown;
}

function stateOf(row: UploadStateRow | null): SessionUploadState {
  if (!row) return NO_STATE;
  return {
    playersSwitched: row.players_switched === true,
    switchedBy: row.players_switched_by ?? null,
    edits: readUploadEdits(row.upload_edits),
  };
}

/**
 * A session's switch and corrections. A read of its own rather than part of
 * the shared row read, so the console opens — as it always did — on a database
 * the migration has not reached. Any other failure is the caller's to handle:
 * a switch read as "no" would turn the marks the wrong way round.
 */
export async function readSessionUploadState(
  db: AdminClient,
  sessionId: string,
): Promise<SessionUploadState> {
  const { data, error } = await db
    .from("label_sessions")
    .select(UPLOAD_STATE_COLUMNS)
    .eq("id", sessionId)
    .maybeSingle<UploadStateRow>();
  if (error) {
    if (error.code === UNDEFINED_COLUMN) return NO_STATE;
    throw new Error(`Could not read the session: ${error.message}`);
  }
  return stateOf(data);
}

/**
 * The same, for the job a resend starts from: its analyst session's switch and
 * corrections, or none. Scoped to the job, not the match — a resent job
 * carries the corrected answers on its own row, and turning those a second
 * time would put the players back the wrong way round.
 */
export async function readJobUploadState(
  db: AdminClient,
  jobId: string,
): Promise<{ data: SessionUploadState; error: string | null }> {
  const { data, error } = await db
    .from("label_sessions")
    .select(UPLOAD_STATE_COLUMNS)
    .eq("job_id", jobId)
    .eq("kind", "analyst")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<UploadStateRow>();
  if (error && error.code !== UNDEFINED_COLUMN) {
    return { data: NO_STATE, error: error.message };
  }
  return { data: stateOf(data), error: null };
}
