"use server";

/**
 * The upload wizard's duplicate check: does the uploader, or the team this
 * upload is for, already have this match?
 *
 * Read as the signed-in person and nobody else. The `matches` read runs under
 * their own row security, so it returns only matches they can already open —
 * a player never learns of a team's scouting film this way — and the upload
 * moment comes from `match_analysis_states()`, the same session-level read the
 * match page uses for a job that is somebody else's. No service role.
 *
 * Scope: a team upload looks across the program's matches; a personal one
 * looks at the uploader's own program-less matches. The rule itself — same
 * two players, same day — is `duplicateMatches()`.
 *
 * Never throws and never refuses: this feeds a warning, so any failure is
 * "nothing found" and the upload goes on as it would have.
 */

import { isUuid } from "@/lib/admin/validation";
import { matchDay } from "@/lib/data/match-day";
import {
  duplicateMatches,
  sameVideoLength,
  uploadStands,
  type DuplicateCandidate,
} from "@/lib/matches/duplicate-match";
import { createClient } from "@/lib/supabase/server";

export interface DuplicateMatchFound {
  /** The newest match it looks like. */
  matchId: string;
  /** When that match was uploaded, ISO; null when no upload moment was kept. */
  uploadedAt: string | null;
  /** The picked video is the same length as that match's. */
  sameLength: boolean;
  /** How many matches on file it looks like. */
  count: number;
}

/** The most candidates one day's read brings back. */
const DAY_LIMIT = 200;

export async function findDuplicateMatch(input: {
  /** The program the upload is for, or null for a personal one. */
  programId: string | null;
  playerName: string;
  opponentName: string;
  date: string;
  durationMs: number;
}): Promise<DuplicateMatchFound | null> {
  try {
    const day = matchDay(input.date);
    if (!day) return null;
    if (!input.playerName?.trim() || !input.opponentName?.trim()) return null;
    if (input.programId !== null && !isUuid(input.programId)) return null;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    // `matches.date` keeps the day in its UTC date part.
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    let read = supabase
      .from("matches")
      .select("id, player1_name, player2_name, date, duration")
      .gte("date", `${day}T00:00:00Z`)
      .lt("date", next.toISOString())
      .limit(DAY_LIMIT);
    read = input.programId
      ? read.eq("program_id", input.programId)
      : read.is("program_id", null).eq("created_by", user.id);
    const { data, error } = await read.returns<DuplicateCandidate[]>();
    if (error || !data) return null;

    const query = {
      playerName: input.playerName,
      opponentName: input.opponentName,
      date: day,
      durationMs: Number(input.durationMs) || 0,
    };
    const named = duplicateMatches(data, query);
    if (named.length === 0) return null;

    // Each match's jobs: the first one's moment is when it was uploaded, and
    // their statuses say whether that upload still stands. An import has no
    // job, which only costs the sentence its "5 h ago".
    const uploaded = new Map<string, string>();
    const statuses = new Map<string, string[]>();
    const states = await supabase.rpc("match_analysis_states", {
      p_match_ids: named.map((row) => row.id),
    });
    for (const state of (states.data ?? []) as {
      match_id: string;
      status: string;
      created_at: string | null;
    }[]) {
      statuses.set(state.match_id, [
        ...(statuses.get(state.match_id) ?? []),
        state.status,
      ]);
      if (!state.created_at) continue;
      const held = uploaded.get(state.match_id);
      if (!held || state.created_at < held) {
        uploaded.set(state.match_id, state.created_at);
      }
    }

    const found = named.filter((row) =>
      uploadStands(statuses.get(row.id) ?? []),
    );
    if (found.length === 0) return null;

    const newest = [...found].sort((a, b) =>
      (uploaded.get(b.id) ?? "").localeCompare(uploaded.get(a.id) ?? ""),
    )[0];
    return {
      matchId: newest.id,
      uploadedAt: uploaded.get(newest.id) ?? null,
      sameLength: sameVideoLength(newest, query),
      count: found.length,
    };
  } catch {
    return null;
  }
}
