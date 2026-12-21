"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { saveAffiliatePay } from "@/app/admin/affiliates/actions";
import { Field } from "@/components/admin/create-team-dialog";
import { PilotDialog } from "@/components/admin/pilots/pilot-dialog";
import {
  payAfter,
  shortDate,
  type AffiliatePay,
} from "@/lib/data/admin-affiliates-view";
import {
  PAY_CUT_DELAY_DAYS,
  planPayChange,
  validatePayInput,
  type PayErrors,
  type PayInput,
  type PayTerms,
} from "@/lib/services/affiliates/pay-terms";
import type { PendingRateChange } from "@/lib/services/affiliates/types";
import { actionRejectedMessage } from "@/lib/ui/action-rejected";
import { advField } from "@/lib/ui/adv-field";
import { cn } from "@/lib/utils";

/**
 * Edit pay (board 5d): a coach's rate, higher rate and its threshold, or a
 * creator's fee per plan. A raise starts today; a cut starts 30 days out,
 * and the strip says when. Save stays grey until something changes. A cut
 * already waiting opens as the field's value, so saving another field keeps
 * it; typing today's pay back cancels it.
 */

const percentText = (bps: number | null) =>
  bps === null ? "" : String(bps / 100);
const dollarText = (cents: number | null) =>
  cents === null ? "" : String(cents / 100);

function initialInput(pay: AffiliatePay): PayInput {
  return {
    ratePercent: percentText(pay.rate_bps),
    higherRatePercent: percentText(pay.higher_rate_bps),
    higherRateThreshold:
      pay.higher_rate_threshold === null
        ? ""
        : String(pay.higher_rate_threshold),
    bountyPlayerDollars: dollarText(pay.bounty_player_cents),
    bountyPlayerProDollars: dollarText(pay.bounty_player_pro_cents),
  };
}

function termsOf(pay: AffiliatePay): PayTerms {
  return {
    rate_bps: pay.rate_bps,
    higher_rate_bps: pay.higher_rate_bps,
    higher_rate_threshold: pay.higher_rate_threshold,
    bounty_player_cents: pay.bounty_player_cents,
    bounty_player_pro_cents: pay.bounty_player_pro_cents,
  };
}

export function AffiliatePayDialog({
  affiliateId,
  name,
  pay,
  waiting,
  onClose,
}: {
  affiliateId: string;
  name: string;
  pay: AffiliatePay;
  waiting: PendingRateChange | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState<PayInput>(() =>
    initialInput(waiting ? payAfter(pay, waiting) : pay),
  );
  const [errors, setErrors] = useState<PayErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startSaving] = useTransition();

  const valid = validatePayInput(input);
  const plan = valid.ok
    ? planPayChange(termsOf(pay), valid.terms, new Date(), waiting)
    : null;
  const canSubmit = plan?.changed === true;
  const was = initialInput(pay);

  const field = (key: keyof PayInput, label: string, unit: "%" | "$" | "") => (
    <Field
      label={label}
      hint={
        errors[key] ??
        (was[key]
          ? `was ${unit === "$" ? "$" : ""}${was[key]}${unit === "%" ? "%" : ""}`
          : undefined)
      }
    >
      <input
        type="text"
        inputMode="decimal"
        value={input[key] ?? ""}
        autoComplete="off"
        data-focus-ring="none"
        aria-invalid={errors[key] ? true : undefined}
        onChange={(event) => {
          setInput((current) => ({ ...current, [key]: event.target.value }));
          setErrors((current) => ({ ...current, [key]: undefined }));
          setProblem(null);
        }}
        className={cn(
          advField("underline"),
          "w-full tabular-nums outline-none",
        )}
      />
    </Field>
  );

  return (
    <PilotDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      pending={pending}
      title={`Edit ${name}'s pay`}
      description="Applies to invoices paid after the change takes effect."
      problem={problem}
      submitLabel="Save pay"
      pendingLabel="Saving…"
      canSubmit={canSubmit}
      onSubmit={() => {
        setProblem(null);
        startSaving(async () => {
          const result = await saveAffiliatePay(affiliateId, input).catch(
            actionRejectedMessage,
          );
          if (result.ok) {
            onClose();
            router.refresh();
            return;
          }
          if ("errors" in result) setErrors(result.errors);
          else setProblem(result.message);
        });
      }}
    >
      {pay.type === "coach" ? (
        <>
          {field("ratePercent", "Rate", "%")}
          {field("higherRatePercent", "Higher rate", "%")}
          {field(
            "higherRateThreshold",
            "Active players for the higher rate",
            "",
          )}
        </>
      ) : (
        <>
          {field("bountyPlayerDollars", "Per Player", "$")}
          {field("bountyPlayerProDollars", "Per Player Verified", "$")}
        </>
      )}
      {plan?.pending ? (
        // A note, not a problem: grey, in the strip the board draws.
        <p
          role="status"
          className="rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px] leading-[1.55] text-[var(--ink-700)]"
        >
          Lower pay starts {shortDate(plan.pending.starts_at)}
          {plan.pending.starts_at === waiting?.starts_at
            ? "."
            : `, ${PAY_CUT_DELAY_DAYS} days from today.`}
        </p>
      ) : null}
    </PilotDialog>
  );
}
