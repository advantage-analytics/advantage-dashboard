import { Binoculars } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * "Scouting", beside a page's title: the film is of two players who are both
 * somebody else's (`matches.scouting`). One badge for the scouting profile's
 * header and the match page's (design frames 2d and 3a) — a grey state pill
 * at 22px with Lucide's `Binoculars`, the glyph the app uses for scouting and
 * nothing else. Grey like every state pill: it names what the page is, and
 * is not an action.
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
