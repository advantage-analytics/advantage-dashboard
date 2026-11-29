"use client";

import {
  ConfirmAside,
  ConfirmDialog,
  ConfirmProse,
  Em,
} from "@/components/ui/confirm-dialog";
import type { CancelCopy } from "@/lib/billing/plan-page-view";

/**
 * "Cancel Player?" — one question, no survey and no counter-offer. Red is on
 * the press that ends the plan and nowhere before it: the row that opens this
 * is plain. What it says is `cancelCopy()`'s.
 */
export function CancelPlanDialog({
  open,
  onOpenChange,
  copy,
  pending,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  copy: CancelCopy;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.contract}
      cancelLabel={copy.keep}
      confirmLabel="Cancel plan"
      pendingLabel="Canceling…"
      tone="danger"
      pending={pending}
      error={error}
      onConfirm={onConfirm}
    >
      <ConfirmProse>
        <p>
          {copy.until.lead}
          {copy.until.hours && <Em>{copy.until.hours}</Em>}
          {copy.until.rest} After that you&apos;re on <Em>Free</Em>:{" "}
          {copy.after}
        </p>
        <ConfirmAside>
          Your matches, reports and extra hours stay. You can come back any
          time.
        </ConfirmAside>
      </ConfirmProse>
    </ConfirmDialog>
  );
}
