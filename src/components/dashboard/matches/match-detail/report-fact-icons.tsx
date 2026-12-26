import type { ReactNode } from "react";
import { Binoculars, Calendar, Swords } from "lucide-react";
import { AssetIcon } from "@/components/ui/asset-icon";

/**
 * The facts line's icons, one per kind of fact: `MatchReportFacts` draws them
 * beside the words and the report's skeleton beside its bars, so the two
 * cannot drift. `status` has none here: its icon says how far the match's
 * numbers are checked, which a skeleton cannot know.
 */
const FACT_ICON = "size-[13px] shrink-0 text-[var(--ink-700)]";

const ASSET_ICON = "size-[13px] bg-[var(--ink-700)]";

export const FACT_ICONS = {
  points: <Swords className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />,
  date: <Calendar className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />,
  event: <AssetIcon src="/icons/tournament-icon.svg" className={ASSET_ICON} />,
  court: (
    <AssetIcon src="/icons/tennis-court-icon.svg" className={ASSET_ICON} />
  ),
  /** The film is of two players who are both somebody else's. */
  scouting: (
    <Binoculars className={FACT_ICON} strokeWidth={1.5} aria-hidden="true" />
  ),
} satisfies Record<string, ReactNode>;

export type FactKind = keyof typeof FACT_ICONS | "status";
