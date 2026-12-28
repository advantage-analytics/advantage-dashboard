import { EmptyRowsPending } from "@/components/admin/admin-table-shape";
import { Handshake } from "lucide-react";

import { IntentLink } from "@/components/dashboard/shared/intent-link";
import { RowChevron } from "@/components/admin/admin-cells";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { StatePill } from "@/components/ui/state-pill";
import {
  affiliateSubtitle,
  money,
  type AdminAffiliateRow,
} from "@/lib/data/admin-affiliates-view";
import { cn } from "@/lib/utils";

/**
 * Admin › Affiliates' table (board 5a): Affiliate · Code · Rate · Paying ·
 * Earned this month. An affiliate is a record row (Data Table law 3): the
 * row is a link to its page, with the trailing chevron.
 */

export const AFFILIATE_COL = {
  affiliate: "min-w-[240px] flex-1",
  code: "w-[140px] shrink-0",
  rate: "w-[96px] shrink-0",
  paying: "w-[64px] shrink-0 text-right",
  earned: "w-[112px] shrink-0 text-right",
  chevron: "w-[13px] shrink-0",
} as const;

const ROW = "flex items-center gap-4";
const TABLE_CARD =
  "overflow-x-auto rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";
const TABLE_INNER = "min-w-[720px] px-6 pt-0.5 pb-1.5";

function HeaderRow({ earnedHeading }: { earnedHeading: string }) {
  const columns = [
    { label: "Affiliate", col: AFFILIATE_COL.affiliate },
    { label: "Code", col: AFFILIATE_COL.code },
    { label: "Rate", col: AFFILIATE_COL.rate },
    { label: "Paying", col: AFFILIATE_COL.paying },
    { label: earnedHeading, col: AFFILIATE_COL.earned },
    { label: "", col: AFFILIATE_COL.chevron },
  ];
  return (
    <div
      className={cn(
        ROW,
        "border-b border-[var(--border-hairline)] pt-3.5 pb-2.5",
      )}
    >
      {columns.map((column) => (
        <span
          key={column.label || "chevron"}
          aria-hidden={column.label ? undefined : true}
          className={cn(column.col, "eyebrow-sm")}
        >
          {column.label}
        </span>
      ))}
    </div>
  );
}

export function AffiliatesTable({
  rows,
  earnedHeading,
}: {
  rows: readonly AdminAffiliateRow[];
  earnedHeading: string;
}) {
  return (
    <div className={TABLE_CARD}>
      <div className={TABLE_INNER}>
        <HeaderRow earnedHeading={earnedHeading} />
        {rows.length === 0 ? (
          <TableEmptyBody
            icon={Handshake}
            title="No affiliates yet"
            description="Coaches and creators you add show here, with what they've earned."
          />
        ) : (
          rows.map((row) => <AffiliateRow key={row.id} row={row} />)
        )}
      </div>
    </div>
  );
}

function AffiliateRow({ row }: { row: AdminAffiliateRow }) {
  return (
    <IntentLink
      href={`/admin/affiliates/${encodeURIComponent(row.id)}`}
      className={cn(
        ROW,
        "-mx-4 h-[52px] rounded-[var(--radius-element)] px-4",
        "transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-muted)]",
        "focus-visible:bg-[var(--surface-muted)] focus-visible:outline-none",
      )}
    >
      <span
        className={cn(AFFILIATE_COL.affiliate, "flex min-w-0 flex-col gap-1")}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "truncate text-[13px] leading-none font-medium",
              row.active ? "text-[var(--ink-900)]" : "text-[var(--ink-600)]",
            )}
          >
            {row.name}
          </span>
          {!row.active && <StatePill className="shrink-0">Inactive</StatePill>}
        </span>
        <span className="truncate text-[12px] leading-none text-[var(--ink-600)]">
          {affiliateSubtitle(row)}
        </span>
      </span>
      <span
        className={cn(
          AFFILIATE_COL.code,
          "mono truncate text-[12px] text-[var(--ink-700)]",
        )}
      >
        {row.code}
      </span>
      <span
        className={cn(
          AFFILIATE_COL.rate,
          "truncate text-[13px] text-[var(--ink-900)] tabular-nums",
        )}
      >
        {row.rate}
      </span>
      <span
        className={cn(
          AFFILIATE_COL.paying,
          "text-[13px] text-[var(--ink-900)] tabular-nums",
        )}
      >
        {row.paying}
      </span>
      <span
        className={cn(
          AFFILIATE_COL.earned,
          "text-[13px] tabular-nums",
          row.earnedCents > 0
            ? "text-[var(--ink-900)]"
            : "text-[var(--ink-500)]",
        )}
      >
        {money(row.earnedCents)}
      </span>
      <span className={cn(AFFILIATE_COL.chevron, "flex items-center")}>
        <RowChevron />
      </span>
    </IntentLink>
  );
}

export function AffiliatesTableSkeleton({
  rows = 5,
  earnedHeading,
}: {
  rows?: number;
  earnedHeading: string;
}) {
  return (
    <div className={TABLE_CARD}>
      <div className={TABLE_INNER}>
        <HeaderRow earnedHeading={earnedHeading} />
        <PendingRegion label="affiliates">
          {rows === 0 && <EmptyRowsPending />}
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className={cn(ROW, "h-[52px]")}>
              <span
                className={cn(AFFILIATE_COL.affiliate, "flex flex-col gap-1.5")}
              >
                <PendingBar className="h-3 w-40" />
                <PendingBar className="h-2.5 w-56" />
              </span>
              <span className={AFFILIATE_COL.code}>
                <PendingBar className="h-3 w-24" />
              </span>
              <span className={AFFILIATE_COL.rate}>
                <PendingBar className="h-3 w-10" />
              </span>
              <span className={cn(AFFILIATE_COL.paying, "flex justify-end")}>
                <PendingBar className="h-3 w-6" />
              </span>
              <span className={cn(AFFILIATE_COL.earned, "flex justify-end")}>
                <PendingBar className="h-3 w-16" />
              </span>
              <span className={AFFILIATE_COL.chevron} />
            </div>
          ))}
        </PendingRegion>
      </div>
    </div>
  );
}
