"use client";

import { useRecalledAdminTable } from "@/components/admin/admin-table-shape";
import { AffiliatesTableSkeleton } from "@/components/admin/affiliates/affiliates-table";

/** The table's skeleton at the length the list last had on this device. */
export function AffiliatesTablePending({
  earnedHeading,
}: {
  earnedHeading: string;
}) {
  const { rows } = useRecalledAdminTable("affiliates");
  return <AffiliatesTableSkeleton rows={rows} earnedHeading={earnedHeading} />;
}
