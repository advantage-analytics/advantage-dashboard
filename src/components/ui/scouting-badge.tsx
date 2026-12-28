import { Binoculars } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * "Scouting", beside the scouting profile's title (design frame 2d): a grey
 * state pill at 22px with Lucide's `Binoculars`, the glyph the app uses for
 * scouting and nothing else. The match page says it in its facts line
 * instead (`MatchReportFacts`). Grey like every state pill: it names what the
 * page is, and is not an action.
 */
export function ScoutingBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--surface-subtle)] px-2.5 text-[11px] font-medium whitespace-nowrap text-[var(--ink-700)]",
        className,
      )}
    >
      <Binoculars
        className="size-3 text-[var(--ink-500)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      Scouting
    </span>
  );
}
