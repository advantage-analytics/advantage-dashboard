"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, MoreHorizontal } from "lucide-react";
import { IntentLink } from "@/components/dashboard/shared/intent-link";
import { MENU_ROW_ICON } from "@/components/admin/request-drawer";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { usePublishHeaderSlot } from "@/components/dashboard/header-slot";
import { surnameLabels } from "@/lib/data/match-utils";
import { copyFeedback, copyText, type CopyResult } from "./admin-report-copy";

/** The page's bounded box, under the admin header, which carries the way back. */
export const ADMIN_REPORT_BOX =
  "flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-[var(--surface-card)]";

/** The way back from a match's report: the Matches list, row highlighted. */
export function reportBackHref(matchId: string): string {
  return `/admin/matches?id=${encodeURIComponent(matchId)}`;
}

/** The rail's closing line: an admin sees the report read-only. */
export function ReadOnlyRailNote() {
  return (
    <p className="m-0 border-t border-[var(--border-hairline)] px-5 py-4 text-[12px] text-[var(--ink-600)]">
      Share and Ask are hidden while viewing as admin.
    </p>
  );
}

/** "8f3d21c6…7b31". */
function shortId(id: string): string {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

/**
 * Which match this is, in the admin header after "Matches ›" (`AdminHeader`
 * draws that link, from the address). Last names, since the rail beneath
 * carries the full ones. Draws nothing itself.
 *
 * Esc goes back to Matches, unless something on the page owns Esc right now:
 * a field, a menu, a dialog, the film room in fullscreen. The header's link
 * says so (`aria-keyshortcuts`, its tooltip).
 */
export function AdminReportCrumb({
  matchId,
  player,
  opponent,
}: {
  matchId: string;
  player: string;
  opponent: string;
}) {
  const router = useRouter();
  const backHref = reportBackHref(matchId);
  const [you, opp] = surnameLabels(player, opponent);
  usePublishHeaderSlot(
    useMemo(
      () => (
        <span aria-current="page" className="truncate text-[var(--ink-900)]">
          {you} vs {opp}
        </span>
      ),
      [you, opp],
    ),
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      if (document.fullscreenElement) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [data-radix-popper-content-wrapper]",
        )
      )
        return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="menu"], [data-radix-popper-content-wrapper]',
        )
      )
        return;
      event.preventDefault();
      router.push(backHref);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, backHref]);

  return null;
}

/** The player's own title-row buttons: no box until the pointer is on one. */
const QUIET =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-[12px] whitespace-nowrap text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]";

/**
 * What an admin can do with a match, where the player's page keeps its own
 * actions: beside the title. The one action is the label console; the two ids
 * the scripts and logs key on (the match's, the analysis job's) sit behind
 * the "⋯" menu, copied on select.
 */
export function AdminReportActions({
  matchId,
  labelHref,
  job,
}: {
  matchId: string;
  labelHref: string | null;
  /** The latest analysis job, when the match has one. */
  job: { id: string; status: string } | null;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // What the last copy did, said quietly beside the buttons for a moment.
  const [copied, setCopied] = useState<CopyResult | null>(null);
  const [feedback] = useState(() => copyFeedback(setCopied));

  useEffect(() => feedback.dispose, [feedback]);

  function copy(value: string) {
    setMenuOpen(false);
    void copyText(navigator.clipboard, value).then(feedback.say);
  }

  const copyIcon = (
    <Copy className={MENU_ROW_ICON} strokeWidth={1.5} aria-hidden />
  );

  return (
    <>
      {/* Always mounted, so the polite region exists before its text does
          and a screen reader announces the change; empty, it takes back the
          gap it would add. First, so the buttons never move for it. */}
      <span
        role="status"
        aria-live="polite"
        className="min-w-0 text-[12px] whitespace-nowrap text-[var(--ink-600)] empty:-mr-2"
      >
        {copied}
      </span>
      {labelHref && (
        <IntentLink href={labelHref} className={`${QUIET} px-2.5`}>
          Open in Labels
        </IntentLink>
      )}
      <ChromeTooltip label="Match ids" hidden={menuOpen}>
        {/* The tooltip and the menu each want the trigger's props, so the
            tooltip anchors to this span, as the player's More menu does. */}
        <span className="inline-flex">
          <FloatMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            width={244}
            align="end"
            label="Match ids"
            trigger={
              <button
                type="button"
                aria-label="Match ids"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className={`${QUIET} w-8`}
              >
                <MoreHorizontal
                  className="size-[15px]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            }
          >
            <FloatMenuItem
              label="Copy match id"
              description={shortId(matchId)}
              icon={copyIcon}
              onSelect={() => copy(matchId)}
            />
            {job ? (
              <FloatMenuItem
                label="Copy analysis job id"
                description={`${shortId(job.id)} · ${job.status}`}
                icon={copyIcon}
                onSelect={() => copy(job.id)}
              />
            ) : null}
          </FloatMenu>
        </span>
      </ChromeTooltip>
    </>
  );
}
