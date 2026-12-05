/**
 * An affiliate's pay, edited per affiliate (T9 of
 * docs/plans/affiliate-program.md, board 5d).
 *
 * The five pay fields: `rate_bps`, `higher_rate_bps`,
 * `higher_rate_threshold`, `bounty_player_cents`, `bounty_player_pro_cents`.
 * A change that pays the affiliate more applies at once. A change that pays
 * them less — a lower rate or fee, or a higher threshold for the higher rate
 * (decided by Cj, 2026-12-03: the 30-day delay covers any pay cut, creator
 * fees included) — leaves the field as it is and is written to
 * `pending_rate_change` with a `starts_at` 30 days out. Invoices read the
 * pending values by date (`ratesOn()`), and the daily run copies them over
 * when their day comes (`approvals.ts`).
 *
 * `validatePayInput()` and `planPayChange()` are pure; `updateAffiliatePay()`
 * is the write, which re-checks admin through the guard it is handed.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateRow, PendingRateChange } from "./types";

export const PAY_CUT_DELAY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PAY_FIELDS = [
  "rate_bps",
  "higher_rate_bps",
  "higher_rate_threshold",
  "bounty_player_cents",
  "bounty_player_pro_cents",
] as const;
export type PayField = (typeof PAY_FIELDS)[number];
export type PayTerms = Record<PayField, number | null>;

/** What the form sends: percents and dollars as typed, blank for none. */
export interface PayInput {
  ratePercent?: string;
  higherRatePercent?: string;
  higherRateThreshold?: string;
  bountyPlayerDollars?: string;
  bountyPlayerProDollars?: string;
}

export type PayErrors = Partial<Record<keyof PayInput, string>>;

function parseNumber(value: string | undefined): number | null | "bad" {
  const trimmed = (value ?? "").trim().replace(/^\$/, "").replace(/%$/, "");
  if (trimmed === "") return null;
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return "bad";
  return Number(trimmed);
}

/** The form's values as pay fields, or the field errors that stop the save. */
export function validatePayInput(
  input: PayInput,
): { ok: true; terms: PayTerms } | { ok: false; errors: PayErrors } {
  const errors: PayErrors = {};
  const bps = (key: "ratePercent" | "higherRatePercent") => {
    const value = parseNumber(input[key]);
    if (value === null) return null;
    if (value === "bad" || value < 0 || value > 100) {
      errors[key] = "A rate from 0% to 100%.";
      return null;
    }
    const scaled = Math.round(value * 100);
    if (Math.abs(scaled - value * 100) > 1e-6) {
      errors[key] = "At most two decimal places.";
      return null;
    }
    return scaled;
  };
  const cents = (key: "bountyPlayerDollars" | "bountyPlayerProDollars") => {
    const value = parseNumber(input[key]);
    if (value === null) return null;
    if (value === "bad" || value < 0) {
      errors[key] = "A fee of $0 or more.";
      return null;
    }
    const scaled = Math.round(value * 100);
    if (Math.abs(scaled - value * 100) > 1e-6) {
      errors[key] = "Dollars and cents only.";
      return null;
    }
    return scaled;
  };
  const threshold = (() => {
    const value = parseNumber(input.higherRateThreshold);
    if (value === null) return null;
    if (value === "bad" || !Number.isInteger(value) || value < 1) {
      errors.higherRateThreshold = "At least 1 paying player.";
      return null;
    }
    return value;
  })();
  const terms: PayTerms = {
    rate_bps: bps("ratePercent"),
    higher_rate_bps: bps("higherRatePercent"),
    higher_rate_threshold: threshold,
    bounty_player_cents: cents("bountyPlayerDollars"),
    bounty_player_pro_cents: cents("bountyPlayerProDollars"),
  };
  if (
    !errors.higherRatePercent &&
    !errors.higherRateThreshold &&
    (terms.higher_rate_bps === null) !== (terms.higher_rate_threshold === null)
  ) {
    errors[
      terms.higher_rate_bps === null
        ? "higherRatePercent"
        : "higherRateThreshold"
    ] = "A higher rate needs both a rate and a number of players.";
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, terms };
}

