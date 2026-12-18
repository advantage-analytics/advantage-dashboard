import Link from "next/link";
import { ArrowRight } from "lucide-react";

import {
  FlatPresent,
  GiftTile,
} from "@/components/dashboard/settings/gift-tile";
import { FREE_MATCH_HOURS } from "@/lib/billing/plans";
import { advButton } from "@/lib/ui/adv-button";

/**
 * Settings › Plan for a Free account whose first match is still unused: the
 * free match as a gift (layout "Tile"), in place of the Video hours card. Its
 * Upload button is the page's only primary while it shows; the plan row's
 * Choose a plan steps down to outline (`buildPlanPage`'s `freeMatchOpen`).
 */
export function FirstMatchTile() {
  return (
    <GiftTile
      label="Your first match, free"
      art={<FlatPresent className="w-[70px]" />}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-title text-[var(--ink-900)]">
          Your first match is on us
        </h2>
        <p className="max-w-[52ch] text-[13px] leading-[1.55] text-[var(--ink-600)]">
          Up to {FREE_MATCH_HOURS} hours of video, read point by point by
          Advantage Intelligence. Yours once, no card or plan.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          href="/dashboard/matches/new"
          className={advButton("primary", "sm")}
        >
          Upload your first match
          <ArrowRight className="size-3.5" strokeWidth={1.5} aria-hidden />
        </Link>
        <span className="text-[12px] text-[var(--ink-600)]">
          We email you when it&apos;s ready
        </span>
      </div>
    </GiftTile>
  );
}
