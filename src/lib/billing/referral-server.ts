import { cookies } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";

import { planIntentHref } from "./plan-intent";
import { plansOnSale } from "./plans";
import {
  REFERRAL_COOKIE,
  decodeReferral,
  referralPlanIntent,
} from "./referral";
import { claimReferral, type ReferralAccount } from "./referral-claim";

/**
 * The cookie half of a referral — server only (a Server Action or a Route
 * Handler). See `referral.ts` for the cookie and `referral-claim.ts` for the
 * rules a save follows.
 */

/**
 * Save the referral the browser carries, on the sign-in after sign-up. A
 * Route Handler passes the cookie it read off its request; a Server Action
 * leaves it out and the cookie store is read.
 */
export async function rememberReferral(
  account: ReferralAccount,
  cookieValue?: string | null,
): Promise<void> {
  const raw =
    cookieValue !== undefined
      ? cookieValue
      : (await cookies()).get(REFERRAL_COOKIE)?.value;
  const referral = decodeReferral(raw);
  if (!referral) return;
  await claimReferral(createAdminClient(), account, referral);
}

/**
 * Before onboarding stamps `onboarded_at`: save the referral if the sign-in
 * did not, and return where a coach or creator referral lands — Settings ›
 * Plan with checkout on Player (or Player Pro), monthly — or null. The cookie
 * stays until `clearReferral()`, so a failed save can be retried.
 */
export async function referralPlanHref(
  account: ReferralAccount,
): Promise<string | null> {
  const referral = decodeReferral(
    (await cookies()).get(REFERRAL_COOKIE)?.value,
  );
  const type = await claimReferral(createAdminClient(), account, referral);
  const intent = referralPlanIntent(type, referral?.plan ?? null);
  return intent && plansOnSale() ? planIntentHref(intent) : null;
}

/** Once onboarding has finished: the referral has done its job. */
export async function clearReferral(): Promise<void> {
  const store = await cookies();
  if (store.get(REFERRAL_COOKIE) !== undefined) {
    store.set(REFERRAL_COOKIE, "", { path: "/", maxAge: 0 });
  }
}
