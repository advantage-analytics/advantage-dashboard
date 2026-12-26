"use client";

import { AdvSwitch } from "@/components/ui/adv-switch";
import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import { VERIFY_SWITCH_LABEL, type VerifyOffer } from "./verify-offer";

/**
 * The last step's verify card (pricing 2027, option E), under the match's
 * fields: a switch for Player and Free, the same card on and locked for
 * Player Verified and a team. What it says comes from `verifyOffer()`.
 */
export function VerifySwitchCard({
  offer,
  onChange,
}: {
  offer: VerifyOffer;
  onChange: (on: boolean) => void;
}) {
  if (offer.kind === "none") return null;
  const locked = offer.kind === "locked";
  return (
    <section className="mt-8 flex items-center justify-between gap-6 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-900)]">
          {offer.title} <VerifiedMark size={13} />
        </span>
        <span className="text-[12px] text-[var(--ink-600)]">{offer.line}</span>
      </div>
      <AdvSwitch
        checked={locked ? true : offer.on}
        onCheckedChange={onChange}
        disabled={locked}
        label={locked ? "Verified by Advantage, included" : VERIFY_SWITCH_LABEL}
      />
    </section>
  );
}
