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
 * second sentence names every way on a Free account has (2026-12-21): a
 * plan, extra hours, or one verified match. It shows in every
 * personal Home, paying and team members included, so it promises nothing
 * only some of them get (a Free account's first match is Settings › Plan's).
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
        {/* One string: `tests/video-hours-card.spec.ts` pins the sentence. */}
        {
          "From January 1, analyzing a match needs a plan, extra hours or a verified match."
        }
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
