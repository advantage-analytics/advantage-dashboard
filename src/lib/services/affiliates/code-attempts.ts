/**
 * The limit on typed checkout codes — server only. After
 * `CODE_REFUSALS_PER_HOUR` refused codes in a rolling hour an account is told
 * "Too many tries. Try again later." (board 2b, state 9), so codes cannot be
 * guessed. Counted in `affiliate_code_attempts` by
 * `take_affiliate_code_attempt()` (20261205051906_affiliate_code_attempts.sql),
 * so the limit holds across serverless instances. Only refusals are recorded:
 * someone who types their coach's code right the first time never comes
 * near it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const CODE_REFUSALS_PER_HOUR = 5;

export interface CodeAttemptLimiter {
  /** Whether this account may try a code now. */
  allowed(userId: string): Promise<boolean>;
  /** Record one refused code. */
  refused(userId: string): Promise<void>;
}

export function databaseCodeAttemptLimiter(
  admin: SupabaseClient,
): CodeAttemptLimiter {
  const call = async (userId: string, record: boolean) => {
    const { data, error } = await admin.rpc("take_affiliate_code_attempt", {
      p_user_id: userId,
      p_limit: CODE_REFUSALS_PER_HOUR,
      p_window: "1 hour",
      p_record: record,
    });
    if (error) throw new Error(`code attempt limit: ${error.message}`);
    return data === true;
  };
  return {
    allowed: (userId) => call(userId, false),
    refused: async (userId) => {
      await call(userId, true);
    },
  };
}
