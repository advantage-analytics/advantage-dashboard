/**
 * Bring `matches.to_check`, the stored "N to check", in line with what the
 * Check room counts, so the report's flag and the Matches list say its number.
 *
 *   npx tsx scripts/backfill-to-check.ts                # dry run: writes nothing
 *   npx tsx scripts/backfill-to-check.ts --recount      # dry run, stored counts too
 *   npx tsx scripts/backfill-to-check.ts [--recount] [--match <id>] --apply
 *
 * - By default only matches whose `to_check` is null are read: the ones
 *   analysed before the column existed.
 * - `--recount` also counts again where a count is stored, and lists the old
 *   and new numbers. Run it when the room starts asking about something new
 *   (the volley question did), since a stored count is otherwise only
 *   replaced by the match's next save. It leaves out matches Verified by
 *   Advantage and matches waiting on a labeller, where the player is shown
 *   that instead of a count. APPLY ONLY ONCE THE SITE COUNTS THE SAME WAY:
 *   until that release is live, the room there disagrees with the new number.
 * - It writes one column, `matches.to_check`, and nothing else: the count is
 *   `countToCheck()`, the same one a publish stores. A count that changed
 *   while this ran is left alone. Safe to re-run.
 * - A match with no points to count from is listed and left as it is.
 *
 * Env (the shell wins over the local env file): NEXT_PUBLIC_SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "./lib/env";
import {
  backfillCounts,
  parseOptions,
  pendingMatches,
  type CompletedJob,
} from "./lib/to-check-backfill";
import { chunksOf } from "../src/lib/services/labels/chunks";
import { countToCheck } from "../src/lib/services/labels/to-check";
import type { AdminClient } from "../src/lib/supabase/admin";

loadEnvLocal();

interface Row {
  id: string;
  player1_name: string | null;
  player2_name: string | null;
  verified: boolean | null;
  program_id: string | null;
  cleaned_at: string | null;
  to_check: number | null;
}

/** The matches among `ids` waiting on a labeller. Throws on a failed read. */
async function readPending(
  db: AdminClient,
  ids: readonly string[],
): Promise<Set<string>> {
  const jobs: CompletedJob[] = [];
  const held = new Set<string>();
  for (const batch of chunksOf(ids, 100)) {
    const [completed, sessions] = await Promise.all([
      db
        .from("processing_jobs")
        .select(
          "id, match_id, completed_at, start_time_seconds, end_time_seconds, billable_seconds",
        )
        .in("match_id", batch)
        .eq("status", "completed")
        .not("completed_at", "is", null)
        .returns<CompletedJob[]>(),
      db
        .from("label_sessions")
        .select("match_id")
        .in("match_id", batch)
        .eq("kind", "analyst")
        .in("status", ["labelling", "submitted"])
        .not("assigned_to", "is", null)
        .returns<{ match_id: string }[]>(),
    ]);
    const error = completed.error ?? sessions.error;
    if (error) throw new Error(error.message);
    jobs.push(...(completed.data ?? []));
    for (const row of sessions.data ?? []) held.add(row.match_id);
  }
  const { data: todo, error } = await db
    .from("label_todo")
    .select("job_id")
    .returns<{ job_id: string }[]>();
  if (error) throw new Error(error.message);
  return pendingMatches({
    jobs,
    held,
    todoJobs: new Set(todo.map((row) => row.job_id)),
  });
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
    );
    process.exit(1);
  }
  const db = createClient(url, key, {
    auth: { persistSession: false },
  }) as unknown as AdminClient;

  let query = db
    .from("matches")
    .select(
      "id, player1_name, player2_name, verified, program_id, cleaned_at, to_check",
    )
    .eq("source_provider", "splitstep")
    .order("date", { ascending: true });
  if (!options.recount) query = query.is("to_check", null);
  if (options.match) query = query.eq("id", options.match);
  const { data: matches, error } = await query.returns<Row[]>();
  if (error) throw new Error(error.message);
  const pending = options.recount
    ? await readPending(
        db,
        matches.map((match) => match.id),
      )
    : new Set<string>();

  console.log(
    `${options.apply ? "APPLY" : "Dry run"}: ${matches.length} video matches${options.recount ? "" : " with no count"}\n`,
  );
  const totals = await backfillCounts(matches, pending, options, {
    count: async (id) => (await countToCheck(db, id)).left,
    store: async (id, left, was) => {
      const write = db.from("matches").update({ to_check: left }).eq("id", id);
      const { data, error: writeError } = await (
        was === null ? write.is("to_check", null) : write.eq("to_check", was)
      ).select("id");
      if (writeError) throw new Error(writeError.message);
      return data.length > 0;
    },
    log: (match, words) => {
      const kind = [
        match.program_id ? "team" : "personal",
        match.verified && "verified",
        match.cleaned_at && "checked",
      ]
        .filter(Boolean)
        .join(", ");
      console.log(
        `  ${match.id}  ${words.padEnd(14)}  ${match.player1_name ?? "?"} v ${match.player2_name ?? "?"} (${kind})`,
      );
    },
  });

  console.log(
    `\n${options.apply ? "Stored" : "Would store"} ${totals.filled + totals.raised + totals.lowered}: ${totals.filled} with no count before, ${totals.raised} raised, ${totals.lowered} lowered.`,
  );
  console.log(
    `Left alone: ${totals.same} already right, ${totals.empty} with no points, ${totals.verified} verified, ${totals.pending} waiting on a labeller, ${totals.moved} changed meanwhile, ${totals.failed} failed.`,
  );
  if (!options.apply)
    console.log("Nothing was written. Pass --apply to store.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
