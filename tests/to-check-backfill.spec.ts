import { expect, test } from "@playwright/test";
import {
  backfillCounts,
  parseOptions,
  pendingMatches,
  type CompletedJob,
  type CountedMatch,
} from "../scripts/lib/to-check-backfill";

/** `scripts/backfill-to-check.ts`: which counts it replaces, and with what. */

const row = (
  id: string,
  to_check: number | null,
  verified = false,
): CountedMatch => ({ id, to_check, verified });

async function run(
  matches: CountedMatch[],
  counts: Record<string, number | null>,
  options: { apply: boolean; recount: boolean },
  {
    pending = new Set<string>(),
    holds = true,
  }: { pending?: Set<string>; holds?: boolean } = {},
) {
  const stored: [string, number, number | null][] = [];
  const lines: string[] = [];
  const totals = await backfillCounts(matches, pending, options, {
    count: async (id) => {
      if (!(id in counts)) throw new Error("read failed");
      return counts[id];
    },
    store: async (id, left, was) => {
      stored.push([id, left, was]);
      return holds;
    },
    log: (match, words) => lines.push(`${match.id} ${words}`),
  });
  return { totals, stored, lines };
}

test("nothing is applied or recounted unless asked, and a typo stops it", () => {
  expect(parseOptions([])).toEqual({
    apply: false,
    recount: false,
    match: null,
  });
  expect(parseOptions(["--recount", "--match", "m1", "--apply"])).toEqual({
    apply: true,
    recount: true,
    match: "m1",
  });
  expect(() => parseOptions(["--aply"])).toThrow("Unknown argument");
  expect(() => parseOptions(["--match", "--apply"])).toThrow("needs an id");
});

test("a dry recount lists old and new and writes nothing", async () => {
  const { totals, stored, lines } = await run(
    [row("up", 4), row("down", 9), row("same", 2), row("new", null)],
    { up: 15, down: 7, same: 2, new: 0 },
    { apply: false, recount: true },
  );
  expect(stored).toEqual([]);
  expect(lines).toEqual([
    "up 4 -> 15",
    "down 9 -> 7",
    "same 2 same",
    "new none -> 0",
  ]);
  expect(totals).toMatchObject({ raised: 1, lowered: 1, same: 1, filled: 1 });
});

test("a stored count is only replaced by a recount", async () => {
  const matches = [row("old", 4), row("new", null)];
  const counts = { old: 15, new: 3 };
  const plain = await run(matches, counts, { apply: true, recount: false });
  expect(plain.stored).toEqual([["new", 3, null]]);
  const recount = await run(matches, counts, { apply: true, recount: true });
  expect(recount.stored).toEqual([
    ["old", 15, 4],
    ["new", 3, null],
  ]);
});

test("a recount leaves out verified matches and ones waiting on a labeller", async () => {
  const { totals, stored } = await run(
    [row("verified", 4, true), row("held", 4), row("open", 4)],
    { verified: 9, held: 9, open: 9 },
    { apply: true, recount: true },
    { pending: new Set(["held"]) },
  );
  expect(stored).toEqual([["open", 9, 4]]);
  expect(totals).toMatchObject({ verified: 1, pending: 1, raised: 1 });
});

test("no points, a failed read and a newer count all leave the match alone", async () => {
  const quiet = await run(
    [row("empty", 4), row("broken", 4)],
    { empty: null },
    { apply: true, recount: true },
  );
  expect(quiet.stored).toEqual([]);
  expect(quiet.totals).toMatchObject({ empty: 1, failed: 1, raised: 0 });
  const raced = await run(
    [row("raced", 4)],
    { raced: 15 },
    { apply: true, recount: true },
    { holds: false },
  );
  expect(raced.totals).toMatchObject({ moved: 1, raised: 0 });
});

test("a match waits on a labeller by the report's own rule", () => {
  const job = (
    id: string,
    match_id: string,
    day: number,
    billable_seconds = 60,
  ): CompletedJob => ({
    id,
    match_id,
    completed_at: `2026-12-0${day}T00:00:00Z`,
    start_time_seconds: null,
    end_time_seconds: null,
    billable_seconds,
  });
  const pending = pendingMatches({
    jobs: [
      job("j1", "held", 1),
      job("j2", "todo", 1),
      job("j3", "unheld", 1),
      job("j4", "no-video", 1, 0),
      // In To do on a job a later run replaced: not waiting.
      job("j6", "replaced", 2),
      job("j5", "replaced", 1),
    ],
    held: new Set(["held", "no-video"]),
    todoJobs: new Set(["j2", "j5"]),
  });
  expect([...pending].sort()).toEqual(["held", "todo"]);
});
