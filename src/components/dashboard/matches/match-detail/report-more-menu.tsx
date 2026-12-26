"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  MoreHorizontal,
  Pencil,
  Trash2,
  UserRoundCheck,
} from "lucide-react";
import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  DESTRUCTIVE_ICON,
  DESTRUCTIVE_ROW,
  MENU_ROW_ICON,
} from "@/components/dashboard/matches/match-actions/menu-row-classes";
import { toCheckWords } from "@/components/dashboard/matches/match-detail/to-check-words";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { planOnlyAccount } from "@/lib/billing/checkout-view";
import { planFor } from "@/lib/user/plan";
import { cn } from "@/lib/utils";

// Both dialogs mount only once their row is chosen, so their code (the edit
// form is large) is fetched then rather than with every match page.
const EditMatchDialog = dynamic(
  () =>
    import("@/components/dashboard/matches/match-actions/edit-match-dialog").then(
      (m) => m.EditMatchDialog,
    ),
  { ssr: false },
);
const DeleteMatchDialog = dynamic(
  () =>
    import("@/components/dashboard/matches/match-actions/delete-match-dialog").then(
      (m) => m.DeleteMatchDialog,
    ),
  { ssr: false },
);

// Stripe's form comes with it, so it is fetched only when the row is chosen.
const PlanCheckoutDialog = dynamic(
  () =>
    import("@/components/dashboard/billing/plan-checkout-dialog").then(
      (m) => m.PlanCheckoutDialog,
    ),
  { ssr: false },
);

/**
 * The ⋯ menu at the end of the title row (user, 2026-12-25): Check match with
 * how much is left in plain grey, or Edit points once nothing is; Edit match;
 * Get this match verified; then Delete match below a hairline. Only what
 * works is listed. The check row is the one way in from Statistics and
 * Visualizations, and Video's points list ends in the same words.
 *
 * On a match Verified by Advantage nothing can be checked, so that row goes
 * and Edit match says the score is locked. An admin keeps the compare with
 * the analyst's labels, which opens from the same room.
 *
 * Edit and Delete are for who may manage the match (`mayManageMatch`); the
 * server refuses everyone else.
 *
 * Delete follows the DS rather than F6's standing red label: it rests grey
 * and turns `--danger` on hover or focus, the same classes `MatchActionsMenu`
 * ships for the same row. The dialog names the match through
 * `useMatchSides()` — the viewer's name first — never player1/player2 order
 * (guardrails §4). With no `onDeleted`, `DeleteMatchDialog` sees it is on this
 * match's own page and routes back to the matches list.
 *
 * The trigger answers hover with a dark tooltip, hidden while the menu or one
 * of its dialogs is open (the control has already said what it is). No focus
 * classes: `focus.css` rings buttons.
 */
export function MatchReportMoreMenu({
  countLeft,
}: {
  /**
   * Counts what is left to check from the points as they are now, and keeps
   * the number on a match nobody has counted.
   */
  countLeft?: (matchId: string) => Promise<number | null>;
}) {
  // A read-only report (the public link, the sample match) offers nothing to
  // edit, check or delete, so the menu is absent rather than empty. The guard
  // sits out here so the menu's own hooks below are never called conditionally.
  const { meta, actions, state } = useMatchReport();
  if (meta.readOnly) return null;
  // Nothing this viewer may do: no menu.
  if (!meta.canManage && !meta.canClean && !meta.verifyOffer) return null;
  return (
    <MoreMenu
      matchId={meta.matchId}
      canManage={meta.canManage}
      canClean={meta.canClean}
      canCompare={meta.canCompare}
      checkLeft={state.checkLeft}
      setCheckLeft={actions.setCheckLeft}
      countLeft={countLeft}
      verifyOffer={meta.verifyOffer}
      openCleaning={actions.openCleaning}
    />
  );
}

