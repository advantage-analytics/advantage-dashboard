import { notFound } from "next/navigation";

import {
  manageInStripe,
  setUpPayouts,
} from "@/app/dashboard/settings/affiliate/actions";
import { AffiliatePayoutsCard } from "@/components/dashboard/settings/affiliate-payouts-card";
import { AffiliateSettings } from "@/components/dashboard/settings/affiliate-settings";
import { readAffiliateSettings } from "@/lib/data/affiliate-server";
import { readOwnPayoutState } from "@/lib/data/affiliate-payouts-server";

export const metadata = { title: "Affiliate" };

/**
 * Settings › Affiliate (board 7). For a coach or creator affiliate only: the
 * rail hides the row from anyone else, and a direct visit without an active
 * coach or creator row is not found. The page's figures are read with the
 * viewer's own session (`affiliate-server.ts`); the Payouts card's state is
 * the one service-role read (`affiliate-payouts-server.ts`).
 */
export default async function AffiliateSettingsPage() {
  const [view, payouts] = await Promise.all([
    readAffiliateSettings(),
    readOwnPayoutState(),
  ]);
  if (!view) notFound();
  return (
    <AffiliateSettings
      view={view}
      payouts={
        <AffiliatePayoutsCard
          state={payouts}
          setUpPayouts={setUpPayouts}
          manageInStripe={manageInStripe}
        />
      }
    />
  );
}
