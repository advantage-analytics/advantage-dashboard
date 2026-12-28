"use server";

import { revalidatePath } from "next/cache";

import { checkAdmin } from "@/lib/services/programs/admin-guard";
import {
  adminCancelQueuedAnalysis,
  type AdminCancelResult,
} from "@/lib/services/splitstep/admin-cancel";
import { deleteJobAtVendor } from "@/lib/services/splitstep/vendor-delete";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Cancel a QUEUED Advantage Intelligence analysis on the uploader's behalf.
 *
 * Admin only, and the check is made here, per call: a server action is a
 * public POST endpoint, so the admin layout having rendered proves nothing.
 * `adminCancelQueuedAnalysis()` asks `checkAdmin()` before it reads a job or
 * builds the service-role client, removes the job at the vendor first, and
 * only then cancels the row and releases its reservation.
 *
 * Takes `{ jobId }`. Answers `{ ok: true, jobId }` or
 * `{ ok: false, error, code }`, where `error` is the sentence to show.
 */
export async function cancelQueuedAnalysisAction(input: {
  jobId: string;
}): Promise<AdminCancelResult> {
  const result = await adminCancelQueuedAnalysis(input, {
    checkAdmin,
    createAdminClient,
    deleteAtVendor: deleteJobAtVendor,
  });

  if (result.ok) {
    // The matches table, Today and a match's own page all sit under the
    // admin layout.
    revalidatePath("/admin", "layout");
  }
  return result;
}
