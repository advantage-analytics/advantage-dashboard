import {
  checkButtonClass,
  checkLabel,
  type CheckStanding,
} from "@/components/dashboard/matches/match-detail/film/check-bar";
import { cn } from "@/lib/utils";
import { PendingBar } from "./pending";

/** The check bar's box, loaded and pending (`clean-page-bar.tsx`). */
export const CHECK_BAR_CLASS =
  "flex h-14 shrink-0 items-center gap-2 border-t border-[var(--border-hairline)] pr-3 pl-4 text-[12px] text-[var(--ink-700)]";

/** "31 to check", on its way. */
export function CheckCountPending() {
  return <PendingBar className="h-2.5 w-16" />;
}

/**
 * The foot of the report's points list while the Video tab loads, for a
 * viewer whose list ends in one (`hasCheckBar`): the number is on its way,
 * the button beside it is drawn as the page will. Nothing here can be pressed
 * yet. Its own file, so a loading chunk does not pull in Check match.
 */
export function CheckBarPending({
  standing,
  pointOpen,
}: {
  standing: CheckStanding;
  pointOpen: boolean;
}) {
  return (
    <div data-check-bar="" className={CHECK_BAR_CLASS}>
      <span className="min-w-0 flex-1">
        <CheckCountPending />
      </span>
      <span className={cn(checkButtonClass(standing), "pointer-events-none")}>
        {checkLabel({ ...standing, pointOpen })}
      </span>
    </div>
  );
}
