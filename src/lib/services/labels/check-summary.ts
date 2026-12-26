import {
  summaryMarkOf,
  summaryStateOf,
  type SummaryMark,
} from "@/lib/data/summary-state";
import { readPointsVersion } from "@/lib/services/labels/clean-save";
import { requestMatchInsights } from "@/lib/services/splitstep/request-insights";
import type { AdminClient } from "@/lib/supabase/admin";

/**
 * The summary beside a check that saves as it goes (`summary-state.ts`):
 * marked as behind when a save moves the statistics, written again once.
 * Best effort throughout: the points and statistics are already in.
 */
const LOG = "[labels:summary]";

type Insights = Record<string, unknown> & {
  outdated?: SummaryMark;
  /** When the points this summary was written from were read. */
  written_at?: string;
};

async function readInsights(
  db: AdminClient,
  matchId: string,
): Promise<Insights | null> {
  const { data, error } = await db
    .from("matches")
    .select("insights")
    .eq("id", matchId)
    .maybeSingle<{ insights: Insights | null }>();
  if (error) throw new Error(error.message);
  return data?.insights ?? null;
}

/** Set the mark, or take it off with null. A match with no summary has none. */
async function setMark(
  db: AdminClient,
  matchId: string,
  change: (mark: SummaryMark | null) => SummaryMark | null,
  writtenAt?: string,
) {
  const insights = await readInsights(db, matchId);
  if (!insights) return;
  const { outdated: was, ...rest } = insights;
  const mark = change(summaryMarkOf(insights));
  // Said already, as every save of a check after its first finds it.
  if (!writtenAt && JSON.stringify(mark) === JSON.stringify(was ?? null)) {
    return;
  }
  const { error } = await db
    .from("matches")
    .update({
      insights: {
        ...rest,
        ...(writtenAt && { written_at: writtenAt }),
        ...(mark && { outdated: mark }),
      },
    })
    .eq("id", matchId);
  if (error) throw new Error(error.message);
}

const quietly = async (what: string, matchId: string, run: Promise<void>) => {
  try {
    await run;
  } catch (error) {
    console.error(`${LOG} ${what}`, {
      matchId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

/**
 * The statistics moved and the summary did not. The first such moment stays.
 * One being written goes on being written: the card keeps saying so, rather
 * than offering a second beside it, and it is marked as behind when it lands.
 */
export function markSummaryBehind(
  db: AdminClient,
  matchId: string,
  now: () => string = () => new Date().toISOString(),
): Promise<void> {
  return quietly(
    "not marked behind",
    matchId,
    setMark(db, matchId, (mark) => ({
      at: mark?.at ?? now(),
      ...(summaryStateOf({ outdated: mark }) === "writing" && {
        writing: mark!.writing,
        moved: true,
      }),
    })),
  );
}

export interface SummaryRead {
  /** What it is behind by, or null. */
  mark: SummaryMark | null;
  /** When it was last written from a check's fixes; null for an analysis's. */
  writtenAt: string | null;
  /** One should be written: none was, or it is behind and none is coming. */
  due: boolean;
}

/** The match's summary as it stands. Null when unreadable. */
export async function readSummary(
  db: AdminClient,
  matchId: string,
): Promise<SummaryRead | null> {
  try {
    const insights = await readInsights(db, matchId);
    const state = summaryStateOf(insights);
    return {
      mark: summaryMarkOf(insights),
      writtenAt: insights?.written_at ?? null,
      due:
        !insights ||
        state === "outdated" ||
        state === "failed" ||
        (state === "writing" && insights.outdated?.moved === true),
    };
  } catch {
    return null;
  }
}

/** The check the mark was made in was taken back: the summary is right again. */
export function clearSummaryMark(
  db: AdminClient,
  matchId: string,
): Promise<void> {
  return quietly(
    "mark not cleared",
    matchId,
    setMark(db, matchId, () => null),
  );
}

/** Say a new summary is on its way, for the report's card. */
export function markSummaryWriting(
  db: AdminClient,
  matchId: string,
): Promise<void> {
  const now = new Date().toISOString();
  return quietly(
    "not marked as being written",
    matchId,
    setMark(db, matchId, (mark) => ({ at: mark?.at ?? now, writing: now })),
  );
}

/**
 * Write the summary again. A save that lands while it is being written is not
 * in it, so the match is marked as behind again; one that fails leaves the
 * old summary, marked, with the report's link to try once more.
 * `markSummaryWriting` comes first, before the caller answers.
 */
export async function rewriteSummary(
  db: AdminClient,
  matchId: string,
): Promise<{ ok: boolean }> {
  const now = () => new Date().toISOString();
  const version = () => readPointsVersion(db, matchId).catch(() => null);
  const began = now();
  const before = await version();
  const { ok } = await requestMatchInsights({ supabase: db, matchId });
  const behind = (await version()) !== before;
  await quietly(
    "how it went not kept",
    matchId,
    setMark(
      db,
      matchId,
      (mark) => {
        if (!ok) return { at: mark?.at ?? now(), failed: true };
        return behind || mark ? { at: mark?.at ?? now() } : null;
      },
      ok ? began : undefined,
    ),
  );
  return { ok };
}
