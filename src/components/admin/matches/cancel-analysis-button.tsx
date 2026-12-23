"use client";

import { useId, useState, useTransition } from "react";
import { Clock } from "lucide-react";
import { cancelQueuedAnalysisAction } from "@/app/admin/matches/cancel-action";
import { CANCEL_DIALOG_COPY } from "@/components/dashboard/matches/match-detail/cancel-analysis-dialog";
import { ConfirmDialog, ConfirmNote, Em } from "@/components/ui/confirm-dialog";
import { formatDuration } from "@/lib/format/duration";
import { actionRejected } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * "Cancel" for an Advantage Intelligence analysis still waiting in the queue,
 * taken by an admin on the uploader's behalf — Admin › Matches draws it on a
 * queued row and in that row's side panel, where "Resubmit" sits for a failed
 * one.
 *
 * The row's is the small outline button Resubmit is; the side panel's is the
 * match page stepper's quiet text action with what it moves on the line under
 * it. Both open the same question the player's own "Cancel analysis" asks
 * (`cancel-analysis-dialog.tsx`), worded for somebody else's match: red,
 * because the place in line is what is lost.
 *
 * A click here never reaches the row underneath, as with Resubmit.
 */
export function CancelAnalysisButton({
  jobId,
  reservedSeconds,
  workspace,
  variant = "row",
}: {
  jobId: string;
  /** The time the queued job holds; absent on a row that never recorded it. */
  reservedSeconds: number | undefined;
  /**
   * The match's workspace: a team's name, or "Personal". Only a team is named
   * as where the time goes back — a personal match's job may have been filed
   * from the console, and its reservation is then not the player's.
   */
  workspace: string;
  variant?: "row" | "panel";
}) {
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const held =
    reservedSeconds === undefined ? null : formatDuration(reservedSeconds);
  const team = workspace === "Personal" ? null : workspace;

  const cancel = () =>
    startTransition(async () => {
      setError(null);
      const result = await cancelQueuedAnalysisAction({ jobId }).catch(
        actionRejected,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      // No `router.refresh()`: the action revalidates this page, so its answer
      // already carries the fresh render.
    });

  return (
    <span
      onClick={(event) => event.stopPropagation()}
      className="flex min-w-0 flex-col items-start gap-2"
    >
      {variant === "row" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={advButton("outline", "sm")}
        >
          Cancel
        </button>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-describedby={held ? noteId : undefined}
            className={cn(
              "cursor-pointer rounded-[var(--radius-cell)] text-[12px] leading-4 font-medium text-[var(--ink-700)]",
              "transition-colors duration-[var(--duration-fast)] hover:text-[var(--danger)]",
            )}
          >
            Cancel analysis
          </button>
          {held && (
            <p
              id={noteId}
              className="m-0 text-[11px] leading-4 text-[var(--ink-600)] tabular-nums"
            >
              {team ? `${held} goes back to ${team}` : `${held} is released`}
            </p>
          )}
        </>
      )}

      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setError(null);
          setOpen(next);
        }}
        title={CANCEL_DIALOG_COPY.title}
        description="It hasn't started yet. The video stays saved, and it can be sent for analysis again from the match page."
        tone="danger"
        confirmLabel={CANCEL_DIALOG_COPY.confirm}
        cancelLabel={CANCEL_DIALOG_COPY.keep}
        pendingLabel={CANCEL_DIALOG_COPY.pending}
        pending={pending}
        error={error}
        onConfirm={cancel}
      >
        {held && (
          <ConfirmNote icon={<Clock aria-hidden />}>
            <Em>{held}</Em>{" "}
            {team
              ? `goes back to ${team}’s analysis time.`
              : "of analysis time is released."}
          </ConfirmNote>
        )}
      </ConfirmDialog>
    </span>
  );
}
