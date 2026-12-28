import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PendingBar } from "./pending";

/** The lists a profile is reached from: its trail's first crumb. */
const ROOTS = {
  roster: { href: "/dashboard/team/roster", label: "Roster" },
  opponents: { href: "/dashboard/opponents", label: "Opponents" },
};

/**
 * The header while a player's page is on its way: `Roster ›` or `Opponents ›` as
 * itself, then a bar for the name and one for "3 / 9", where
 * `profile-header-slot.tsx` puts them. Its own file, so the header does not
 * pull in the switcher's menu.
 */
export function ProfileTrailPending({ from }: { from: keyof typeof ROOTS }) {
  const root = ROOTS[from];
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex min-w-0 items-center gap-0.5 text-[11px]"
    >
      <Link
        href={root.href}
        className="shrink-0 text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:text-[#525252]"
      >
        {root.label}
      </Link>
      <ChevronRight
        className="h-3 w-3 shrink-0 text-[#CCCCCC]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="flex h-[26px] items-center gap-3 pl-1">
        <PendingBar className="h-2.5 w-24" />
        <PendingBar className="h-2.5 w-6" />
      </span>
    </nav>
  );
}
