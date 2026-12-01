/**
 * Give matches summarised before the observer voice existed their
 * `observer_summary`, so a share link (`/m/[token]`) shows one. One-off.
 *
 *   npx tsx scripts/backfill-observer-summaries.ts                     # dry run: lists the matches, writes nothing
 *   npx tsx scripts/backfill-observer-summaries.ts --apply --match <id>
 *   npx tsx scripts/backfill-observer-summaries.ts --apply --shared    # only matches with a share link
 *   npx tsx scripts/backfill-observer-summaries.ts --apply [--limit 10] [--delay 20]
 *
 * It re-runs the deployed `generate-insights` function for each match, which
 * REPLACES the whole `matches.insights` value: the player's own summary,
 * strengths and weaknesses are written again along with the observer text.
 * (The two voices must come from one answer, or they say different things.)
 *
 * - A dry run calls nothing and shows no new wording: the function has no
 *   preview, it writes what it generates.
 * - One match at a time, `--delay` seconds (default 20) between calls; a rate
 *   limit or failed call waits longer. Three failed matches in a row stop it.
 * - The value before is saved first, in
 *   ~/Desktop/advantage-observer-backfill/<stamp>/<match-id>.json — outside
 *   the repo, since it is players' data. `log.jsonl` beside it has one line
 *   per match.
 * - The function drops an observer text that breaks its rules, so a match is
 *   asked for up to three times. If no answer gains one, or every answer lost
 *   a summary, the old value is put back. A value this run did not write is
 *   never replaced by that: the put-back names the value it expects to find.
 * - A match with a blank player name is listed and never touched.
 * - Safe to re-run: only matches still missing an observer text are read.
 *
 * Env (the shell wins over the local env file): NEXT_PUBLIC_SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "./lib/env";
import {
  backfillMatch,
  blankNames,
  FAILED_CALL_WAIT_S,
  isPermanent,
  missingSeats,
  parseOptions,
  type Answer,
  type BackfillResult,
  type Insights,
  type MatchRow,
} from "./lib/observer-backfill";

loadEnvLocal();

const {
  apply: APPLY,
  sharedOnly: SHARED_ONLY,
  match: ONLY_MATCH,
  limit: LIMIT,
  delaySeconds: DELAY_S,
} = parseOptions(process.argv.slice(2));

const STOP_AFTER_FAILURES = 3;
const IN_FLIGHT = [
  "pending",
  "uploading",
  "uploaded",
  "submitting",
  "queued",
  "processing",
  "deriving",
];

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  throw new Error(
    "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed",
  );
}
const db = createClient(url, key, { auth: { persistSession: false } });

const COLUMNS = "id, date, player1_name, player2_name, program_id, insights";
interface Row extends MatchRow {
  date: string | null;
  program_id: string | null;
}

const sleep = (seconds: number) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Every row of a select, paged: the API answers at most 1000 at a time. */
async function all<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data as T[]));
    if ((data as T[]).length < 1000) return rows;
  }
}

async function readMatch(id: string): Promise<Row> {
  const { data, error } = await db
    .from("matches")
    .select(COLUMNS)
    .eq("id", id)
    .single();
  if (error) throw new Error(`could not read the match: ${error.message}`);
  return data as Row;
}

/** The HTTP body's own message where there is one, so a refusal is legible. */
async function generate(matchId: string): Promise<Answer> {
  const { data, error } = await db.functions.invoke("generate-insights", {
    body: { matchId },
  });
  if (!error) return { insights: data.insights as Insights };
  const response = (error as { context?: unknown }).context;
  if (response instanceof Response) {
    const body = (await response.text().catch(() => "")).slice(0, 300);
    return {
      error: `HTTP ${response.status} ${body}`,
      permanent: isPermanent(response.status),
    };
  }
  return {
    error: error instanceof Error ? error.message : String(error),
    permanent: false,
  };
}

async function inFlight(matchId: string): Promise<boolean> {
  const { data, error } = await db
    .from("processing_jobs")
    .select("id")
    .eq("match_id", matchId)
    .in("status", IN_FLIGHT)
    .limit(1);
  if (error) throw new Error(`could not read the jobs: ${error.message}`);
  return data.length > 0;
}

/** The old value is in the WHERE clause, so a change in between is kept. */
async function swap(
  matchId: string,
  from: Insights,
  to: Insights,
): Promise<boolean> {
  const { data, error } = await db
    .from("matches")
    .update({ insights: to })
    .eq("id", matchId)
    .eq("insights", JSON.stringify(from))
    .select("id");
  if (error) throw new Error(`could not write: ${error.message}`);
  return data.length === 1;
}

