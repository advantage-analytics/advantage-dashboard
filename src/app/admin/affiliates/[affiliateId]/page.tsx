import { notFound } from "next/navigation";

import { AffiliateDetail } from "@/components/admin/affiliates/affiliate-detail";
import {
  readAdminAffiliate,
  readAdminAffiliateName,
} from "@/lib/data/admin-affiliates-server";

type Params = Promise<{ affiliateId: string }>;
type Search = Promise<{ [key: string]: string | string[] | undefined }>;

/**
 * Admin › Affiliates › (one) — board 5b. `readAdminAffiliate()` re-runs the
 * admin gate; an unknown id, or a player's invite row, is a 404.
 * `?all=1` lists every commission instead of the newest 20.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Params }) {
  const { affiliateId } = await params;
  const name = await readAdminAffiliateName(affiliateId).catch(() => null);
  return { title: name ?? "Affiliate" };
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
  const now = new Date();
  const affiliate = await readAdminAffiliate(affiliateId, { all, now });
  if (!affiliate) notFound();
  return (
    <AffiliateDetail
      affiliate={affiliate}
      now={now.toISOString()}
      showAll={all}
    />
  );
}
