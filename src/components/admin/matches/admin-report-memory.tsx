"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import {
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";
import {
  isFact,
  measureReportFacts,
  type FactShape,
} from "@/components/dashboard/matches/match-detail/report-facts-memory";

/**
 * What an admin's view of one match last drew that its skeleton cannot know
 * before the match is read: whether the rail had a Video row, whether the
 * title had the label link, and the facts line. Kept per match on this device,
 * under no workspace: an admin reads from none.
 */
interface AdminReportShape {
  video: boolean;
  label: boolean;
  facts: FactShape[];
}

const SURFACE = "admin-report";

function isAdminReportShape(value: unknown): value is AdminReportShape {
  const shape = value as AdminReportShape | null;
  return (
    !!shape &&
    typeof shape.video === "boolean" &&
    typeof shape.label === "boolean" &&
    Array.isArray(shape.facts) &&
    shape.facts.length <= 6 &&
    shape.facts.every(isFact)
  );
}

export function useRecalledAdminReport(): AdminReportShape | undefined {
  const { matchId } = useParams<{ matchId?: string }>();
  return useRecalledShape(SURFACE, matchId ?? "", isAdminReportShape);
}

/** Rendered by the loaded report. Draws nothing. */
export function RememberAdminReport({
  matchId,
  video,
  label,
}: {
  matchId: string;
  video: boolean;
  label: boolean;
}) {
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      const facts = measureReportFacts();
      if (!live || !facts) return;
      rememberShape(SURFACE, matchId, {
        video,
        label,
        facts,
      } satisfies AdminReportShape);
    });
    return () => {
      live = false;
    };
  }, [matchId, video, label]);
  return null;
}
