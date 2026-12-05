"use client";

import { useState, useTransition } from "react";

import {
  SettingsCard,
  SettingsCardRow,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import type {
  PayoutSetupResult,
  PayoutState,
} from "@/lib/services/affiliates/connect";
import { advButton } from "@/lib/ui/adv-button";

/**
 * Settings › Affiliate's Payouts card (board 7, T12). Before Stripe can pay
 * the affiliate: what setup asks and "Set up payouts", which opens Stripe's
 * own form (bank and tax details are entered there, never here). Once Stripe
 * reports payouts enabled: the bank on file and "Manage in Stripe".
 */
export function AffiliatePayoutsCard({
  state,
  setUpPayouts,
  manageInStripe,
}: {
  state: PayoutState;
  /** Server actions (`settings/affiliate/actions.ts`), passed in by the page. */
  setUpPayouts: () => Promise<PayoutSetupResult>;
  manageInStripe: () => Promise<PayoutSetupResult>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const open = (action: () => Promise<PayoutSetupResult>) => {
    setError(null);
    startTransition(async () => {
      let result: PayoutSetupResult;
      try {
        result = await action();
      } catch {
        setError("Couldn't reach Stripe. Try again in a moment.");
        return;
      }
      if (result.ok) window.location.assign(result.url);
      else setError(result.message);
    });
  };

  const ready = state.kind === "ready";
  return (
    <SettingsCard className="pb-2">
      <SettingsCardTitle
        className="pb-3"
        trailing={
          state.kind === "none" || state.kind === "incomplete" ? (
            <span className="text-[11px] text-[var(--ink-600)]">
              Not set up yet
            </span>
          ) : null
        }
      >
        <span data-payouts={state.kind}>Payouts</span>
      </SettingsCardTitle>
      {state.kind === "unknown" ? (
        <p className="border-t border-[var(--border-hairline)] py-3 text-[11px] text-[var(--ink-600)]">
          Stripe didn&apos;t answer, so your payout details can&apos;t show.
          Reload the page to try again.
        </p>
      ) : (
        <SettingsCardRow
          label={
            ready
              ? (state.bank ?? "Bank account on file")
              : "Bank and tax details"
          }
          description={
            ready
              ? "Paid through Stripe. Your tax form comes from Stripe in January."
              : "Stripe asks for your bank and tax details, about 5 minutes. Earnings wait until it's done."
          }
          control={
            <button
              type="button"
              disabled={pending}
              aria-busy={pending}
              className={advButton(ready ? "outline" : "primary", "sm")}
              onClick={() => open(ready ? manageInStripe : setUpPayouts)}
            >
              {ready ? "Manage in Stripe ↗" : "Set up payouts"}
            </button>
          }
        />
      )}
      {error && (
        <p
          role="alert"
          className="border-t border-[var(--border-hairline)] py-3 text-[11px] text-[var(--ink-600)]"
        >
          {error}
        </p>
      )}
    </SettingsCard>
  );
}