function backfill(matchId: string, outDir: string): Promise<BackfillResult> {
  return backfillMatch(
    {
      read: () => readMatch(matchId),
      inFlight: () => inFlight(matchId),
      backup: (insights) => {
        const file = join(outDir, `${matchId}.json`);
        writeFileSync(file, JSON.stringify({ matchId, insights }, null, 2));
        return file;
      },
      generate: () => generate(matchId),
      swap: (from, to) => swap(matchId, from, to),
      wait: sleep,
    },
    DELAY_S,
  );
}

async function main() {
  const matches = await all<Row>((from, to) =>
    db
      .from("matches")
      .select(COLUMNS)
      .not("insights", "is", null)
      .order("date", { ascending: false })
      .order("id")
      .range(from, to),
  );
  const links = await all<{ match_id: string }>((from, to) =>
    db
      .from("match_share_links")
      .select("match_id")
      .order("token")
      .range(from, to),
  );
  const jobs = await all<{ match_id: string | null }>((from, to) =>
    db
      .from("processing_jobs")
      .select("match_id")
      .in("status", IN_FLIGHT)
      .order("id")
      .range(from, to),
  );
  const shared = new Set(links.map((link) => link.match_id));
  const busy = new Set(jobs.map((job) => job.match_id));

  const missing = matches.filter((m) => missingSeats(m.insights).length > 0);
  const unnamed = matches.filter((m) => blankNames(m).length > 0);
  const eligible = missing.filter(
    (m) => blankNames(m).length === 0 && !busy.has(m.id),
  );
  const chosen = eligible
    .filter((m) => !ONLY_MATCH || m.id === ONLY_MATCH)
    .filter((m) => !SHARED_ONLY || shared.has(m.id))
    // Matches someone has a link to first: those are the pages that are wrong.
    .sort((a, b) => Number(shared.has(b.id)) - Number(shared.has(a.id)))
    .slice(0, LIMIT);

  console.log(
    `${matches.length} summarised matches; ${missing.length} with no observer summary (${missing.filter((m) => shared.has(m.id)).length} of them shared).`,
  );
  console.log(`Blank player name: ${unnamed.length}`);
  for (const m of unnamed)
    console.log(`  ${m.id}  ${blankNames(m).join(", ")}`);
  for (const m of missing.filter((row) => busy.has(row.id))) {
    console.log(`Skipped, analysis in flight: ${m.id}`);
  }
  if (ONLY_MATCH && chosen.length === 0) {
    throw new Error(`${ONLY_MATCH} is not one of them`);
  }

  console.log(`\n${APPLY ? "Rewriting" : "Would rewrite"} ${chosen.length}:`);
  for (const m of chosen) {
    console.log(
      `  ${m.id}  ${m.date?.slice(0, 10) ?? "no date   "}  ${shared.has(m.id) ? "shared" : "      "}  ${m.program_id ? "team    " : "personal"}  ${m.player1_name} v ${m.player2_name}  [${missingSeats(m.insights).join(", ")}]`,
    );
  }
  if (!APPLY) {
    console.log("\nDry run: nothing was called or written. --apply runs it.");
    return;
  }

  const outDir = join(
    homedir(),
    "Desktop",
    "advantage-observer-backfill",
    new Date().toISOString().replace(/[:.]/g, "-"),
  );
  mkdirSync(outDir, { recursive: true });
  console.log(`\nBackups and log: ${outDir}\n`);

  const tally: Record<string, number> = {};
  let failuresInARow = 0;
  for (const [index, match] of chosen.entries()) {
    let result: BackfillResult;
    try {
      result = await backfill(match.id, outDir);
    } catch (err) {
      result = {
        result: "error",
        attempts: 0,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
    appendFileSync(
      join(outDir, "log.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), matchId: match.id, ...result })}\n`,
    );
    console.log(
      `${index + 1}/${chosen.length}  ${match.id}  ${result.result}  attempts ${result.attempts}${result.stillMissing ? `  missing ${result.stillMissing.join(", ")}` : ""}${result.detail ? `  ${result.detail}` : ""}`,
    );
    tally[result.result] = (tally[result.result] ?? 0) + 1;

    const failed = result.result === "error";
    failuresInARow = failed ? failuresInARow + 1 : 0;
    if (failuresInARow >= STOP_AFTER_FAILURES) {
      console.error(
        `Stopped: ${failuresInARow} matches in a row failed. Run it again to carry on.`,
      );
      process.exitCode = 1;
      break;
    }
    if (index < chosen.length - 1 && result.result !== "skipped") {
      await sleep(failed ? FAILED_CALL_WAIT_S : DELAY_S);
    }
  }
  console.log(`\n${JSON.stringify(tally)}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
