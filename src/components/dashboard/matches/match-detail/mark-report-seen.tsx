"use client";

import { useEffect } from "react";
import { saveReportOpened } from "@/lib/data/report-views";
import { createClient } from "@/lib/supabase/client";
import { markReportSeen } from "@/lib/ui/seen-reports";

/** No UI — records that this report has been opened, so "New" clears. */
export function MarkReportSeen({ matchId }: { matchId: string }) {
  useEffect(() => {
    markReportSeen(matchId);
    void saveReportOpened(createClient(), matchId);
  }, [matchId]);
  return null;
}
