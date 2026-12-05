/**
 * New affiliate (T17 of docs/plans/affiliate-program.md, board 5a's dialog):
 * a coach or creator row from type, name, email, code and pay, written with
 * the service-role client after the caller is re-checked as an admin. Their
 * code works at once. An account whose only row is its player invite row has
 * that row turned into this one. Sending the payout setup email is T12's.
 *
 * `newAffiliateDefaults()` and `validateNewAffiliate()` are pure;
 * `createAffiliate()` is the write.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  validatePayInput,
  type PayErrors,
  type PayInput,
  type PayTerms,
} from "./pay-terms";

const UNIQUE_VIOLATION = "23505";
export const CODE_PATTERN = /^[A-Za-z0-9_-]{2,40}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type NewAffiliateType = "coach" | "creator";

export interface NewAffiliateInput extends PayInput {
  type: NewAffiliateType;
  name: string;
  email?: string;
  organization?: string;
  code: string;
  /** "Their Advantage account": an email to look the user up by. */
  accountEmail?: string;
}

export type NewAffiliateErrors = PayErrors &
  Partial<
    Record<"name" | "email" | "organization" | "code" | "accountEmail", string>
  >;

/** Coach 10%, 15% from 5 paying; creator $50 / $100. */
export function newAffiliateDefaults(type: NewAffiliateType): PayInput {
  return type === "coach"
    ? { ratePercent: "10", higherRatePercent: "15", higherRateThreshold: "5" }
    : { bountyPlayerDollars: "50", bountyPlayerProDollars: "100" };
}

/** The row's fields, or the errors that stop the save. */
export function validateNewAffiliate(input: NewAffiliateInput):
  | {
      ok: true;
      row: {
        type: NewAffiliateType;
        name: string;
        email: string | null;
        organization: string | null;
        code: string;
      } & PayTerms;
      accountEmail: string | null;
    }
  | { ok: false; errors: NewAffiliateErrors } {
  const errors: NewAffiliateErrors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Their name.";
  else if (name.length > 120) errors.name = "At most 120 characters.";
  const email = (input.email ?? "").trim();
  if (email && !EMAIL_PATTERN.test(email)) errors.email = "An email address.";
  const organization = (input.organization ?? "").trim();
  if (organization.length > 120) {
    errors.organization = "At most 120 characters.";
  }
  const code = input.code.trim();
  if (!CODE_PATTERN.test(code)) {
    errors.code = "2 to 40 letters, numbers, - or _.";
  }
  const accountEmail = (input.accountEmail ?? "").trim();
  if (accountEmail && !EMAIL_PATTERN.test(accountEmail)) {
    errors.accountEmail = "An email address.";
  }

  // Only the type's own pay fields count; the other type's stay empty.
  const pay: PayInput =
    input.type === "coach"
      ? {
          ratePercent: input.ratePercent,
          higherRatePercent: input.higherRatePercent,
          higherRateThreshold: input.higherRateThreshold,
        }
      : {
          bountyPlayerDollars: input.bountyPlayerDollars,
          bountyPlayerProDollars: input.bountyPlayerProDollars,
        };
  const terms = validatePayInput(pay);
  if (!terms.ok) Object.assign(errors, terms.errors);
  else if (input.type === "coach" && terms.terms.rate_bps === null) {
    errors.ratePercent = "A rate from 0% to 100%.";
  } else if (input.type === "creator") {
    if (terms.terms.bounty_player_cents === null) {
      errors.bountyPlayerDollars = "A fee of $0 or more.";
    }
    if (terms.terms.bounty_player_pro_cents === null) {
      errors.bountyPlayerProDollars = "A fee of $0 or more.";
    }
  }

  if (Object.keys(errors).length > 0 || !terms.ok) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    row: {
      type: input.type,
      name,
      email: email || null,
      organization: organization || null,
      code,
      ...terms.terms,
    },
    accountEmail: accountEmail || null,
  };
}

