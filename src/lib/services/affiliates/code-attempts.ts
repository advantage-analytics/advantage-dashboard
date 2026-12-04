/**
 * The rate limit on typed checkout codes — server only. Each signed-in
 * account gets `CODE_ATTEMPTS_PER_HOUR` tries per rolling hour, counted in
 * `affiliate_code_attempts` by `take_affiliate_code_attempt()`
 * (20261204070000_affiliate_code_attempts.sql), so the limit holds across
 * serverless instances.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const CODE_ATTEMPTS_PER_HOUR = 10;

/** One attempt, and whether it is allowed. `false` means answer 429. */
export type CodeAttemptLimiter = (userId: string) => Promise<boolean>;

export function databaseCodeAttemptLimiter(
  admin: SupabaseClient,
): CodeAttemptLimiter {
  return async (userId) => {
    const { data, error } = await admin.rpc("take_affiliate_code_attempt", {
      p_user_id: userId,
      p_limit: CODE_ATTEMPTS_PER_HOUR,
      p_window: "1 hour",
    });
    if (error) throw new Error(`code attempt limit: ${error.message}`);
    return data === true;
  };
}
