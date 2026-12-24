import { cache } from "react";
import { notFound } from "next/navigation";

import { AffiliateDetail } from "@/components/admin/affiliates/affiliate-detail";
import { readAdminAffiliate } from "@/lib/data/admin-affiliates-server";

type Params = Promise<{ affiliateId: string }>;
type Search = Promise<{ [key: string]: string | string[] | undefined }>;

/**
 * Admin › Affiliates › (one) — board 5b. `readAdminAffiliate()` re-runs the
 * admin gate; an unknown id, or a player's invite row, is a 404.
 * `?all=1` lists every commission instead of the newest 20.
 */
export const dynamic = "force-dynamic";

/** One read per request, shared by the tab title and the page. */
const loadAffiliate = cache(async (affiliateId: string, all: boolean) => {
  const now = new Date();
  return {
    now,
    affiliate: await readAdminAffiliate(affiliateId, { all, now }),
  };
});

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ affiliateId }, query] = await Promise.all([params, searchParams]);
  const loaded = await loadAffiliate(affiliateId, query.all === "1").catch(
    () => null,
  );
  return { title: loaded?.affiliate?.name ?? "Affiliate" };
}

export default async function AdminAffiliatePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ affiliateId }, query] = await Promise.all([params, searchParams]);
  const all = query.all === "1";
  const { now, affiliate } = await loadAffiliate(affiliateId, all);
  if (!affiliate) notFound();
  return (
    <AffiliateDetail
      affiliate={affiliate}
      now={now.toISOString()}
      showAll={all}
    />
  );
}
