/**
 * The console's questions, as data: which confirm is open, and what it says.
 * Publish and Reopen alone ask, since no Undo takes them back; every edit is
 * written at once (the user, 2026-12-24).
 * Pure, so a spec can hold the copy without mounting Radix. Nothing is written
 * while a confirm is open: the write happens on the dialog's action, and Cancel
 * leaves every row as it was.
 */
export type LabelConfirm =
  | {
      kind: "complete-session";
      /** What is still open (`completeWarnings`); empty when nothing is. */
      warnings: readonly string[];
      /**
       * How many errors are not yet marked forced or unforced (`errorStops`).
       * Any at all and the confirm says what publishing past them means, and
       * offers to mark them.
       */
      unmarked: number;
      /**
       * Who publishes. Absent: the admin. A labeller's publish shows the
       * player at once and waits for an admin's check; a practice copy is
       * graded, never published, so it is submitted instead.
       */
      audience?: "labeller" | "practice";
    }
  | {
      kind: "reopen-session";
      /**
       * Reopening a submitted session hands it back to its labeller: nothing
       * was published, so the athlete's match is unchanged. Absent: from
       * complete, where the match keeps its points and Verified by Advantage.
       */
      from?: "submitted";
    };

export interface LabelConfirmCopy {
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel: string;
  tone: "primary" | "danger";
  /** A second answer at the footer's left; absent on every confirm but one. */
  alternativeLabel?: string;
}

/** Publish with errors unmarked: what publishing past them means. */
function unmarkedCompleteCopy(
  n: number,
  audience: "labeller" | "practice" | undefined,
): LabelConfirmCopy {
  const errors = `${n} ${n === 1 ? "error" : "errors"}`;
  if (audience === "practice") {
    return {
      title: `Submit with ${errors} unmarked?`,
      description:
        "It is graded as it stands, with plain Errors and no forced and unforced split, and you can no longer edit it.",
      confirmLabel: "Submit anyway",
      pendingLabel: "Submitting…",
      tone: "primary",
      alternativeLabel: "Mark errors",
    };
  }
  return {
    title: `Publish with ${errors} unmarked?`,
    description:
      audience === "labeller"
        ? "The player sees the match straight away, rebuilt from these labels with Verified by Advantage, plain Errors and no forced and unforced split. An admin may send it back for you to finish them."
        : "The athlete's match is rebuilt from these labels and shows Verified by Advantage, with plain Errors and no forced and unforced split. Any marks you made are kept, and Reopen lets you finish them and publish again.",
    confirmLabel: "Publish anyway",
    pendingLabel: "Publishing…",
    tone: "primary",
    alternativeLabel: "Mark errors",
  };
}

export function labelConfirmCopy(confirm: LabelConfirm): LabelConfirmCopy {
  switch (confirm.kind) {
    case "complete-session":
      if (confirm.unmarked > 0) {
        return unmarkedCompleteCopy(confirm.unmarked, confirm.audience);
      }
      if (confirm.audience === "practice") {
        return {
          title: "Submit?",
          description:
            "It is graded as it stands, and you can no longer edit it. A practice copy never reaches a player.",
          confirmLabel: "Submit",
          pendingLabel: "Submitting…",
          tone: "primary",
        };
      }
      if (confirm.audience === "labeller") {
        return {
          title: "Publish?",
          description:
            "The player sees the match straight away, rebuilt from these labels, with Verified by Advantage, and you can no longer edit it. An admin may send it back for you to finish.",
          confirmLabel: "Publish",
          pendingLabel: "Publishing…",
          tone: "primary",
        };
      }
      return {
        title: "Publish?",
        description:
          confirm.warnings.length === 0
            ? "Every point is checked and the score adds up. The athlete's match is rebuilt from these labels: statistics, points and summary, and it shows Verified by Advantage. The version it replaces is backed up, and Reopen lets you edit and publish again."
            : "Some things are still open. Publishing anyway rebuilds the athlete's match from these labels as they are, and it shows Verified by Advantage. The version it replaces is backed up, and Reopen lets you fix them and publish again.",
        confirmLabel: "Publish",
        pendingLabel: "Publishing…",
        tone: "primary",
      };
    case "reopen-session":
      if (confirm.from === "submitted") {
        return {
          title: "Reopen for labelling?",
          description:
            "The labeller can edit this match again and submit it once more. Nothing was published, so the athlete's match is unchanged.",
          confirmLabel: "Reopen",
          pendingLabel: "Reopening…",
          tone: "primary",
        };
      }
      return {
        title: "Reopen for editing?",
        description:
          "The athlete keeps seeing the published match, still Verified by Advantage. Your edits reach them when you publish again.",
        confirmLabel: "Reopen",
        pendingLabel: "Reopening…",
        tone: "primary",
      };
  }
}
