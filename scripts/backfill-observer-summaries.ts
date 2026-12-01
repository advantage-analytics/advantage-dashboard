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
 *   a summary, the old value is put back.
 * - A match with a blank player name is listed and never touched.
 * - Safe to re-run: only matches still missing an observer text are read.
 *
 * Env (the shell wins over the local env file): NEXT_PUBLIC_SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "./lib/env";
import {
  bestInsights,
  blankNames,
  losesSummary,
  missingSeats,
  type Insights,
  type MatchRow,
} from "./lib/observer-backfill";

loadEnvLocal();

const args = process.argv.slice(2);
const KNOWN = new Set(["--apply", "--shared", "--match", "--limit", "--delay"]);
for (const arg of args) {
  if (arg.startsWith("--") && !KNOWN.has(arg)) {
    throw new Error(`Unknown option ${arg}`);
  }
}
function option(name: string): string | null {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const value = args[at + 1];
  if (!value || value.startsWith("--"))
    throw new Error(`${name} needs a value`);
  return value;
}
const APPLY = args.includes("--apply");
const SHARED_ONLY = args.includes("--shared");
const ONLY_MATCH = option("--match");
const LIMIT = Number(option("--limit") ?? Infinity);
const DELAY_S = Number(option("--delay") ?? 20);
if (!(LIMIT > 0)) throw new Error("--limit needs a positive number");
if (!(DELAY_S >= 5)) throw new Error("--delay needs at least 5 seconds");

const ATTEMPTS = 3;
const FAILED_CALL_WAIT_S = 60;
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
async function callFunction(matchId: string): Promise<string | null> {
  const { error } = await db.functions.invoke("generate-insights", {
    body: { matchId },
  });
  if (!error) return null;
  const response = (error as { context?: unknown }).context;
  if (response instanceof Response) {
    const body = (await response.text().catch(() => "")).slice(0, 300);
    return `HTTP ${response.status} ${body}`;
  }
  return error instanceof Error ? error.message : String(error);
}

type Result = {
  matchId: string;
  result:
    "written" | "partial" | "restored" | "unchanged" | "skipped" | "error";
  attempts: number;
  stillMissing?: string[];
  detail?: string;
};

async function backfill(target: Row, outDir: string): Promise<Result> {
  const matchId = target.id;
  const start = await readMatch(matchId);
  if (missingSeats(start.insights).length === 0) {
    return { matchId, result: "skipped", attempts: 0, detail: "already done" };
  }
  if (blankNames(start).length > 0) {
    return { matchId, result: "skipped", attempts: 0, detail: "blank name" };
  }
  const before = start.insights;
  writeFileSync(
    join(outDir, `${matchId}.json`),
    JSON.stringify({ matchId, insights: before }, null, 2),
  );

  const answers: Insights[] = [];
  const errors: string[] = [];
  let last = before;
  let attempts = 0;
  while (attempts < ATTEMPTS) {
    attempts += 1;
    const error = await callFunction(matchId);
    if (error) errors.push(error);
    // The row is the truth, not the response: a call that timed out on our
    // side may still have written.
    const now = (await readMatch(matchId)).insights;
    if (!isDeepStrictEqual(now, last)) {
      answers.push(now);
      last = now;
      if (missingSeats(now).length === 0 && !losesSummary(before, now)) break;
    }
    if (attempts < ATTEMPTS) await sleep(error ? FAILED_CALL_WAIT_S : DELAY_S);
  }

  const keep = bestInsights(before, answers);
  if (!isDeepStrictEqual(keep, last)) {
    const current = (await readMatch(matchId)).insights;
    if (!isDeepStrictEqual(current, last)) {
      throw new Error("something else wrote this match's insights; left as is");
    }
    const { data, error } = await db
      .from("matches")
      .update({ insights: keep })
      .eq("id", matchId)
      .select("id");
    if (error || data?.length !== 1) {
      throw new Error(
        `could not put a value back: ${error?.message ?? "no row"}`,
      );
    }
  }

  const stillMissing = missingSeats(keep);
  const gained = !isDeepStrictEqual(keep, before);
  return {
    matchId,
    result: gained
      ? stillMissing.length === 0
        ? "written"
        : "partial"
      : answers.length > 0
        ? "restored"
        : errors.length > 0
          ? "error"
          : "unchanged",
    attempts,
    ...(stillMissing.length > 0 && { stillMissing }),
    ...(errors.length > 0 && { detail: errors.join(" | ") }),
  };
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
  const inFlight = await all<{ match_id: string | null }>((from, to) =>
    db
      .from("processing_jobs")
      .select("match_id")
      .in("status", IN_FLIGHT)
      .order("id")
      .range(from, to),
  );
  const shared = new Set(links.map((link) => link.match_id));
  const busy = new Set(inFlight.map((job) => job.match_id));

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
    let result: Result;
    try {
      result = await backfill(match, outDir);
    } catch (err) {
      result = {
        matchId: match.id,
        result: "error",
        attempts: 0,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
    appendFileSync(
      join(outDir, "log.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`,
    );
    console.log(
      `${index + 1}/${chosen.length}  ${result.matchId}  ${result.result}  attempts ${result.attempts}${result.stillMissing ? `  missing ${result.stillMissing.join(", ")}` : ""}${result.detail ? `  ${result.detail}` : ""}`,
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
    if (index < chosen.length - 1 && result.attempts > 0) await sleep(DELAY_S);
  }
  console.log(`\n${JSON.stringify(tally)}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
