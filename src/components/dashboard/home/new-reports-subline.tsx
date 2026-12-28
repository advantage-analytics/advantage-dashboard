"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import { isAnalysisReady } from "@/lib/data/match-analysis";
import { loadOpenedReportIds } from "@/lib/data/report-views";
import { unseenReportIds } from "@/lib/ui/seen-reports";

/**
 * The greeting row's "N new report(s) →" link, or the day-zero help line.
 *
 * "New" is a report this account has not opened (`match_report_views`, with
 * this browser's own memory beside it — see `seen-reports.ts`), read by a
 * small, self-contained fetch rather than threaded down from the server.
 */
export function NewReportsSubline({
  userId,
  fallback,
}: {
  userId: string;
  fallback: string;
}) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const supabase = createClient();
      const { data } = await supabase
        .from("matches")
        .select("id")
        .eq("created_by", userId)
        // AND no program. `/dashboard` is the personal home — same predicate as
        // the matches list (`matches/page.tsx`), for the same reason:
        // `matches.program_id` is nullable precisely so "no program" is the
        // personal workspace.
        .is("program_id", null)
        .order("date", { ascending: false })
        .limit(50);
      const ids = (data ?? []).map((m) => m.id);
      if (ids.length === 0) {
        if (!cancelled) setCount(0);
        return;
      }
      const [analysis, opened] = await Promise.all([
        loadMatchAnalysis(supabase, ids),
        loadOpenedReportIds(supabase, ids),
      ]);
      const openedIds = new Set(opened);
      const readyIds = ids.filter((id) => {
        if (openedIds.has(id)) return false;
        const a = analysis.get(id);
        return a ? isAnalysisReady(a.status) : true; // no job row = imported/manual, already ready
      });
      if (!cancelled) setCount(unseenReportIds(readyIds).length);
    }
    load();
    const handler = () => load();
    window.addEventListener("match-processed", handler);
    return () => {
      cancelled = true;
      window.removeEventListener("match-processed", handler);
    };
  }, [userId]);

  // An empty-but-present span still reserves its `gap-3` slot in the row
  // above the date, pushing it right of where the greeting title starts.
  // Only render the fallback when there's actually text to show.
  if (!count)
    return fallback ? <span className="text-body-sm">{fallback}</span> : null;

  return (
    <Link
      href="/dashboard/matches"
      className="text-[11px] font-medium transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)]"
      style={{ color: "var(--blue)" }}
    >
      {count} new report{count === 1 ? "" : "s"} →
    </Link>
  );
}
