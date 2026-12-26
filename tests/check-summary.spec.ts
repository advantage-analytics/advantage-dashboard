import { expect, test } from "@playwright/test";

import { summaryStateOf } from "@/lib/data/summary-state";
import {
  markSummaryBehind,
  markSummaryWriting,
  readSummary,
  rewriteSummary,
} from "@/lib/services/labels/check-summary";
import type { AdminClient } from "@/lib/supabase/admin";

/** The mark beside a match's summary, over a stand-in for its row. */
type Insights = Record<string, unknown> | null;

function match(insights: Insights, write: () => boolean = () => true) {
  const row = { insights, version: 1 };
  const db = {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data:
            table === "matches"
              ? { insights: row.insights }
              : { version: row.version },
          error: null,
        }),
        update: (next: { insights: Insights }) => ({
          eq: async () => {
            row.insights = next.insights;
            return { error: null };
          },
        }),
      };
      return chain;
    },
    functions: {
      // The function replaces the whole value.
      invoke: async () => {
        if (!write()) return { error: new Error("no") };
        row.insights = { player1: { summary: "new" } };
        return { error: null };
      },
    },
  } as unknown as AdminClient;
  return { row, db };
}

test("a match with no summary is due one; one that is current is not", async () => {
  expect((await readSummary(match(null).db, "m"))?.due).toBe(true);
  expect((await readSummary(match({ player1: {} }).db, "m"))?.due).toBe(false);
});

test("behind, being written, then written: when is kept, the mark is not", async () => {
  const { row, db } = match({ player1: { summary: "old" } });
  await markSummaryBehind(db, "m");
  expect((await readSummary(db, "m"))?.due).toBe(true);
  await markSummaryWriting(db, "m");
  expect(summaryStateOf(row.insights)).toBe("writing");
  expect((await readSummary(db, "m"))?.due).toBe(false);
  expect(await rewriteSummary(db, "m")).toEqual({ ok: true });
  expect(summaryStateOf(row.insights)).toBe("current");
  expect(row.insights).toMatchObject({ player1: { summary: "new" } });
  const written = (await readSummary(db, "m"))!.writtenAt;
  expect(written).not.toBeNull();
  // Marked again by a later save: Undo still knows it was written from fixes.
  await markSummaryBehind(db, "m");
  expect((await readSummary(db, "m"))!.writtenAt).toBe(written);
});

test("a save while it was being written leaves it behind; a failure says so", async () => {
  const moved = match({ player1: {} }, () => {
    moved.row.version += 1;
    return true;
  });
  await markSummaryWriting(moved.db, "m");
  await rewriteSummary(moved.db, "m");
  expect(summaryStateOf(moved.row.insights)).toBe("outdated");

  const failed = match({ player1: { summary: "old" } }, () => false);
  await markSummaryWriting(failed.db, "m");
  expect(await rewriteSummary(failed.db, "m")).toEqual({ ok: false });
  expect(summaryStateOf(failed.row.insights)).toBe("failed");
  expect(failed.row.insights).toMatchObject({ player1: { summary: "old" } });
  expect((await readSummary(failed.db, "m"))?.due).toBe(true);
});

test("a save while one is being written keeps saying so, and Finish still writes the rest", async () => {
  const { row, db } = match({ player1: { summary: "old" } });
  await markSummaryWriting(db, "m");
  await markSummaryBehind(db, "m");
  expect(summaryStateOf(row.insights)).toBe("writing");
  expect((await readSummary(db, "m"))?.due).toBe(true);
  // One asked for now has it all.
  await markSummaryWriting(db, "m");
  expect((await readSummary(db, "m"))?.due).toBe(false);
});
