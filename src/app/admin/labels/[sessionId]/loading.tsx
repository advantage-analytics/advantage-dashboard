"use client";

import { useSearchParams } from "next/navigation";
import { LabelSessionPageSkeleton } from "@/components/admin/labels/label-dashboard";
import { LabelPointsSkeleton } from "@/components/admin/labels/label-points-skeleton";

/**
 * One label session reads the session, its points and shots, the signed video
 * and the upload's inputs before the console can mount. This draws what it
 * lands on: the points when the link names one or asks for them (the board's
 * dialog, `?point=` and `?view=label`), else the match's overview. A client
 * component because a `loading.tsx` is handed no search params.
 */
export default function AdminLabelSessionLoading() {
  const query = useSearchParams();
  return query.has("point") || query.get("view") === "label" ? (
    <LabelPointsSkeleton />
  ) : (
    <LabelSessionPageSkeleton />
  );
}
