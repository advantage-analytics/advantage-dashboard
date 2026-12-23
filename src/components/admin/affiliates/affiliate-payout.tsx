"use client";

import { useState, useTransition } from "react";
import { Landmark } from "lucide-react";

import { payAffiliates } from "@/app/admin/affiliates/actions";
import { AdminBackLink } from "@/components/admin/admin-back-link";
import { AdminPage } from "@/components/admin/admin-page";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatePill } from "@/components/ui/state-pill";
import { plural } from "@/lib/billing/checkout-view";
import { money } from "@/lib/data/admin-affiliates-view";
import type {
  PayoutBoardRow,
  PayoutReadiness,
} from "@/lib/services/affiliates/payout";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * Admin › Affiliates › Payout (board 5c, T10): each affiliate's approved,
 * unpaid commissions, and "Pay", which sends every set-up affiliate their
 * total through Stripe after one confirm. An affiliate who hasn't finished
 * payout setup is listed as not set up and left out of the pay; their
 * commissions wait for the next payout. Centred at 1192px like every
 * affiliate page.
 */

const COL = {
  affiliate: "min-w-[220px] flex-1",
  count: "w-[120px] shrink-0 text-right",
  pay: "w-[120px] shrink-0 text-right",
  status: "w-[140px] shrink-0",
} as const;
const ROW = "flex items-center gap-4";
const CARD =
  "rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";
const COLUMNS = [
  { label: "Affiliate", col: COL.affiliate },
  { label: "Commissions", col: COL.count },
  { label: "To pay", col: COL.pay },
  { label: "Payouts", col: COL.status },
];

function HeaderRow() {
  return (
    <div
      className={cn(
        ROW,
        "border-b border-[var(--border-hairline)] pt-3.5 pb-2.5",
      )}
    >
      {COLUMNS.map((column) => (
        <span key={column.label} className={cn(column.col, "eyebrow-sm")}>
          {column.label}
        </span>
      ))}
    </div>
  );
}

function Header({ action }: { action?: React.ReactNode }) {
  return (
    <>
      <AdminBackLink href="/admin/affiliates" className="self-start">
        Affiliates
      </AdminBackLink>
      <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-display">Payout</h1>
          <p className="text-body-sm mt-[9px]">
            Approved commissions not yet paid. Pay sends each affiliate&apos;s
            total to their bank through Stripe.
          </p>
        </div>
        {action}
      </div>
    </>
  );
}

const TYPE = { coach: "Coach", creator: "Creator", player: "Player" } as const;
const READINESS: Record<PayoutReadiness, string> = {
  ready: "Ready",
  not_set_up: "Not set up",
  incomplete: "Setup unfinished",
  unknown: "Stripe didn't answer",
};

