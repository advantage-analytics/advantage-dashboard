/**
 * Settings › Plan's invite card (board 3) as data — pure, checked in
 * `tests/invite-card.spec.ts`. The loader is `invite-server.ts`.
 */

import { INVITE_REWARD_HOURS } from "@/lib/billing/plans";
import { shortDate } from "@/lib/data/admin-affiliates-view";
import type { AffiliateReferralRow } from "@/lib/services/affiliates/types";

/** An inviter-side bonus row: `ref:<friend>:inviter`. */
export interface InviterGrant {
  referral_grant_key: string;
  created_at: string;
}

export interface InviteRow {
  id: string;
  name: string;
  initials: string;
  /** "Subscribed Dec 1 · 2 verified hours added for you" or "Joined Nov 27 · on Free". */
  line: string;
  status: "Subscribed" | "Pending";
}

export interface InviteCardView {
  link: string;
  code: string;
  /** "2 verified hours earned"; null before the first. */
  earned: string | null;
  /** Friends whose first payment cleared. */
  paid: number;
  /**
   * Of those, the ones in the last 12 months: what the yearly cap of
   * `INVITE_REWARDS_PER_YEAR` counts ("3 of 10 friends this year").
   */
  paidThisYear: number;
  invites: InviteRow[];
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]/gu, "").charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function inviteCardView(input: {
  link: string;
  code: string;
  referrals: readonly Pick<
    AffiliateReferralRow,
    "user_id" | "display_name" | "referred_at" | "plan"
  >[];
  grants: readonly InviterGrant[];
  /** For the 12-month count; the moment the card is read. */
  now?: Date;
}): InviteCardView {
  const yearAgo = new Date(input.now ?? new Date());
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const grantFor = new Map<string, string>();
  for (const grant of input.grants) {
    const friend = /^ref:(.+):inviter$/.exec(grant.referral_grant_key)?.[1];
    if (friend) grantFor.set(friend, grant.created_at);
  }
  const hours = grantFor.size;

  const invites = input.referrals
    .map((referral) => {
      const granted = grantFor.get(referral.user_id);
      const joined = referral.referred_at
        ? `Joined ${shortDate(referral.referred_at)}`
        : "Joined";
      const row: InviteRow = {
        id: referral.user_id,
        name: referral.display_name,
        initials: initials(referral.display_name),
        line: granted
          ? `Subscribed ${shortDate(granted)} · ${INVITE_REWARD_HOURS} verified hours added for you`
          : referral.plan === "free"
            ? `${joined} · on Free`
            : joined,
        status: granted ? "Subscribed" : "Pending",
      };
      return { row, at: granted ?? referral.referred_at ?? "" };
    })
    .sort(
      (a, b) =>
        Number(b.row.status === "Subscribed") -
          Number(a.row.status === "Subscribed") || a.at.localeCompare(b.at),
    )
    .map(({ row }) => row);

  return {
    link: input.link,
    code: input.code,
    earned:
      hours === 0
        ? null
        : `${hours * INVITE_REWARD_HOURS} verified hours earned`,
    paid: hours,
    paidThisYear: [...grantFor.values()].filter((at) => new Date(at) > yearAgo)
      .length,
    invites,
  };
}
