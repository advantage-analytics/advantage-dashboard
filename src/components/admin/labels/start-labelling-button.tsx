"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seedLabelSessionAction } from "@/app/admin/labels/actions";
import { actionRejected } from "@/lib/ui/action-rejected";

/**
 * Start (or continue) labelling a job: seed its session through the server
 * action, then open it. The Labels list's rows call this on a click.
 * `view: "label"` lands on the points instead of the match's overview, for a
 * dialog that has already shown what the overview says.
 */
export function useStartLabelling(jobId: string, view?: "label") {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const start = () => {
    setError(null);
    startTransition(async () => {
      const result = await seedLabelSessionAction(jobId).catch(actionRejected);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      router.push(
        `/admin/labels/${result.sessionId}${view ? `?view=${view}` : ""}`,
      );
    });
  };
  return { start, isPending, error };
}
