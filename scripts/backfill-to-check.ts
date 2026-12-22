/**
 * Give video matches analysed before `matches.to_check` existed their
 * "N to check" count, so the report's flag and the Matches list say the
 * number the Check room does. One-off.
 *
 *   npx tsx scripts/backfill-to-check.ts              # dry run: counts, writes nothing
 *   npx tsx scripts/backfill-to-check.ts --apply
 *   npx tsx scripts/backfill-to-check.ts --apply --match <id>
 *
 * - Only matches whose `to_check` is still null are read, so a count a save
 *   or a publish has already written is never replaced. Safe to re-run.
 * - It writes one column, `matches.to_check`, and nothing else: the count is
 *   `countToCheck()`, the same one a publish stores.
 * - A match with no points to count from is listed and left null.
 *
 * Env (the shell wins over the local env file): NEXT_PUBLIC_SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "./lib/env";
import { countToCheck } from "../src/lib/services/labels/to-check";
import type { AdminClient } from "../src/lib/supabase/admin";

loadEnvLocal();

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const at = args.indexOf("--match");
const ONLY_MATCH = at >= 0 ? args[at + 1] : null;

async function main(): Promise<void> {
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
    .select("id, player1_name, player2_name, verified, program_id")
    .eq("source_provider", "splitstep")
    .is("to_check", null)
    .order("date", { ascending: true });
  if (ONLY_MATCH) query = query.eq("id", ONLY_MATCH);
  const { data: matches, error } = await query.returns<
    {
      id: string;
      player1_name: string | null;
      player2_name: string | null;
      verified: boolean | null;
      program_id: string | null;
    }[]
  >();
  if (error) throw new Error(error.message);

  console.log(
    `${APPLY ? "APPLY" : "Dry run"}: ${matches.length} video matches with no count\n`,
  );
  let stored = 0;
  let empty = 0;
  let failed = 0;
  for (const match of matches) {
    const who = `${match.player1_name ?? "?"} v ${match.player2_name ?? "?"}`;
    const kind = `${match.program_id ? "team" : "personal"}${match.verified ? ", verified" : ""}`;
    try {
      const { left } = await countToCheck(db, match.id);
      if (left === null) {
        empty += 1;
        console.log(`  ${match.id}  no points      ${who} (${kind})`);
        continue;
      }
      if (APPLY) {
        const { error: writeError } = await db
          .from("matches")
          .update({ to_check: left })
          .eq("id", match.id)
          .is("to_check", null);
        if (writeError) throw new Error(writeError.message);
      }
      stored += 1;
      console.log(
        `  ${match.id}  ${String(left).padStart(3)} to check  ${who} (${kind})`,
      );
    } catch (thrown) {
      failed += 1;
      console.log(
        `  ${match.id}  FAILED         ${who}: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
      );
    }
  }
  console.log(
    `\n${APPLY ? "Stored" : "Would store"} ${stored}; ${empty} with no points left null; ${failed} failed.`,
  );
  if (!APPLY) console.log("Nothing was written. Pass --apply to store.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