/** Whether moving `field` from `before` to `after` pays the affiliate less. */
export function isPayCut(
  field: PayField,
  before: number | null,
  after: number | null,
): boolean {
  if (before === after) return false;
  if (field === "higher_rate_threshold") {
    // More players needed (or none possible) is less pay.
    const from = before ?? Number.POSITIVE_INFINITY;
    const to = after ?? Number.POSITIVE_INFINITY;
    return to > from;
  }
  return (after ?? 0) < (before ?? 0);
}

/**
 * What to write: the fields that apply now, and the cuts that wait 30 days.
 * The edit is read against the pay that will be (current plus `waiting`): a
 * waiting cut the edit leaves as it is keeps waiting, on its own date; one
 * set back to today's pay is cancelled. A new cut starts the 30 days again
 * for everything waiting, which only ever delays a cut.
 */
export function planPayChange(
  current: PayTerms,
  next: PayTerms,
  now: Date,
  waiting: PendingRateChange | null = null,
): {
  now: Partial<PayTerms>;
  pending: PendingRateChange | null;
  changed: boolean;
} {
  const immediate: Partial<PayTerms> = {};
  const cuts: Partial<PayTerms> = {};
  let fresh = false;
  for (const field of PAY_FIELDS) {
    if (current[field] === next[field]) continue;
    if (isPayCut(field, current[field], next[field])) {
      cuts[field] = next[field];
      if (!(waiting && field in waiting && waiting[field] === next[field])) {
        fresh = true;
      }
    } else immediate[field] = next[field];
  }
  const pending: PendingRateChange | null =
    Object.keys(cuts).length > 0
      ? {
          ...cuts,
          starts_at:
            !fresh && waiting
              ? waiting.starts_at
              : new Date(
                  now.getTime() + PAY_CUT_DELAY_DAYS * DAY_MS,
                ).toISOString(),
        }
      : null;
  const changed =
    Object.keys(immediate).length > 0 || !samePending(pending, waiting);
  return { now: immediate, pending, changed };
}

function samePending(
  a: PendingRateChange | null,
  b: PendingRateChange | null,
): boolean {
  if (a === null || b === null) return a === b;
  if (a.starts_at !== b.starts_at) return false;
  return PAY_FIELDS.every(
    (field) =>
      field in a === field in b && (a[field] ?? null) === (b[field] ?? null),
  );
}

export type PayUpdateResult =
  | { ok: true; pending: PendingRateChange | null }
  | { ok: false; reason: "not_admin" | "not_found" | "failed"; message: string }
  | { ok: false; reason: "invalid"; errors: PayErrors };

/** Save one affiliate's pay. `isAdmin` is checked first, every time. */
export async function updateAffiliatePay(params: {
  admin: SupabaseClient;
  isAdmin: () => Promise<boolean>;
  affiliateId: string;
  input: PayInput;
  now?: Date;
}): Promise<PayUpdateResult> {
  const { affiliateId } = params;
  if (!(await params.isAdmin())) {
    return { ok: false, reason: "not_admin", message: "Admins only." };
  }
  // Read only after the check: a caller may build the client lazily.
  const admin = params.admin;
  const valid = validatePayInput(params.input);
  if (!valid.ok) return { ok: false, reason: "invalid", errors: valid.errors };

  const { data, error } = await admin
    .from("affiliates")
    .select(`id, ${PAY_FIELDS.join(", ")}, pending_rate_change`)
    .eq("id", affiliateId)
    .maybeSingle<Pick<AffiliateRow, "id" | PayField | "pending_rate_change">>();
  if (error) {
    return { ok: false, reason: "failed", message: "Couldn't read their pay." };
  }
  if (!data) {
    return { ok: false, reason: "not_found", message: "No such affiliate." };
  }

  const current = Object.fromEntries(
    PAY_FIELDS.map((field) => [field, data[field]]),
  ) as PayTerms;
  const waiting = data.pending_rate_change ?? null;
  const plan = planPayChange(
    current,
    valid.terms,
    params.now ?? new Date(),
    waiting,
  );
  if (!plan.changed) return { ok: true, pending: waiting };
  const { error: writeError } = await admin
    .from("affiliates")
    .update({ ...plan.now, pending_rate_change: plan.pending })
    .eq("id", affiliateId);
  if (writeError) {
    return { ok: false, reason: "failed", message: "Couldn't save their pay." };
  }
  return { ok: true, pending: plan.pending };
}
