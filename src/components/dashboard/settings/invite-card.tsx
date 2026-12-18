"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import {
  GiftTile,
  GivePresent,
} from "@/components/dashboard/settings/gift-tile";
import {
  CODE_DISCOUNT_PERCENT,
  INVITE_REWARD_HOURS,
  INVITE_REWARDS_PER_YEAR,
} from "@/lib/billing/plans";
import { advButton } from "@/lib/ui/adv-button";
import type { InviteCardView } from "@/lib/data/invite-view";

/**
 * Settings › Plan's last card (personal workspace only), the gift tile
 * "10% off, distilled" (picked 2026-12-16): a title, one sentence, and one
 * row — Copy your link, the code, and how many of this year's
 * `INVITE_REWARDS_PER_YEAR` friends have earned the inviter hours. A friend's
 * code takes 10% off their plan for 12 months; the inviter gets
 * `INVITE_REWARD_HOURS` verified hours when that friend's first subscription
 * payment clears.
 */
export function InviteCard({ view }: { view: InviteCardView }) {
  const [copied, setCopied] = useState<"yes" | "refused" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`https://${view.link}`);
      setCopied("yes");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), 2000);
    } catch {
      // Shown instead, to select by hand.
      setCopied("refused");
    }
  };

  return (
    <GiftTile
      label={`Give ${CODE_DISCOUNT_PERCENT}% off, get a match on us`}
      art={
        <GivePresent
          className="w-[88px] translate-x-1"
          percent={CODE_DISCOUNT_PERCENT}
        />
      }
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-title text-[var(--ink-900)]">
          Give {CODE_DISCOUNT_PERCENT}% off, get a match on us
        </h2>
        <p className="max-w-[52ch] text-[13px] leading-[1.55] text-[var(--ink-600)]">
          Friends get {CODE_DISCOUNT_PERCENT}% off their plan for a year. You
          get {INVITE_REWARD_HOURS} verified hours for each one who subscribes.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          aria-live="polite"
          onClick={() => void copy()}
          className={advButton("outline", "sm")}
        >
          {copied === "yes" ? (
            <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
          {copied === "yes" ? "Link copied" : "Copy your link"}
        </button>
        <span className="text-[12px] text-[var(--ink-600)]">
          or code{" "}
          <span className="font-medium tracking-[0.4px] text-[var(--ink-900)]">
            {view.code}
          </span>
        </span>
        <span className="ml-auto text-[12px] text-[var(--ink-600)] tabular-nums">
          {view.paidThisYear} of {INVITE_REWARDS_PER_YEAR} friends this year
        </span>
      </div>
      {copied === "refused" && (
        <span className="mono text-[12px] text-[var(--ink-700)] select-all">
          https://{view.link}
        </span>
      )}
    </GiftTile>
  );
}