function MoreMenu({
  matchId,
  canManage,
  canClean,
  canCompare,
  checkLeft,
  setCheckLeft,
  countLeft,
  verifyOffer,
  openCleaning,
}: {
  matchId: string;
  canManage: boolean;
  canClean: boolean;
  canCompare: boolean;
  checkLeft: number | null;
  setCheckLeft: (left: number | null) => void;
  countLeft?: (matchId: string) => Promise<number | null>;
  verifyOffer: { seconds: number; plan: string } | null;
  openCleaning: () => void;
}) {
  const router = useRouter();
  const [verifyOpen, setVerifyOpen] = useState(false);
  const sides = useMatchSides();
  const { match } = useMatchData();
  const verified = Boolean(match.verification);
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // The number is counted when the menu opens, unless Video already has: the
  // one saved with the match can be older than the checks. One nobody has
  // counted at all is counted straight away, for the Matches list too.
  const stored = match.toCheck ?? null;
  const left = checkLeft ?? stored;
  const wantsCount =
    canClean && !verified && checkLeft === null && (open || stored === null);
  useEffect(() => {
    if (!wantsCount || !countLeft) return;
    let live = true;
    countLeft(matchId)
      .then((counted) => {
        if (live && counted !== null) setCheckLeft(counted);
      })
      // Offline or refused: the row stands without its number.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [wantsCount, countLeft, matchId, setCheckLeft]);

  return (
    <>
      <ChromeTooltip
        label="More"
        hidden={open || editOpen || deleteOpen || verifyOpen}
      >
        {/* The tooltip and the popover each want to own the trigger's props
            (both are `asChild`), and `FloatMenu` is a component rather than
            an element — so the tooltip anchors to this span, as in
            `MatchActionsMenu`. */}
        <span className="inline-flex">
          <FloatMenu
            open={open}
            onOpenChange={setOpen}
            width={212}
            align="end"
            label="More"
            trigger={
              <button
                type="button"
                aria-label="More"
                aria-haspopup="menu"
                aria-expanded={open}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--nav-fg)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]"
              >
                <MoreHorizontal
                  className="size-[15px]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            }
          >
            {canClean && !verified && (
              <FloatMenuItem
                label={left === 0 ? "Edit points" : "Check match"}
                meta={checkLeft ? toCheckWords(checkLeft) : undefined}
                icon={
                  <UserRoundCheck
                    className={MENU_ROW_ICON}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                onSelect={() => {
                  setOpen(false);
                  openCleaning();
                }}
              />
            )}

            {/* An analyst's own tool, on a match whose points are locked. */}
            {canCompare && verified && (
              <FloatMenuItem
                label="Compare with the analyst"
                icon={
                  <UserRoundCheck
                    className={MENU_ROW_ICON}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                onSelect={() => {
                  setOpen(false);
                  openCleaning();
                }}
              />
            )}

            {canManage && (
              <FloatMenuItem
                label="Edit match"
                // Verified by Advantage (D1): the row still opens Edit match,
                // where the score shows locked beside "Tell us".
                description={verified ? "Score is locked" : undefined}
                icon={
                  <Pencil
                    className={MENU_ROW_ICON}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                onSelect={() => {
                  setOpen(false);
                  setEditOpen(true);
                }}
              />
            )}

            {verifyOffer && (
              <FloatMenuItem
                label="Get this match verified"
                description="A person checks every point"
                icon={
                  <BadgeCheck
                    className={MENU_ROW_ICON}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                onSelect={() => {
                  setOpen(false);
                  setVerifyOpen(true);
                }}
              />
            )}

            {canManage && (
              <>
                <FloatMenuDivider />

                <FloatMenuItem
                  label="Delete match"
                  icon={
                    <Trash2
                      className={cn(MENU_ROW_ICON, DESTRUCTIVE_ICON)}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  }
                  className={DESTRUCTIVE_ROW}
                  onSelect={() => {
                    setOpen(false);
                    setDeleteOpen(true);
                  }}
                />
              </>
            )}
          </FloatMenu>
        </span>
      </ChromeTooltip>

      {editOpen && (
        <EditMatchDialog
          matchId={matchId}
          open={editOpen}
          onOpenChange={setEditOpen}
        />
      )}
      {verifyOpen && verifyOffer && (
        <PlanCheckoutDialog
          open={verifyOpen}
          onOpenChange={setVerifyOpen}
          mode={{
            kind: "verify-match",
            neededSeconds: verifyOffer.seconds,
            matchId,
          }}
          account={planOnlyAccount(planFor(verifyOffer.plan).id)}
          onDone={() => {
            // The report redraws as Verification pending, with checking locked.
            setVerifyOpen(false);
            router.refresh();
          }}
        />
      )}
      {deleteOpen && (
        <DeleteMatchDialog
          matchId={matchId}
          matchLabel={`${sides.you.name} vs ${sides.opp.name}`}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}
    </>
  );
}
