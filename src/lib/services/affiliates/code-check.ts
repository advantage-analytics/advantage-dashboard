/**
 * Whether a code someone typed at checkout is one they may use — server
 * only, through the service-role client. Shared by the "Apply" check
 * (`/api/billing/checkout/code`) and by checkout itself, which checks the
 * same code again when the session is made (board 2b).
 *
 * Matched ignoring case. Refused, each with its own message: a code nobody
 * has (`unknown`), one an admin switched off (`ended`), and the buyer's own
 * (`own`: the affiliate's account, or the same email).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateType } from "./types";

export interface CheckedCode {
  id: string;
  type: AffiliateType;
  /** Who the code belongs to, as the strip names them ("Coach Rivera"). */
  name: string;
}

export type CodeCheck =
  | { ok: true; affiliate: CheckedCode }
  | { ok: false; reason: "unknown" | "ended" | "own" };

/** `ilike` without wildcards: `_` is allowed in a code, `%` is not. */
export function exactILike(code: string): string {
  return code.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function sameEmail(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

export async function checkCode(
  admin: SupabaseClient,
  account: { id: string; email?: string | null },
  code: string,
): Promise<CodeCheck> {
  const { data, error } = await admin
    .from("affiliates")
    .select("id, type, name, active, user_id, email")
    .ilike("code", exactILike(code))
    .maybeSingle<{
      id: string;
      type: AffiliateType;
      name: string;
      active: boolean;
      user_id: string | null;
      email: string | null;
    }>();
  if (error) throw new Error(`code lookup: ${error.message}`);
  if (!data) return { ok: false, reason: "unknown" };
  if (data.user_id === account.id || sameEmail(data.email, account.email)) {
    return { ok: false, reason: "own" };
  }
  if (!data.active) return { ok: false, reason: "ended" };
  return {
    ok: true,
    affiliate: { id: data.id, type: data.type, name: data.name },
  };
}
