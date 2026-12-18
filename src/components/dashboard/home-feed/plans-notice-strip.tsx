import Link from "next/link";
import { Info } from "lucide-react";
import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";

/**
 * Personal Home's December note: the free beta hours end December 31.
 *
 * Grey, because it is a fact and nothing is wrong yet. One line, never
 * wrapped (`reference/primitives.md`, notice strips): `truncate` guards a
 * narrow viewport, the copy itself fits the column. The page shows it only
 * while `plansNoticeShowing()` holds. Copy approved by Cj, 2026-11-26; its
 * second sentence follows the January lineup (2026-12-18): Free buys no extra
 * hours, so the way on after the free match is a plan or one verified match.
 */
export function PlansNoticeStrip() {
  return (
    <div className={noteStripCls} role="note">
      <Info
        className={`${noteIconCls} text-[var(--ink-400)]`}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate">
        <b className="font-medium text-[var(--ink-900)]">
          Free beta hours end December 31.
        </b>{" "}
        From January 1, your next match is on us, then a plan or a verified
        match.
      </span>
      <Link
        href="/dashboard/settings/plan"
        className={`${TEXT_LINK_CLASS} shrink-0 font-medium`}
      >
        See plans →
      </Link>
    </div>
  );
}
