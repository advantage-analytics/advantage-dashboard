"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reconcileAdminSubmissionAction } from "@/app/admin/uploads/history-actions";
import { STEPPER_COPY } from "@/components/dashboard/matches/match-detail/analysis-steps";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  adminResumeUploadHref,
  type AdminUploadRecovery,
} from "@/lib/admin/uploads/recovery";
import { actionRejectedMessage } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";

/**
 * The two ways on from a console upload that has not finished: pick the video
 * again, with everything already entered kept, or cancel it.
 *
 * Both show however long the upload has been quiet. The page cannot tell a tab
 * that is still uploading from one that closed a moment ago; the restart
 * itself refuses the first (`upload-running`).
 */
export function AdminUploadActions({
  matchId,
  recovery,
}: {
  matchId: string;
  recovery: AdminUploadRecovery;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const cancel = () =>
    start(async () => {
      setError(null);
      const form = new FormData();
      form.set("operationId", recovery.operationId);
      form.set("itemId", recovery.itemId);
      form.set("mode", "abandon");
      const result = await reconcileAdminSubmissionAction(form).catch(
        actionRejectedMessage,
      );
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      if (result.matchDeleted) router.replace("/admin/matches");
      else router.refresh();
    });

  return (
    <div className="mt-1 flex flex-col items-start">
      {recovery.retryRefusal === null ? (
        <Link
          href={adminResumeUploadHref(matchId)}
          className={advButton("primary", "sm")}
        >
          {STEPPER_COPY.paused.action}
        </Link>
      ) : (
        <p className="text-[12px] leading-[1.55] text-[var(--ink-600)]">
          {recovery.retryRefusal}
        </p>
      )}
      {/* The stepper's quiet secondary action (`QuietAction`). */}
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="mt-5 cursor-pointer rounded-[4px] text-[12px] leading-4 font-medium text-[var(--ink-700)] transition-colors duration-150 hover:text-[var(--danger)]"
      >
        Cancel upload
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title="Cancel this upload?"
        description={
          recovery.createsMatch
            ? "The match and everything entered for it are deleted. This can’t be undone."
            : "The video is removed from this match. The recorded result stays."
        }
        confirmLabel={recovery.createsMatch ? "Delete match" : "Cancel upload"}
        cancelLabel="Keep it"
        pendingLabel={recovery.createsMatch ? "Deleting…" : "Cancelling…"}
        pending={pending}
        error={error}
        onConfirm={cancel}
      />
    </div>
  );
}
