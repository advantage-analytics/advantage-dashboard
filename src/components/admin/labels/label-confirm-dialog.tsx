"use client";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { labelConfirmCopy, type LabelConfirm } from "./label-confirm";

/**
 * The console's one confirm, drawn by the product's `ConfirmDialog`: publish
 * the session (listing what is still open, with "Mark errors" as its second
 * answer while any is unmarked) or reopen it. No edit asks: each is one Undo
 * away. Nothing is written on Cancel.
 */
export function LabelConfirmDialog({
  confirm,
  onCancel,
  onConfirm,
  onAlternative,
  pending = false,
}: {
  confirm: LabelConfirm | null;
  onCancel: () => void;
  /** The dialog's action. */
  onConfirm: (confirm: LabelConfirm) => void;
  /** The second answer, on the confirms that have one (`alternativeLabel`). */
  onAlternative?: (confirm: LabelConfirm) => void;
  /** The action is running and the dialog stays open for it (the boards). */
  pending?: boolean;
}) {
  if (!confirm) return null;
  const copy = labelConfirmCopy(confirm);
  const completeList =
    confirm.kind === "complete-session" ? confirm.warnings : [];

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={copy.title}
      description={copy.description}
      confirmLabel={copy.confirmLabel}
      pendingLabel={copy.pendingLabel}
      tone={copy.tone}
      pending={pending}
      footerLeft={
        copy.alternativeLabel && onAlternative ? (
          <button
            type="button"
            data-confirm-alternative=""
            disabled={pending}
            onClick={() => onAlternative(confirm)}
            className={TEXT_ACTION}
          >
            {copy.alternativeLabel}
          </button>
        ) : undefined
      }
      onConfirm={() => onConfirm(confirm)}
    >
      {completeList.length > 0 ? (
        <ul
          data-complete-warnings=""
          className="flex list-disc flex-col gap-1 pl-4 text-[13px] text-[var(--ink-700)]"
        >
          {completeList.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}

/** The footer's quiet blue text action (DS footer grammar): no icon. */
const TEXT_ACTION =
  "cursor-pointer rounded-[var(--radius-cell)] text-[12px] font-medium whitespace-nowrap text-[var(--blue)] transition-colors hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";
