"use client";

import { useState, useTransition } from "react";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { Tally } from "@/lib/services/labels/compare";

import { useCleanRequest } from "./clean-request-context";
import type { CleanSession } from "./use-clean-session";

const LINK =
  "underline underline-offset-[3px] text-white/75 transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none disabled:opacity-50";

function pct({ agree, of }: Tally): string {
  return of === 0 ? "—" : `${Math.round((agree / of) * 100)}%`;
}

/**
 * Clean match, compare mode (prototype, admins): under the rail's header,
 * the line that starts a clean from the analysis an analyst already
 * labelled, and once started, how the rows agree with the analyst's final
 * labels against how the analysis did.
 */
export function CleanCompareStrip({
  session,
  matchId,
  onGoToPoint,
}: {
  session: CleanSession;
  matchId: string;
  onGoToPoint: (pointId: string) => void;
}) {
  const { loadCompare } = useCleanRequest();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const compare = session.compare;

  if (session.notice) {
    return (
      <p
        role="status"
        className="px-3.5 py-2 text-[11px] text-[var(--rail-amber)]"
      >
        {session.notice}
      </p>
    );
  }

  if (!compare) {
    return (
      <p className="flex items-center gap-2 px-3.5 py-2 text-[11px] text-white/50">
        <span className="min-w-0 flex-1">
          {error ?? "Prototype: changes last until you leave the page."}
        </span>
        {loadCompare ? (
          <button
            type="button"
            disabled={pending}
            className={LINK}
            onClick={() =>
              startTransition(async () => {
                setError(null);
                const read = await loadCompare(matchId);
                if (!read.ok) return setError(read.error);
                session.startCompare(read.analysis, read.truth);
                setAt(0);
              })
            }
          >
            {pending ? "Loading…" : "Compare with the analyst"}
          </button>
        ) : null}
      </p>
    );
  }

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
      <div className="flex items-center gap-3 font-mono text-[10px]">
        {rows.map(([label, mine, was]) => (
          <ChromeTooltip
            key={label}
            label={`${label}: you ${mine.agree} of ${mine.of}, the analysis ${was.agree} of ${was.of}`}
            side="bottom"
          >
            <span className="inline-flex items-baseline gap-1">
              <span className="text-white/40">{label}</span>
              <span
                className={
                  mine.agree > was.agree
                    ? "text-[#86EFAC]"
                    : mine.agree < was.agree
                      ? "text-[#FCA5A5]"
                      : "text-white/80"
                }
              >
                {pct(mine)}
              </span>
              <span className="text-white/30">from {pct(was)}</span>
            </span>
          </ChromeTooltip>
        ))}
      </div>
    </div>
  );
}
