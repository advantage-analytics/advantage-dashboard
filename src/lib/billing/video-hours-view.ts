/**
 * Settings › Plan's Video hours card, layout D (picked 2026-12-16).
 *
 * A subscriber holds two kinds of hours (`video_credits.kind`): AI and
 * verified. The plan's own kind leads — a big figure, a meter of the plan's
 * month, the reset day, and that kind's extra hours on one line. The other
 * kind is one quiet row under a hairline: its total, where it came from and
 * until when, and when it is used. Player leads with AI hours; Player
 * Verified flips it. A Player with no verified hours is told how to get a
 * match checked. Never one summed figure: the two kinds spend differently.
 *
 * Pure. `null` keeps the single-figure card (Free, the beta, an admin's or an
 * override's hours, a failed payment).
 */

import { formatHoursLong, isUnlimitedCap } from "@/lib/data/usage-format";
import {
  creditKindForPlan,
  usd,
  VERIFIED_HOUR_PRICE,
  type CreditKind,
  type PersonalPlanId,
} from "./plans";
import { hoursLeftLabel, utcDayLabel } from "./checkout-view";

/** One usable lot of extra hours: unspent, unexpired. */
export interface HoursLot {
  kind: CreditKind;
  seconds: number;
  /** ISO instant the lot expires. */
  expiresAt: string;
  /** `video_credits.source`: `purchase` or `grant`. */
  source: string | null;
  /** `video_credits.pack`: `match` for one paid verified match. */
  pack: string | null;
  /** `ref:<friend>:<side>` for an invite's hours. */
  referralKey: string | null;
  /** The friend whose subscription earned an inviter's hours, when known. */
  friendName?: string | null;
}

export interface VideoHoursInput {
  plan: PersonalPlanId;
  allowanceKind: string;
  capSeconds: number;
  /** Hours left in the plan's month, not counting extra hours. */
  planLeftSeconds: number;
  /** "Resets Feb 14" / "Ends Feb 14" for the plan's month, or null. */
  resetNote: string | null;
  /** The plan's last payment failed: the single-figure card says so. */
  pastDue: boolean;
  lots: readonly HoursLot[];
}

export interface HoursSource {
  /** "2h" */
  left: string;
  /** "From Sam Okafor's subscription" */
  label: string;
  /** "Until Jan 9, 2028" */
  until: string;
}

export interface VideoHoursSplit {
  lead: {
    verified: boolean;
    /** "4h 12m" — the plan's hours left plus this kind's extra hours. */
    total: string;
    /** "AI hours left" / "verified hours left" */
    unit: string;
    /** "Resets May 14", or null. */
    note: string | null;
    /** "3h 12m of 10h this month · 1h extra, until Mar 2, 2028" */
    line: string;
    /** The meter: the plan's month first, then each extra lot. */
    meter: { seconds: number; part: "plan" | "extra" }[];
    /** What a full meter means: the plan's month plus the extra hours. */
    meterOf: number;
  };
  other:
    | {
        verified: boolean;
        /** "2h verified" / "1h AI hours" */
        total: string;
        /** With one source it sits on the row; with more, a list under it. */
        sources: HoursSource[];
        /** "Used when Verify is on" / "Not used on Player Verified" */
        note: string;
      }
    | { empty: string }
    | null;
}

/** Where a lot came from, said the way the card says it. */
export function lotLabel(lot: HoursLot, plan: PersonalPlanId): string {
  if (lot.referralKey?.endsWith(":inviter")) {
    return lot.friendName
      ? `From ${lot.friendName}'s subscription`
      : "From a friend's subscription";
  }
  if (lot.referralKey?.startsWith("ref:")) return "From an invite";
  if (lot.pack === "match") return "Verified match";
  if (lot.source === "purchase") {
    if (lot.kind === creditKindForPlan(plan)) return "Extra hours";
    return lot.kind === "verified"
      ? "Kept from Player Verified"
      : "Extra hours kept from Player";
  }
  return "Added by Advantage";
}

function until(lot: HoursLot): string {
  const day = utcDayLabel(lot.expiresAt, true);
  return day ? `Until ${day}` : "";
}

/** "extra" for the plan's own extra hours; the label, lower-cased, else. */
function inlineLabel(label: string): string {
  if (label === "Extra hours") return "extra";
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function buildVideoHours(
  input: VideoHoursInput,
): VideoHoursSplit | null {
  if (input.plan === "free" || input.allowanceKind !== "plan") return null;
  if (input.pastDue || isUnlimitedCap(input.capSeconds)) return null;

  const leadKind = creditKindForPlan(input.plan);
  const leadVerified = leadKind === "verified";
  const usable = input.lots
    .filter((lot) => lot.seconds > 0)
    .toSorted((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  const extras = usable.filter((lot) => lot.kind === leadKind);
  const others = usable.filter((lot) => lot.kind !== leadKind);

  const planLeft = Math.max(0, input.planLeftSeconds);
  const extraSeconds = extras.reduce((sum, lot) => sum + lot.seconds, 0);
  const line = [
    `${hoursLeftLabel(planLeft)} of ${formatHoursLong(input.capSeconds)} this month`,
    ...extras.map((lot) => {
      const day = utcDayLabel(lot.expiresAt, true);
      return `${formatHoursLong(lot.seconds)} ${inlineLabel(lotLabel(lot, input.plan))}${day ? `, until ${day}` : ""}`;
    }),
  ].join(" · ");

  const lead: VideoHoursSplit["lead"] = {
    verified: leadVerified,
    total: hoursLeftLabel(planLeft + extraSeconds),
    unit: leadVerified ? "verified hours left" : "AI hours left",
    note: input.resetNote,
    line,
    meter: [
      { seconds: planLeft, part: "plan" },
      ...extras.map((lot) => ({
        seconds: lot.seconds,
        part: "extra" as const,
      })),
    ],
    meterOf: input.capSeconds + extraSeconds,
  };

  if (others.length === 0) {
    return {
      lead,
      other: leadVerified
        ? null
        : {
            empty: `No verified hours. Turn on Verify at upload to have a person check a match, ${usd(VERIFIED_HOUR_PRICE)} an hour of video.`,
          },
    };
  }

  const otherSeconds = others.reduce((sum, lot) => sum + lot.seconds, 0);
  return {
    lead,
    other: {
      verified: !leadVerified,
      total: `${formatHoursLong(otherSeconds)} ${leadVerified ? "AI hours" : "verified"}`,
      sources: others.map((lot) => ({
        left: formatHoursLong(lot.seconds),
        label: lotLabel(lot, input.plan),
        until: until(lot),
      })),
      note: leadVerified
        ? "Not used on Player Verified"
        : "Used when Verify is on",
    },
  };
}
