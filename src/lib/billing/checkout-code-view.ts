/**
 * The code strip in the plan checkout dialog (boards 2 and 2b of
 * docs/plans/affiliate-canvas): "Have a code?", the field, and the strip a
 * code folds into once it is applied — as data, so each of board 2b's ten
 * states can be checked without a browser (`tests/plan-checkout-view.spec.ts`).
 *
 * Client-safe and pure. Whether a code is real, and whose it is, is the
 * server's word (`POST /api/billing/checkout/code`); whether it takes 30% off
 * is `firstMonthGranted` in that answer, never worked out here. Checkout
 * checks it once more and has the last word on the price
 * (`firstMonthDiscount` in its answer).
 */

import type { AffiliateType } from "@/lib/services/affiliates/types";

import { FIRST_MONTH_DISCOUNT_PERCENT, type PlanPeriod } from "./plans";

/**
 * What the account brings to checkout. Left out (or null): nothing is shown,
 * because the account has paid before, or holds a code that has ended.
 */
export type CheckoutCodeAccount =
  /** No code saved and never paid: "Have a code?" is offered. */
  | { kind: "entry" }
  /** Saved at sign-up or from a `?ref=` link: shown, never removable. */
  | {
      kind: "saved";
      code: string;
      ownerName: string;
      affiliateType: AffiliateType;
    };

/** What `POST /api/billing/checkout/code` answers for a code it accepts. */
export interface AppliedCode {
  code: string;
  ownerName: string;
  affiliateType: AffiliateType;
  firstMonthGranted: boolean;
}

/** Where the person is with a typed code. */
export type CodeEntry =
  | { kind: "closed" }
  | {
      kind: "open";
      value: string;
      checking: boolean;
      /** The server's refusal, until the code is edited. */
      error: string | null;
    }
  | ({ kind: "applied" } & AppliedCode);

export const CODE_CLOSED: CodeEntry = { kind: "closed" };

export type CodeStripView =
  /** 1 · Closed. */
  | { kind: "link"; label: string }
  /** 2–4, 8, 9 · The field. */
  | {
      kind: "field";
      label: string;
      placeholder: string;
      /** Upper-case as typed; matching ignores case. */
      value: string;
      apply: string;
      applyDisabled: boolean;
      error: string | null;
    }
  /** 5–7 · Applied, or saved on the account. */
  | {
      kind: "strip";
      /** "Coach Rivera's code", "Jordan L.'s invite", or a saved code. */
      name: string;
      detail: string;
      removable: boolean;
    };

const FIRST_MONTH = `${FIRST_MONTH_DISCOUNT_PERCENT}% off your first month`;
const YEARLY_INSTEAD = "for monthly plans. Yearly's free month saves you more.";
const INVITE = "you both get an hour when you subscribe";

/** A coach's or a creator's code can take 30% off; a player's invite can't. */
function discountsFirstMonth(type: AffiliateType): boolean {
  return type === "coach" || type === "creator";
}

/** The code the account is checking out with, typed or saved. */
function activeCode(
  account: CheckoutCodeAccount | null | undefined,
  entry: CodeEntry,
): {
  name: string;
  type: AffiliateType;
  grants: boolean;
  saved: boolean;
} | null {
  if (account?.kind === "saved") {
    return {
      name: account.code.toUpperCase(),
      type: account.affiliateType,
      grants: discountsFirstMonth(account.affiliateType),
      saved: true,
    };
  }
  if (account?.kind === "entry" && entry.kind === "applied") {
    return {
      name:
        entry.affiliateType === "player"
          ? `${entry.ownerName}'s invite`
          : `${entry.ownerName}'s code`,
      type: entry.affiliateType,
      grants: entry.firstMonthGranted,
      saved: false,
    };
  }
  return null;
}

/** Whether the code takes 30% off a monthly plan's first month. */
export function codeGivesFirstMonth(
  account: CheckoutCodeAccount | null | undefined,
  entry: CodeEntry,
): boolean {
  return activeCode(account, entry)?.grants === true;
}

/**
 * The pay step's label under the discount row: "Coach Rivera's code", or a
 * saved code itself.
 */
export function codeDiscountLabel(
  account: CheckoutCodeAccount | null | undefined,
  entry: CodeEntry,
): string | null {
  const active = activeCode(account, entry);
  return active?.grants ? active.name : null;
}

/** The code to send to checkout: a typed one only (a saved one is on file). */
export function typedCode(
  account: CheckoutCodeAccount | null | undefined,
  entry: CodeEntry,
): string | null {
  return account?.kind === "entry" && entry.kind === "applied"
    ? entry.code
    : null;
}

/** Whether checkout must wait: a code is being checked (board 2b, 4). */
export function codeChecking(entry: CodeEntry): boolean {
  return entry.kind === "open" && entry.checking;
}

export function codeStripView(
  account: CheckoutCodeAccount | null | undefined,
  entry: CodeEntry,
  period: PlanPeriod,
): CodeStripView | null {
  if (!account) return null;
  const active = activeCode(account, entry);
  if (active) {
    return {
      kind: "strip",
      name: active.name,
      detail:
        active.type === "player"
          ? INVITE
          : period === "yearly"
            ? YEARLY_INSTEAD
            : active.grants
              ? FIRST_MONTH
              : INVITE,
      removable: !active.saved,
    };
  }
  if (entry.kind === "open") {
    return {
      kind: "field",
      label: "Code",
      placeholder: "From a coach or a friend",
      value: entry.value.toUpperCase(),
      apply: entry.checking ? "Checking" : "Apply",
      applyDisabled: entry.checking || entry.value.trim() === "",
      error: entry.error,
    };
  }
  return { kind: "link", label: "Have a code?" };
}

/** Typing in the field: editing clears the red. */
export function editCode(entry: CodeEntry, value: string): CodeEntry {
  if (entry.kind !== "open") return entry;
  return { kind: "open", value, checking: false, error: null };
}

/** Leaving the field empty closes it back to the link (board 2b, 2). */
export function blurCode(entry: CodeEntry): CodeEntry {
  return entry.kind === "open" && !entry.checking && entry.value.trim() === ""
    ? CODE_CLOSED
    : entry;
}

/** The answer from `POST /api/billing/checkout/code`, as the next state. */
export function afterCodeAnswer(
  entry: CodeEntry,
  answer:
    | {
        ok: true;
        affiliateType: AffiliateType;
        ownerName: string;
        firstMonthGranted: boolean;
      }
    | { ok: false; message: string },
): CodeEntry {
  if (entry.kind !== "open") return entry;
  if (!answer.ok) {
    return { ...entry, checking: false, error: answer.message };
  }
  return {
    kind: "applied",
    code: entry.value.trim(),
    ownerName: answer.ownerName,
    affiliateType: answer.affiliateType,
    firstMonthGranted: answer.firstMonthGranted,
  };
}
