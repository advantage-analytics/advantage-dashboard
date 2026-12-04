"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ReceiptText } from "lucide-react";

import { AdminBackLink } from "@/components/admin/admin-back-link";
import { AdminPage } from "@/components/admin/admin-page";
import { AffiliatePayDialog } from "@/components/admin/affiliates/affiliate-pay-dialog";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { StatePill } from "@/components/ui/state-pill";
import {
  affiliateSubtitle,
  commissionRate,
  commissionStatus,
  money,
  nextPayoutDate,
  paidSince,
  planName,
  rateDetail,
  scheduledPayLine,
  shortDate,
  type AdminAffiliateDetail,
} from "@/lib/data/admin-affiliates-view";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";

/**
 * Admin › Affiliates › (one) — board 5b: who they are, their link with Copy,
 * four figures (Rate, Paying, Next payout, Paid to date) and their
 * commissions, newest first, void ones included. Centred at 1192px like
 * every affiliate page.
 *
 * Edit pay (board 5d) opens `AffiliatePayDialog`; a cut waiting its 30 days
 * shows under the rate ("12% from Jan 9").
 */

const COL = {
  paid: "w-[72px] shrink-0",
  player: "min-w-[160px] flex-1",
  plan: "w-[96px] shrink-0",
  invoice: "w-[80px] shrink-0 text-right",
  rate: "w-[56px] shrink-0 text-right",
  earned: "w-[80px] shrink-0 text-right",
  status: "w-[176px] shrink-0",
} as const;
const ROW = "flex items-center gap-4";
const CARD =
  "rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";

