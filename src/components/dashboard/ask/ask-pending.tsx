"use client";

import { usePathname } from "next/navigation";
import {
  PendingBar,
  PendingFrame,
} from "@/components/dashboard/loading/pending";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { isPaidPlan } from "@/lib/user/plan";
import { cn } from "@/lib/utils";
import { askCopy } from "./ask-copy";
import {
  ASK_RAIL,
  ASK_RAIL_CLOSED,
  ASK_RAIL_FILTER_MIN,
  ASK_RAIL_OPEN,
  AskFrame,
  AskIntro,
} from "./ask-frame";
import { useRecalledAskShape, useRecalledRailClosed } from "./ask-shape-memory";
import { PERSONAL_ASK_SCOPE } from "@/lib/services/ask/scope";

const ROW_WIDTHS = ["w-44", "w-36", "w-48", "w-40"];

/**
 * Ask while its loaders resolve, on both routes: the page's own frame
 * (`AskFrame` and `AskIntro`, the ones the loaded page uses), the title and
 * the personal page's quiet link as real text, and bars only where something
 * is arriving. The rail's rows, its foot and the suggestions are the ones
 * this workspace last had (`ask-shape-memory.ts`).
 *
 * `pulse={false}` because the frame holds that real text: it renders still
 * and the bars pulse on their own.
 */
export function AskPending() {
  const kind = usePathname().startsWith("/dashboard/team")
    ? "team"
    : "personal";
  const { active, viewer } = useWorkspace();
  const { rail, starters } = useRecalledAskShape(kind, active.id);
  const closed = useRecalledRailClosed();
  // A first visit: a month of questions, long enough for the filter field.
  const groups = rail?.groups ?? [ASK_RAIL_FILTER_MIN];
  const foot =
    rail?.foot ??
    (active.unlimitedVideo || (kind === "personal" && isPaidPlan(viewer.plan))
      ? "lines"
      : "meter");
  const rows = groups.reduce((sum, count) => sum + count, 0);

  return (
    <PendingFrame label="Ask" pulse={false}>
      <AskFrame
        rail={
          closed ? (
            <div
              className={cn(
                ASK_RAIL,
                ASK_RAIL_CLOSED,
                "items-center gap-1 py-3",
              )}
            >
              <PendingBar className="size-8 rounded-[var(--radius-element)]" />
              <PendingBar className="size-8 rounded-[var(--radius-element)]" />
            </div>
          ) : (
            <div className={cn(ASK_RAIL, ASK_RAIL_OPEN)}>
              <div className="flex items-center gap-1.5 px-3 pt-3 pb-2">
                <PendingBar className="h-8 flex-1 rounded-[var(--radius-button)]" />
                <PendingBar className="size-8 rounded-[var(--radius-element)]" />
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-3 pt-2 pb-4">
                {rows >= ASK_RAIL_FILTER_MIN && (
                  <PendingBar className="h-8 shrink-0 rounded-[var(--radius-element)]" />
                )}
                {rows === 0 && (
                  <div className="text-body-sm flex h-[1lh] shrink-0 items-center px-2">
                    <PendingBar className="h-2.5 w-40" />
                  </div>
                )}
                {groups.map((count, group) => (
                  <div key={group} className="flex shrink-0 flex-col gap-0.5">
                    {/* The heading's own line, so the rows start where its
                        words will have put them. */}
                    <div className="eyebrow-sm px-2 pb-1.5">
                      <span className="flex h-[1lh] items-center">
                        <PendingBar className="h-2 w-16" />
                      </span>
                    </div>
                    {Array.from({ length: count }, (_, row) => (
                      <div key={row} className="flex h-9 items-center px-2">
                        <PendingBar
                          className={ROW_WIDTHS[row % ROW_WIDTHS.length]}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {foot !== "none" && (
                <div
                  className={cn(
                    "flex flex-col border-t border-[var(--border-hairline)] px-5 pt-3.5 pb-4",
                    foot === "meter" ? "gap-2" : "gap-1",
                  )}
                >
                  <span className="flex h-[1lh] items-center text-[12px]">
                    <PendingBar className="h-2.5 w-28" />
                  </span>
                  {foot === "meter" && (
                    <PendingBar
                      className={cn(
                        "w-full",
                        kind === "team" ? "h-1.5" : "h-1",
                      )}
                    />
                  )}
                  <span className="flex h-[1lh] items-center text-[11px]">
                    <PendingBar className="h-2 w-24" />
                  </span>
                </div>
              )}
            </div>
          )
        }
      >
        <AskIntro lead={<PendingBar className="w-56" />}>
          <div className="flex flex-col gap-3">
            {/* The composer's box: its field and its one row of controls. */}
            <PendingBar className="h-[105px] w-full rounded-[var(--radius-button)]" />
            {starters.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {starters.map((width, index) => (
                  <span key={index} style={{ width }} className="max-w-full">
                    <PendingBar className="h-[26px] rounded-full" />
                  </span>
                ))}
              </div>
            )}
          </div>
          {kind === "personal" && (
            <span className="text-micro self-start">
              {askCopy(PERSONAL_ASK_SCOPE).sendVideo}
            </span>
          )}
        </AskIntro>
      </AskFrame>
    </PendingFrame>
  );
}
