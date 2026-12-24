"use client";

import { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { shortcutGroupsFor, type LabelShortcutGroup } from "./label-shortcuts";

/**
 * The label console's shortcut sheet: the ten essentials, then every other
 * key it reads (`LABEL_SHORTCUT_GROUPS`), opened by ⌘ / or ? and by the rail header's
 * keyboard button. The DS Dialog in its light form — the white surface the
 * console's confirms already portal out to over the black view — at
 * `ConfirmDialog`'s geometry (16px title over a 12px contract sentence, a 28px
 * close, 24px inset), 560px wide for two columns. Each row is the Help
 * center's shortcut row: a 12px action, an optional 11px note, `Kbd` chips at
 * the right, hairlines between.
 *
 * Added 2026-10-26: the keys were otherwise only on the court's strip while
 * placing, and in tooltips.
 */
export function LabelShortcutsDialog({
  open,
  audience = "admin",
  groups,
  description,
  onOpenChange,
}: {
  open: boolean;
  /** A labeller's sheet leaves out the admin-only keys (the shot kinds). */
  audience?: "admin" | "labeller";
  /** Another surface's own keys (the film room's review); absent, the console's. */
  groups?: readonly LabelShortcutGroup[];
  /** The sentence under the title; absent, the console's. */
  description?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const all = groups ?? shortcutGroupsFor(audience);
  const hasMore = all.some((group) => group.more);
  // The groups marked `more` wait behind "All shortcuts"; each opening of
  // the sheet starts on the essentials again.
  const [showMore, setShowMore] = useState(false);
  const shown = all.filter((group) => !group.more || showMore);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setShowMore(false);
        onOpenChange(next);
      }}
    >
      <DialogContent
        hideCloseButton
        data-label-shortcuts=""
        // A column that clips: the list scrolls inside the panel when the
        // window is shorter than the sheet (a 900px laptop).
        className="flex flex-col gap-0 overflow-hidden border-0 bg-[var(--surface-card)] p-0 outline-none sm:max-w-none"
        style={{
          width: "560px",
          maxWidth: "calc(100vw - 32px)",
          maxHeight: "calc(100dvh - 64px)",
          borderRadius: "var(--radius-card)",
          boxShadow: "var(--shadow-dropdown)",
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-[18px] p-6 pb-5">
          <div className="flex items-start gap-2.5">
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-left text-[16px] font-medium text-[var(--ink-900)]">
                Keyboard shortcuts
              </DialogTitle>
              <DialogDescription className="mt-1 text-left text-[12px] leading-[1.55] text-pretty text-[var(--ink-600)]">
                {description ??
                  "Shot keys act on the selected shot. A text field or an open menu keeps its own keys."}
              </DialogDescription>
            </div>
            <DialogClose
              aria-label="Close"
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </DialogClose>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-x-7 gap-y-5 overflow-y-auto sm:grid-cols-2">
            {shown.map((group) => (
              <div
                key={group.label}
                data-shortcut-group={group.label}
                className={cn(
                  "flex min-w-0 flex-col gap-1.5",
                  group.wide && "sm:col-span-2",
                )}
              >
                <span className="eyebrow">{group.label}</span>
                <dl
                  className={cn(
                    "flex flex-col",
                    // Two columns that fill down, so the pairs read in order.
                    group.wide &&
                      "sm:grid sm:grid-flow-col sm:grid-cols-2 sm:[grid-template-rows:repeat(var(--rows),auto)] sm:gap-x-7",
                  )}
                  style={
                    group.wide
                      ? ({
                          "--rows": Math.ceil(group.items.length / 2),
                        } as React.CSSProperties)
                      : undefined
                  }
                >
                  {group.items.map((shortcut) => (
                    <div
                      key={shortcut.action}
                      className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] py-1.5 last:border-b-0"
                    >
                      <dd className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-[12px] leading-[1.45] text-[var(--ink-900)]">
                          {shortcut.action}
                        </span>
                        {shortcut.note ? (
                          <span className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                            {shortcut.note}
                          </span>
                        ) : null}
                      </dd>
                      <dt className="flex shrink-0 items-center gap-1">
                        {shortcut.keys.map((key) => (
                          <Kbd key={key}>{key}</Kbd>
                        ))}
                      </dt>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
            {hasMore ? (
              <button
                type="button"
                data-shortcuts-more=""
                aria-expanded={showMore}
                onClick={() => setShowMore((was) => !was)}
                className="-ml-1.5 inline-flex h-7 cursor-pointer items-center gap-1 justify-self-start rounded-[var(--radius-button)] px-1.5 text-[12px] font-medium text-[var(--ink-700)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:col-span-2"
              >
                {showMore ? "Fewer shortcuts" : "All shortcuts"}
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform",
                    showMore && "rotate-180",
                  )}
                  strokeWidth={1.6}
                  aria-hidden
                />
              </button>
            ) : null}
          </div>
          <p className="shrink-0 text-[11px] text-[var(--ink-600)]">
            Use Ctrl instead of ⌘ on Windows and Linux.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