const COLUMNS = [
  { label: "Paid", col: COL.paid },
  { label: "Player", col: COL.player },
  { label: "Plan", col: COL.plan },
  { label: "Invoice", col: COL.invoice },
  { label: "Rate", col: COL.rate },
  { label: "Earned", col: COL.earned },
  { label: "Status", col: COL.status },
];

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="flex items-center gap-2">
      <span className="mono flex h-[34px] min-w-0 flex-1 items-center truncate rounded-[var(--radius-element)] border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 text-[12px] text-[var(--ink-700)]">
        {link}
      </span>
      <button
        type="button"
        aria-live="polite"
        className={advButton("outline", "sm")}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(`https://${link}`);
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 2000);
          } catch {
            // The link is on screen and selectable.
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Figure({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="eyebrow-sm">{label}</span>
      <span className="text-[22px] leading-none text-[var(--ink-900)] tabular-nums">
        {value}
      </span>
      <span className="truncate text-[12px] text-[var(--ink-600)]">
        {detail}
      </span>
    </div>
  );
}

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

export function AffiliateDetail({
  affiliate,
  now,
  showAll,
}: {
  affiliate: AdminAffiliateDetail;
  /** The page's clock, an ISO instant, so server and client agree. */
  now: string;
  showAll: boolean;
}) {
  const at = new Date(now);
  const more = affiliate.commissionCount - affiliate.commissions.length;
  const [editing, setEditing] = useState(false);
  const scheduled = scheduledPayLine(
    affiliate.pay,
    affiliate.pending,
    affiliate.paying,
  );
  return (
    <AdminPage centred>
      <AdminBackLink href="/admin/affiliates" className="self-start">
        Affiliates
      </AdminBackLink>

      <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-display flex items-center gap-3">
            {affiliate.name}
            {!affiliate.active && <StatePill>Inactive</StatePill>}
          </h1>
          <p className="text-body-sm mt-[9px]">
            {[
              affiliateSubtitle({ ...affiliate, active: true }),
              affiliate.email,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={editing}
          className={advButton("outline", "md")}
          onClick={() => setEditing(true)}
        >
          Edit pay
        </button>
      </div>
      {editing ? (
        <AffiliatePayDialog
          affiliateId={affiliate.id}
          name={affiliate.name}
          pay={affiliate.pay}
          onClose={() => setEditing(false)}
        />
      ) : null}

      <div className={cn(CARD, "mt-6 flex flex-col gap-5 px-6 py-5")}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="min-w-[280px] flex-1">
            <CopyLink link={affiliate.link} />
          </div>
          <span className="text-[12px] text-[var(--ink-600)]">
            {affiliate.payoutsReady
              ? "Payouts ready · Stripe"
              : "Payouts not set up yet"}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-6 border-t border-[var(--border-hairline)] pt-5">
          <Figure
            label="Rate"
            value={affiliate.rate}
            detail={scheduled ?? rateDetail(affiliate.pay, affiliate.paying)}
          />
          <Figure
            label="Paying"
            value={String(affiliate.paying)}
            detail={`of ${affiliate.signedUp} signed up`}
          />
          <Figure
            label="Next payout"
            value={money(affiliate.nextPayoutCents)}
            detail={shortDate(nextPayoutDate(at))}
          />
          <Figure
            label="Paid to date"
            value={money(affiliate.paidToDateCents)}
            detail={paidSince(affiliate.firstPaidAt)}
          />
        </div>
      </div>

      <section className="mt-10">
        <h2 className="text-title">Commissions</h2>
        <p className="text-body-sm mt-1.5">Newest first · each waits 60 days</p>
        <div className={cn(CARD, "mt-4 overflow-x-auto")}>
          <div className="min-w-[860px] px-6 pt-0.5 pb-1.5">
            <HeaderRow />
            {affiliate.commissions.length === 0 ? (
              <TableEmptyBody icon={ReceiptText} title="No commissions yet" />
            ) : (
              affiliate.commissions.map((row) => {
                const status = commissionStatus(row, at);
                return (
                  <div
                    key={row.id}
                    data-status={row.status}
                    className={cn(ROW, "h-[44px]")}
                  >
                    <span
                      className={cn(
                        COL.paid,
                        "text-[12px] text-[var(--ink-700)] tabular-nums",
                      )}
                    >
                      {shortDate(row.paidAt)}
                    </span>
                    <span
                      className={cn(
                        COL.player,
                        "truncate text-[13px] font-medium",
                        row.player
                          ? "text-[var(--ink-900)]"
                          : "text-[var(--ink-500)]",
                      )}
                    >
                      {row.player ?? "Deleted account"}
                    </span>
                    <span
                      className={cn(
                        COL.plan,
                        "truncate text-[12px] text-[var(--ink-600)]",
                      )}
                    >
                      {planName(row.plan)}
                    </span>
                    <span
                      className={cn(
                        COL.invoice,
                        "text-[13px] text-[var(--ink-700)] tabular-nums",
                      )}
                    >
                      {money(row.invoiceCents)}
                    </span>
                    <span
                      className={cn(
                        COL.rate,
                        "text-[12px] text-[var(--ink-700)] tabular-nums",
                      )}
                    >
                      {commissionRate(row)}
                    </span>
                    <span
                      className={cn(
                        COL.earned,
                        "text-[13px] tabular-nums",
                        row.status === "void"
                          ? "text-[var(--ink-500)] line-through"
                          : "text-[var(--ink-900)]",
                      )}
                    >
                      {money(row.commissionCents)}
                    </span>
                    <span
                      className={cn(
                        COL.status,
                        "flex min-w-0 items-center gap-2",
                      )}
                    >
                      <StatePill className="shrink-0">{status.label}</StatePill>
                      <span className="truncate text-[12px] text-[var(--ink-600)]">
                        {status.detail}
                      </span>
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
        {more > 0 && !showAll && (
          <Link
            href={`/admin/affiliates/${encodeURIComponent(affiliate.id)}?all=1`}
            className={cn(TEXT_LINK_CLASS, "mt-3 inline-block text-[12px]")}
          >
            Show all {affiliate.commissionCount}
          </Link>
        )}
      </section>
    </AdminPage>
  );
}

export function AffiliateDetailSkeleton() {
  return (
    <AdminPage centred>
      <AdminBackLink href="/admin/affiliates" className="self-start">
        Affiliates
      </AdminBackLink>
      <PendingRegion label="affiliate">
        <div className="mt-4">
          <PendingBar className="h-7 w-64" />
          <PendingBar className="mt-3 h-3 w-80" />
        </div>
        <div className={cn(CARD, "mt-6 flex flex-col gap-5 px-6 py-5")}>
          <PendingBar className="h-[34px] w-full" />
          <div className="grid grid-cols-4 gap-6 border-t border-[var(--border-hairline)] pt-5">
            {["Rate", "Paying", "Next payout", "Paid to date"].map((label) => (
              <div key={label} className="flex flex-col gap-1.5">
                <span className="eyebrow-sm">{label}</span>
                <PendingBar className="h-[22px] w-16" />
                <PendingBar className="h-3 w-24" />
              </div>
            ))}
          </div>
        </div>
        <section className="mt-10">
          <h2 className="text-title">Commissions</h2>
          <div className={cn(CARD, "mt-4 overflow-x-auto")}>
            <div className="min-w-[860px] px-6 pt-0.5 pb-1.5">
              <HeaderRow />
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className={cn(ROW, "h-[44px]")}>
                  <span className={COL.paid}>
                    <PendingBar className="h-3 w-12" />
                  </span>
                  <span className={COL.player}>
                    <PendingBar className="h-3 w-32" />
                  </span>
                  <span className={COL.plan}>
                    <PendingBar className="h-3 w-14" />
                  </span>
                  <span className={cn(COL.invoice, "flex justify-end")}>
                    <PendingBar className="h-3 w-12" />
                  </span>
                  <span className={cn(COL.rate, "flex justify-end")}>
                    <PendingBar className="h-3 w-8" />
                  </span>
                  <span className={cn(COL.earned, "flex justify-end")}>
                    <PendingBar className="h-3 w-12" />
                  </span>
                  <span className={COL.status}>
                    <PendingBar className="h-3 w-24" />
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </PendingRegion>
    </AdminPage>
  );
}
