"use client";

import { useState, useTransition } from "react";

import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { Tally } from "@/lib/services/labels/compare";

import { useCleanRequest } from "./clean-request-context";
import type { CleanSession } from "./use-clean-session";

const LINK =
  "underline underline-offset-[3px] text-white/75 transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none disabled:opacity-50";

function pct({ agree, of }: Tally): string {
  return of === 0 ? "—" : `${Math.round((agree / of) * 100)}%`;
}

/** Compare mode's start (admins): load an analyst's labels and score against them. */
export function useStartCompare(session: CleanSession, matchId: string) {
  const { loadCompare } = useCleanRequest();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const start = loadCompare
    ? () =>
        startTransition(async () => {
          setError(null);
          const read = await loadCompare(matchId);
          if (!read.ok) return setError(read.error);
          session.startCompare(read.analysis, read.truth, read.calls);
        })
    : undefined;
  return { start, message: pending ? "Loading the analyst’s labels…" : error };
}

/**
 * Clean match, compare mode (prototype, admins): under the list's header, how
 * the rows agree with the analyst's final labels against how the analysis
 * did. Otherwise nothing, unless there is something to say: a refused edit,
 * or compare mode on its way.
 */
export function CleanCompareStrip({
  session,
  message,
  onGoToPoint,
}: {
  session: CleanSession;
  message: string | null;
  onGoToPoint: (pointId: string) => void;
}) {
  const [at, setAt] = useState(0);
  const compare = session.compare;

  const words = session.notice ?? (compare ? null : message);
  if (words) {
    return (
      <p
        role="status"
        className={`${RAIL_TONE_CLASS.dark} px-3.5 py-2 text-[11px] text-[var(--rail-amber)]`}
      >
        {words}
      </p>
    );
  }
  if (!compare) return null;

  const { yours, analysis } = compare;
  const rows: [string, Tally, Tally][] = [
    ["Winners", yours.winners, analysis.winners],
    ["Endings", yours.endings, analysis.endings],
    ["Games", yours.games, analysis.games],
    ["Rallies", yours.rallies, analysis.rallies],
  ];
  const diffs = yours.differences;
  const next = () => {
    if (diffs.length === 0) return;
    const i = at % diffs.length;
    onGoToPoint(diffs[i].pointId);
    setAt(i + 1);
  };
  return (
    <div className="flex flex-col gap-1.5 px-3.5 py-2 text-[11px] text-white/50">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          Against the analyst’s labels · {yours.points.yours} of{" "}
          {yours.points.analyst} points
        </span>
        <button
          type="button"
          className={LINK}
          onClick={next}
          disabled={diffs.length === 0}
        >
          {diffs.length === 0
            ? "No differences"
            : `Next difference · ${diffs.length}`}
        </button>
        <button type="button" className={LINK} onClick={session.stopCompare}>
          Stop
        </button>
      </div>
      <div className="grid grid-cols-4 gap-3 text-[10px] whitespace-nowrap">
        {rows.map(([label, mine, was]) => (
          <ChromeTooltip
            key={label}
            label={`${label}: you ${mine.agree} of ${mine.of}, the analysis ${was.agree} of ${was.of}`}
            side="bottom"
          >
            <span className="flex flex-col gap-0.5">
              <span className="text-white/40">{label}</span>
              <span className="inline-flex items-baseline gap-1 font-mono">
                <span
                  className={
                    mine.agree > was.agree
                      ? "text-[color-mix(in_oklab,var(--success)_65%,white)]"
                      : mine.agree < was.agree
                        ? "text-[color-mix(in_oklab,var(--danger)_60%,white)]"
                        : "text-white/80"
                  }
                >
                  {pct(mine)}
                </span>
                <span className="text-white/30">from {pct(was)}</span>
              </span>
            </span>
          </ChromeTooltip>
        ))}
      </div>
    </div>
  );
}
