import type { ReactNode } from "react";
import { Binoculars, Calendar, Swords } from "lucide-react";

/**
 * The facts line's icons, one per kind of fact: `MatchReportFacts` draws them
 * beside the words and the report's skeleton beside its bars, so the two
 * cannot drift. `status` has none here: its icon says how far the match's
 * numbers are checked, which a skeleton cannot know.
 */
const FACT_ICON = "size-[13px] shrink-0 text-[var(--ink-700)]";

/**
 * One of our own icons, drawn from its file as a mask so it takes the line's
 * ink: an `<img>` keeps the grey it was saved in, and read lighter than the
 * Lucide icons beside it.
 */
function AssetIcon({ src }: { src: string }) {
  const mask = `url("${src}") center / contain no-repeat`;
  return (
    <span
      aria-hidden="true"
      className="size-[13px] shrink-0 bg-[var(--ink-700)]"
      style={{ mask, WebkitMask: mask }}
    />
  );
}

export const FACT_ICONS = {
  points: <Swords className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />,
  date: <Calendar className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />,
  event: <AssetIcon src="/icons/tournament-icon.svg" />,
  court: <AssetIcon src="/icons/tennis-court-icon.svg" />,
  /** The film is of two players who are both somebody else's. */
  scouting: (
    <Binoculars className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />
  ),
} satisfies Record<string, ReactNode>;

export type FactKind = keyof typeof FACT_ICONS | "status";
