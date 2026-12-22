"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { cancelQueuedAnalysisAction } from "@/app/admin/matches/cancel-action";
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
  /** Whose analysis time it goes back to: a team's name, or "Personal". */
  workspace: string;
  variant?: "row" | "panel";
}) {
  const router = useRouter();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const held =
    reservedSeconds === undefined ? null : formatDuration(reservedSeconds);
  const owner = workspace === "Personal" ? "the player" : workspace;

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
      router.refresh();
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
              {held} goes back to {owner}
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
        title="Cancel this analysis?"
        description="It hasn't started yet. The video stays saved, and the uploader can send it for analysis again from the match page."
        tone="danger"
        confirmLabel="Cancel analysis"
        cancelLabel="Keep in line"
        pendingLabel="Cancelling…"
        pending={pending}
        error={error}
        onConfirm={cancel}
      >
        {held && (
          <ConfirmNote icon={<Clock aria-hidden />}>
            <Em>{held}</Em> goes back to {owner}&rsquo;s analysis time.
          </ConfirmNote>
        )}
      </ConfirmDialog>
    </span>
  );
}
