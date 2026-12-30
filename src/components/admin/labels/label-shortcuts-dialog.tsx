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
import { KeyChips } from "@/components/ui/kbd";
import { KeyWords, useWindowsKeys } from "@/components/ui/key-names";
import { cn } from "@/lib/utils";
import { shortcutGroupsFor, type LabelShortcutGroup } from "./label-shortcuts";

/**
 * The label console's shortcut sheet: the ten essentials, then every other
 * key it reads (`LABEL_SHORTCUT_GROUPS`), opened by ⌘ / or ? and by the rail header's
 * keyboard button. The DS Dialog in its light form — the white surface the
 * console's confirms already portal out to over the black view — at
 * `ConfirmDialog`'s geometry (16px title over a 12px contract sentence, a 28px
 * close, 24px inset), 840px wide: every group runs in three columns, two or one on a
 * narrower window, so the whole sheet fits a laptop with little scrolling. Each row is the Help
 * center's shortcut row: a 12px action, an optional 11px note, `Kbd` chips at
 * the right, a hairline over each.
 *
 * `dark` is the film room's: the same sheet on the dark tokens, black over the
 * film like the room's menus.
 *
 * Added 2026-10-26: the keys were otherwise only on the court's strip while
 * placing, and in tooltips.
 */
export function LabelShortcutsDialog({
  open,
  audience = "admin",
  groups,
  description,
  dark = false,
  onOpenChange,
}: {
  open: boolean;
  /** A labeller's sheet leaves out the admin-only keys (the shot kinds). */
  audience?: "admin" | "labeller";
  /** Another surface's own keys (the film room's review); absent, the console's. */
  groups?: readonly LabelShortcutGroup[];
  /** The sentence under the title; absent, the console's. */
  description?: string;
  /** Black, over the film (the film room's review); absent, the light sheet. */
  dark?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const all = groups ?? shortcutGroupsFor(audience);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        data-label-shortcuts=""
        // A column that clips: the list scrolls inside the panel when the
        // window is shorter than the sheet (a 900px laptop).
        className={cn(
          "flex flex-col gap-0 overflow-hidden border-0 bg-[var(--surface-card)] p-0 outline-none sm:max-w-none",
          dark && "dark focus-on-dark border border-white/10",
        )}
        style={{
          width: "840px",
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
          <ShortcutGroups groups={all} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The groups, those marked `more` folded behind "All shortcuts". Mounted with
 * the sheet, so each opening starts on the essentials again. The fold opens by
 * height, and the sheet, centred, grows with it.
 */
function ShortcutGroups({ groups }: { groups: readonly LabelShortcutGroup[] }) {
  const windows = useWindowsKeys();
  const [showMore, setShowMore] = useState(false);
  const more = groups.filter((group) => group.more);
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={GROUP_STACK}>
          {groups
            .filter((group) => !group.more)
            .map((group) => (
              <ShortcutGroup key={group.label} group={group} />
            ))}
        </div>
        {more.length > 0 ? (
          <div
            data-shortcuts-fold=""
            inert={!showMore}
            className={cn(
              "grid transition-[grid-template-rows,opacity] ease-[var(--ease-primary)] motion-reduce:transition-none",
              showMore
                ? "grid-rows-[1fr] duration-[380ms]"
                : "grid-rows-[0fr] opacity-0 duration-[260ms]",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <div className={cn(GROUP_STACK, "pt-5")}>
                {more.map((group) => (
                  <ShortcutGroup key={group.label} group={group} />
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      <div className="flex min-h-7 shrink-0 items-center justify-between gap-4">
        {more.length > 0 ? (
          <button
            type="button"
            data-shortcuts-more=""
            aria-expanded={showMore}
            onClick={() => setShowMore((was) => !was)}
            className="-ml-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-button)] px-1.5 text-[12px] font-medium text-[var(--ink-700)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
          >
            {showMore ? "Fewer shortcuts" : "All shortcuts"}
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform duration-[380ms] ease-[var(--ease-primary)] motion-reduce:transition-none",
                showMore && "rotate-180",
              )}
              strokeWidth={1.6}
              aria-hidden
            />
          </button>
        ) : null}
        {windows ? null : (
          <p className="text-[11px] text-[var(--ink-600)]">
            Use Ctrl instead of ⌘ on Windows and Linux.
          </p>
        )}
      </div>
    </>
  );
}

const GROUP_STACK = "flex flex-col gap-5";

/** One group: its rows fill down, then across, so pairs read in order. */
function ShortcutGroup({ group }: { group: LabelShortcutGroup }) {
  const count = group.items.length;
  return (
    <div
      data-shortcut-group={group.label}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <span className="eyebrow">{group.label}</span>
      <dl
        className="flex flex-col sm:grid sm:grid-flow-col sm:grid-cols-2 sm:[grid-template-rows:repeat(var(--rows-2),auto)] sm:gap-x-7 lg:grid-cols-3 lg:[grid-template-rows:repeat(var(--rows-3),auto)]"
        style={
          {
            "--rows-2": Math.ceil(count / 2),
            "--rows-3": Math.ceil(count / 3),
          } as React.CSSProperties
        }
      >
        {group.items.map((shortcut) => (
          <div
            key={shortcut.action}
            className="flex items-center justify-between gap-4 border-t border-[var(--border-hairline)] py-1"
          >
            <dd className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12px] leading-[1.45] text-[var(--ink-900)]">
                {shortcut.action}
              </span>
              {shortcut.note ? (
                <span className="text-[11px] leading-[1.4] text-[var(--ink-600)]">
                  <KeyWords>{shortcut.note}</KeyWords>
                </span>
              ) : null}
            </dd>
            <dt className="flex shrink-0 items-center gap-1">
              <KeyChips keys={shortcut.keys} />
            </dt>
          </div>
        ))}
      </dl>
    </div>
  );
}
