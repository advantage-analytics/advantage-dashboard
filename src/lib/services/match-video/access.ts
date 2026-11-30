/**
 * Who may see a match's video and its files — asked once, here, for every
 * route that serves them.
 *
 * {@link authorizeMatchVisibility} is sign-in, then the match through the
 * caller's OWN client, so RLS decides whether it exists for them.
 *
 * Dependency-injected (`MatchVideoAccessDeps`) so the refusal ladder runs in a
 * spec with no session and no database. {@link matchVideoAccessDeps} is the
 * production wiring; route files call it with the real Supabase client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { fail, ok, type MatchVideoResult } from "@/lib/match-video/types";

/* -------------------------------------------------------------------------
 * Shapes
 * ---------------------------------------------------------------------- */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A syntactically valid UUID — the only shape a match id has. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** The columns of `matches` every access decision reads. */
export interface VisibleMatchRow {
  id: string;
  created_by: string | null;
  /** NULL is a personal match; a program id is a team match. */
  program_id: string | null;
  source_provider: string | null;
}

export interface MatchVideoAccessDeps {
  /** The signed-in login, or null. */
  currentUserId(): Promise<string | null>;
  /**
   * The match by id through the CALLER's client, so RLS answers "does this
   * exist for you" — never the service role, which would answer for
   * everyone. `error` is a failed read, distinct from an absent row.
   */
  loadVisibleMatch(
    matchId: string,
  ): Promise<{ match: VisibleMatchRow | null; error: string | null }>;
}

/** The session's identity. Never a request field. */
export interface MatchVideoActor {
  readonly id: string;
}

/** Sign-in and RLS visibility passed. Enough to read; never enough to write. */
export interface MatchVisibilityAccess {
  readonly actor: MatchVideoActor;
  readonly match: VisibleMatchRow;
}

/* -------------------------------------------------------------------------
 * Checks
 * ---------------------------------------------------------------------- */

const LOG = "[match-video-access]";

/**
 * Sign-in, then visibility.
 *
 * A malformed id is refused before any read: it cannot name a row, and a
 * non-UUID against a uuid column is a database error, not a lookup. Absent
 * and invisible are the same 404, because telling a stranger that an id
 * exists is itself a disclosure. A failed read is a 503, not a 404 — the row
 * may well be there, and "not available" would send the person away instead
 * of asking them to retry.
 */
export async function authorizeMatchVisibility(
  matchId: string,
  deps: MatchVideoAccessDeps,
): Promise<MatchVideoResult<MatchVisibilityAccess>> {
  const userId = await deps.currentUserId();
  if (!userId) return fail("unauthenticated", "no_session");

  if (!isUuid(matchId)) return fail("match_not_found", "malformed_match_id");

  const { match, error } = await deps.loadVisibleMatch(matchId);
  if (error) {
    console.error(`${LOG} could not read match`, { matchId, error });
    return fail("storage_unavailable", "match_read_failed");
  }
  if (!match) return fail("match_not_found", "not_visible");

  return ok({ actor: { id: userId }, match });
}

/* -------------------------------------------------------------------------
 * Production wiring
 * ---------------------------------------------------------------------- */

/**
 * The real seams: the cookie session client for sign-in and the RLS read.
 * Takes the client as an argument rather than importing `next/headers`
 * itself, so this module stays importable from a spec.
 *
 * `matches` is read with the caller's client on purpose. Its select policy
 * ("created or played in", plus program members) is the visibility rule; the
 * service role would see every row and turn a 404 into a 403 for strangers.
 */
export function matchVideoAccessDeps(input: {
  supabase: SupabaseClient;
}): MatchVideoAccessDeps {
  return {
    async currentUserId() {
      const {
        data: { user },
        error,
      } = await input.supabase.auth.getUser();
      return error || !user ? null : user.id;
    },

    async loadVisibleMatch(matchId) {
      const { data, error } = await input.supabase
        .from("matches")
        .select("id, created_by, program_id, source_provider")
        .eq("id", matchId)
        .maybeSingle();
      return {
        match: (data as VisibleMatchRow | null) ?? null,
        error: error?.message ?? null,
      };
    },
  };
}