export function AffiliatePayout({ rows }: { rows: readonly PayoutBoardRow[] }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);

  const ready = rows.filter((row) => row.readiness === "ready");
  const waiting = rows.filter((row) => row.readiness !== "ready");
  const total = ready.reduce((sum, row) => sum + row.totalCents, 0);
  const count = ready.reduce((sum, row) => sum + row.commissions, 0);

  const pay = () => {
    setError(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof payAffiliates>>;
      try {
        result = await payAffiliates();
      } catch {
        setError(
          "The payout didn't finish. Reload to see what was paid before trying again.",
        );
        return;
      }
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const sentCents = result.sent.reduce((sum, row) => sum + row.cents, 0);
      const lines = [
        result.sent.length > 0
          ? `Sent ${money(sentCents)} to ${plural(result.sent.length, "affiliate", "affiliates")}.`
          : "Nothing was sent.",
        ...result.failed.map((row) => `${row.name}: ${row.message}`),
      ];
      setOutcome(lines.join(" "));
      setConfirming(false);
      // No `router.refresh()`: the action revalidates this page, so its answer
      // already carries the fresh render.
    });
  };

  return (
    <AdminPage centred>
      <Header
        action={
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={total === 0}
            className={advButton("primary", "md")}
            onClick={() => setConfirming(true)}
          >
            {total === 0 ? "Nothing to pay" : `Pay ${money(total)}`}
          </button>
        }
      />
      {outcome && (
        <p role="status" className="mt-4 text-[12px] text-[var(--ink-700)]">
          {outcome}
        </p>
      )}

      <div className={cn(CARD, "mt-6 overflow-x-auto")}>
        <div className="min-w-[680px] px-6 pt-0.5 pb-1.5">
          <HeaderRow />
          {rows.length === 0 ? (
            <TableEmptyBody icon={Landmark} title="Nothing approved to pay" />
          ) : (
            <>
              {rows.map((row) => (
                <div
                  key={row.affiliateId}
                  data-ready={row.readiness === "ready"}
                  className={cn(ROW, "h-[52px]")}
                >
                  <span className={cn(COL.affiliate, "flex min-w-0 flex-col")}>
                    <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
                      {row.name}
                    </span>
                    <span className="truncate text-[12px] text-[var(--ink-600)]">
                      {TYPE[row.type]}
                    </span>
                  </span>
                  <span
                    className={cn(
                      COL.count,
                      "text-[13px] text-[var(--ink-700)] tabular-nums",
                    )}
                  >
                    {row.commissions}
                  </span>
                  <span
                    className={cn(
                      COL.pay,
                      "text-[13px] text-[var(--ink-900)] tabular-nums",
                    )}
                  >
                    {money(row.totalCents)}
                  </span>
                  <span className={COL.status}>
                    <StatePill>{READINESS[row.readiness]}</StatePill>
                  </span>
                </div>
              ))}
              <div
                className={cn(
                  ROW,
                  "h-[48px] border-t border-[var(--border-hairline)]",
                )}
              >
                <span
                  className={cn(
                    COL.affiliate,
                    "text-[12px] text-[var(--ink-600)]",
                  )}
                >
                  {ready.length} ready ·{" "}
                  {plural(count, "commission", "commissions")}
                </span>
                <span className={COL.count} />
                <span
                  className={cn(
                    COL.pay,
                    "text-[13px] font-medium text-[var(--ink-900)] tabular-nums",
                  )}
                >
                  {money(total)}
                </span>
                <span className={COL.status} />
              </div>
            </>
          )}
        </div>
      </div>
      {waiting.length > 0 && (
        <p className="text-body-sm mt-3">
          {waiting
            .map((row) => `${row.name}'s ${money(row.totalCents)}`)
            .join(", ")}{" "}
          {waiting.length === 1 ? "joins" : "join"} the next payout once Stripe
          can pay them.
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Pay ${plural(ready.length, "affiliate", "affiliates")} ${money(total)}?`}
        description="Stripe sends it to their banks now, usually in 2 business days."
        confirmLabel={`Pay ${money(total)}`}
        pendingLabel="Paying…"
        pending={pending}
        error={error}
        onConfirm={pay}
      >
        <p className="text-[12px] leading-[1.5] text-[var(--ink-600)]">
          The money comes from Advantage&apos;s Stripe balance.{" "}
          {plural(count, "commission turns", "commissions turn")} paid as each
          transfer lands. A transfer can&apos;t be pulled back once sent.
        </p>
      </ConfirmDialog>
    </AdminPage>
  );
}

export function AffiliatePayoutSkeleton() {
  return (
    <AdminPage centred>
      <Header />
      <PendingRegion label="payout">
        <div className={cn(CARD, "mt-6 overflow-x-auto")}>
          <div className="min-w-[680px] px-6 pt-0.5 pb-1.5">
            <HeaderRow />
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className={cn(ROW, "h-[52px]")}>
                <span className={cn(COL.affiliate, "flex flex-col gap-1.5")}>
                  <PendingBar className="h-3 w-36" />
                  <PendingBar className="h-2.5 w-16" />
                </span>
                <span className={cn(COL.count, "flex justify-end")}>
                  <PendingBar className="h-3 w-6" />
                </span>
                <span className={cn(COL.pay, "flex justify-end")}>
                  <PendingBar className="h-3 w-14" />
                </span>
                <span className={COL.status}>
                  <PendingBar className="h-5 w-16" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </PendingRegion>
    </AdminPage>
  );
}
