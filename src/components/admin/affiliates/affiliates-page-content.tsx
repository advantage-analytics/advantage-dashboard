import Link from "next/link";

import { AdminPage } from "@/components/admin/admin-page";
import { AffiliatesTable } from "@/components/admin/affiliates/affiliates-table";
import { RememberAdminTable } from "@/components/admin/admin-table-shape";
import { AffiliatesTablePending } from "@/components/admin/affiliates/affiliates-table-pending";
import { NewAffiliateButton } from "@/components/admin/affiliates/new-affiliate-dialog";
import type { AdminAffiliateRow } from "@/lib/data/admin-affiliates-view";
import { advButton } from "@/lib/ui/adv-button";

/**
 * Admin › Affiliates (board 5a): the title, Payout and New affiliate, and one
 * table of coaches and creators. Centred at 1192px (`AdminPage centred`), as
 * every affiliate page is and no other admin page.
 *
 * New affiliate opens its dialog (`NewAffiliateButton`); Payout opens the
 * payout page (board 5c).
 */
function Header() {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-display">Affiliates</h1>
        <p className="text-body-sm mt-[9px]">
          Coaches and creators you&apos;ve added.
        </p>
      </div>
      <Link
        href="/admin/affiliates/payout"
        className={advButton("outline", "md")}
      >
        Payout
      </Link>
      <NewAffiliateButton />
    </div>
  );
}

export function AffiliatesPageContent({
  rows,
  earnedHeading,
}: {
  rows: readonly AdminAffiliateRow[];
  earnedHeading: string;
}) {
  return (
    <AdminPage centred>
      <Header />
      <div className="mt-5">
        <RememberAdminTable table="affiliates" rows={rows.length} />
        <AffiliatesTable rows={rows} earnedHeading={earnedHeading} />
      </div>
    </AdminPage>
  );
}

export function AffiliatesPageSkeleton({
  earnedHeading,
}: {
  earnedHeading: string;
}) {
  return (
    <AdminPage centred>
      <Header />
      <div className="mt-5">
        <AffiliatesTablePending earnedHeading={earnedHeading} />
      </div>
    </AdminPage>
  );
}
