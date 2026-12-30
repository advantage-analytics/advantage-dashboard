/**
 * Measure ball heights for matches that already have a ball-paths file, so
 * their shots get the high-ball and lob labels.
 *
 * Calls the same `storeShotHeights()` the webhook calls. Safe to re-run: a
 * match's heights are replaced, never added to. Prints what it would do and
 * writes nothing unless `--apply` is given.
 *
 * Run from repo root:
 *   npx tsx scripts/shot-heights.ts                        # every match, dry run
 *   npx tsx scripts/shot-heights.ts --match <uuid> --apply
 *   npx tsx scripts/shot-heights.ts --apply
 *
 * Requires in .env.local: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 */

import { readFileSync } from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { storeShotHeights } from "@/lib/services/splitstep/shot-heights-store";

// Minimal .env.local loader, matching scripts/splitstep-ball-paths.ts.
try {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    const [, k, v] = match;
    if (!process.env[k]) process.env[k] = v.replace(/^["']|["']$/g, "").trim();
  }
} catch {
  // Fine when the variables are already exported in the environment.
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Matches measured side by side. */
const LANES = 4;

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const matchFlag = args.indexOf("--match");
  const onlyMatch = matchFlag === -1 ? null : (args[matchFlag + 1] ?? "");
  // Refuse rather than widen to every match.
  if (onlyMatch !== null && !UUID.test(onlyMatch)) {
    console.error(`--match needs a match uuid; got "${onlyMatch}".`);
    process.exit(1);
  }

  const supabase = createAdminClient();
  let matchIds = onlyMatch ? [onlyMatch] : [];
  if (!onlyMatch) {
    const { data, error } = await supabase
      .from("processing_jobs")
      .select("match_id")
      .eq("status", "completed")
      .not("match_id", "is", null);
    if (error) throw new Error(`could not list jobs: ${error.message}`);
    matchIds = [...new Set(data.map((job) => job.match_id as string))];
  }
  console.log(`${matchIds.length} match(es)${apply ? "" : ", dry run"}`);

  const counts: Record<string, number> = {};
  const queue = [...matchIds];
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        const outcome = await storeShotHeights({
          supabase,
          matchId: id,
          dryRun: !apply,
        });
        counts[outcome.status] = (counts[outcome.status] ?? 0) + 1;
        console.log(`  ${id}  ${JSON.stringify(outcome)}`);
      }
    }),
  );

  console.log(JSON.stringify(counts));
  if (counts.failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