/** `ilike` treats `_` and `%` as wildcards: match them literally. */
function exactly(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export type CreateAffiliateResult =
  | { ok: true; id: string; userId: string | null }
  | { ok: false; reason: "not_admin" | "failed"; message: string }
  | { ok: false; reason: "invalid"; errors: NewAffiliateErrors };

const CODE_TAKEN = "That code is in use.";
const ACCOUNT_TAKEN = { accountEmail: "That account already has a code." };

/**
 * A unique violation on write: the code, or (a race with their own invite
 * row) the account. Postgres names the constraint in the message.
 */
function uniqueRefusal(error: {
  message?: string;
  details?: string;
}): CreateAffiliateResult {
  const said = `${error.message ?? ""} ${error.details ?? ""}`;
  return {
    ok: false,
    reason: "invalid",
    errors: /user_id/.test(said) ? ACCOUNT_TAKEN : { code: CODE_TAKEN },
  };
}

export async function createAffiliate(params: {
  admin: SupabaseClient;
  isAdmin: () => Promise<boolean>;
  input: NewAffiliateInput;
}): Promise<CreateAffiliateResult> {
  if (!(await params.isAdmin())) {
    return { ok: false, reason: "not_admin", message: "Admins only." };
  }
  // Read only after the check: a caller may build the client lazily.
  const admin = params.admin;
  const valid = validateNewAffiliate(params.input);
  if (!valid.ok) return { ok: false, reason: "invalid", errors: valid.errors };
  const { row } = valid;

  const { data: taken, error: takenError } = await admin
    .from("affiliates")
    .select("id")
    .ilike("code", exactly(row.code))
    .limit(1);
  if (takenError) {
    return { ok: false, reason: "failed", message: "Couldn't check the code." };
  }
  if ((taken ?? []).length > 0) {
    return { ok: false, reason: "invalid", errors: { code: CODE_TAKEN } };
  }

  let userId: string | null = null;
  if (valid.accountEmail) {
    const { data: users, error } = await admin
      .from("users")
      .select("id")
      .ilike("email", exactly(valid.accountEmail))
      .limit(2);
    if (error) {
      return {
        ok: false,
        reason: "failed",
        message: "Couldn't look up their account.",
      };
    }
    if ((users ?? []).length === 1) userId = (users![0] as { id: string }).id;
    if (userId) {
      const { data: existing, error: existingError } = await admin
        .from("affiliates")
        .select("id, type")
        .eq("user_id", userId)
        .limit(1);
      if (existingError) {
        return {
          ok: false,
          reason: "failed",
          message: "Couldn't look up their account.",
        };
      }
      const current = (existing ?? [])[0] as
        { id: string; type: string } | undefined;
      if (current && current.type !== "player") {
        return { ok: false, reason: "invalid", errors: ACCOUNT_TAKEN };
      }
      // Opening Settings › Plan gives every account a player invite row.
      // That row becomes their coach or creator row, so the friends it
      // invited stay theirs; its invite code is replaced by this one.
      if (current) {
        const { data, error } = await admin
          .from("affiliates")
          .update(row)
          .eq("id", current.id)
          .eq("type", "player")
          .select("id")
          .single<{ id: string }>();
        if (error?.code === UNIQUE_VIOLATION) return uniqueRefusal(error);
        if (error || !data) {
          return { ok: false, reason: "failed", message: "Couldn't add them." };
        }
        return { ok: true, id: data.id, userId };
      }
    }
  }

  const { data, error } = await admin
    .from("affiliates")
    .insert({ ...row, user_id: userId })
    .select("id")
    .single<{ id: string }>();
  if (error?.code === UNIQUE_VIOLATION) return uniqueRefusal(error);
  if (error || !data) {
    return { ok: false, reason: "failed", message: "Couldn't add them." };
  }
  return { ok: true, id: data.id, userId };
}
