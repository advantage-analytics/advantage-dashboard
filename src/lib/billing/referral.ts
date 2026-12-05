/**
 * The `?ref=CODE` an affiliate link carries, kept in a cookie until the
 * account it brought in is created (docs/plans/affiliate-program.md,
 * "Attribution"; board 1/1b).
 *
 * The proxy writes the cookie on any page request with a well-formed
 * `?ref=` and never redirects. A later link replaces an earlier one (last
 * click). The cookie names a code and, for a coach or creator link that said
 * `&plan=player-pro`, the plan; it grants nothing. The server looks the code
 * up when the account is created (`referral-claim.ts`), and an unknown or
 * inactive code is dropped there, silently.
 *
 * Client-safe and pure.
 */

import { personalPlanIdFrom } from "./plans";
import type { PlanIntent } from "./plan-intent";

export const REFERRAL_COOKIE = "ref";
/** 90 days. */
export const REFERRAL_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

/** The same shape `affiliates.code` accepts (`affiliates_code_check`). */
export const CODE_PATTERN = /^[A-Za-z0-9_-]{2,40}$/;

/** The plans a coach or creator link may name; anything else is Player. */
type ReferralPlan = "player" | "player-pro";

export interface Referral {
  code: string;
  /** Set only when the link named Player Pro. */
  plan: ReferralPlan | null;
}

function one(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/** A well-formed code, or null. Case is kept; lookup ignores it. */
export function parseReferralCode(value: unknown): string | null {
  const code = one(value);
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  return CODE_PATTERN.test(trimmed) ? trimmed : null;
}

function parseReferralPlan(value: unknown): ReferralPlan | null {
  const plan = personalPlanIdFrom(one(value));
  return plan === "player-pro" ? plan : null;
}

/** The referral a page URL's query carries, or null. */
export function referralFromSearchParams(
  params: URLSearchParams,
): Referral | null {
  const code = parseReferralCode(params.get("ref"));
  if (!code) return null;
  return { code, plan: parseReferralPlan(params.get("plan")) };
}

/** The cookie's value: `CODE` or `CODE.player-pro`. */
export function encodeReferral(referral: Referral): string {
  return referral.plan ? `${referral.code}.${referral.plan}` : referral.code;
}

export function decodeReferral(
  value: string | null | undefined,
): Referral | null {
  if (!value) return null;
  const at = value.indexOf(".");
  const code = parseReferralCode(at === -1 ? value : value.slice(0, at));
  if (!code) return null;
  return {
    code,
    plan: at === -1 ? null : parseReferralPlan(value.slice(at + 1)),
  };
}

/**
 * Where a referred account's onboarding should end: a coach or creator link
 * opens checkout on Player, monthly (or the plan the link named); a player's
 * invite link, and no link, land as usual (Cj, 2026-12-03, board 1b).
 */
export function referralPlanIntent(
  affiliateType: string | null | undefined,
  plan: ReferralPlan | null,
): PlanIntent | null {
  if (affiliateType !== "coach" && affiliateType !== "creator") return null;
  return { plan: plan ?? "player", period: "monthly" };
}
