import { notFound } from "next/navigation";

import { AffiliateSettings } from "@/components/dashboard/settings/affiliate-settings";
import { readAffiliateSettings } from "@/lib/data/affiliate-server";

export const metadata = { title: "Affiliate" };

/**
 * Settings › Affiliate (board 7). For a coach or creator affiliate only: the
 * rail hides the row from anyone else, and a direct visit without an active
 * coach or creator row is not found. Everything is read with the viewer's own
 * session (`affiliate-server.ts`).
 */
export default async function AffiliateSettingsPage() {
  const view = await readAffiliateSettings();
  if (!view) notFound();
  return <AffiliateSettings view={view} />;
}
