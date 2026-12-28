"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ListOrdered,
  MessageSquare,
  MoreHorizontal,
  Pencil,
} from "lucide-react";
import { MENU_ROW_ICON } from "@/components/dashboard/matches/match-actions/menu-row-classes";
import { useRememberProfileFrame } from "@/components/dashboard/loading/profile-shape-memory";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  teamAction,
  teamWriteMode,
} from "@/components/dashboard/opponents/add-opponent-team";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import {
  EditOpponentTeamDialog,
  type EditableOpponentTeam,
} from "./edit-opponent-team-dialog";
import { EditScoutedLineupDialog } from "./edit-scouted-lineup-dialog";
import { ICON_BUTTON } from "./profile-actions";

/**
 * The opponent profile's title-row actions: the roster profile's three, in its
 * order and its controls (`profile-actions.tsx`) — the match picker, Ask, ⋯.
 *
 * Its own component, not a mode of `ProfileActions`: that one edits a roster
 * row, and an opponent has none. What there is to change by hand is:
 *
 * - **Edit team**, where they play. It writes the matches against them, so it
 *   is offered exactly where `teamAction` says a write would reach one: staff
 *   over any meeting, a player over the meetings they recorded.
 * - **Edit lineup**, where they sit in their own team's singles. Only for a
 *   player the team has recorded from film, and only for staff
 *   (`canSetLineup`, `scouted_player()`'s own answer for this viewer).
 *
 * With neither, no ⋯. The database refuses either write regardless.
 */
export function OpponentProfileActions({
  name,
  firstName,
  askHref,
  matchScope = null,
  team,
  scouted,
}: {
  name: string;
  /** For Ask's tooltip. */
  firstName: string;
  /** The team's Ask page with this opponent tagged, or null to draw no link. */
  askHref: string | null;
  /** The "N of M matches" picker, drawn before Ask; null draws none. */
  matchScope?: ReactNode;
  /** The Opponents row's team and the matches it is written on, or null. */
  team: EditableOpponentTeam | null;
  /** The team's recorded player, or null for an opponent without one. */
  scouted: {
    playerId: string;
    lineupSpot: number | null;
    canSetLineup: boolean;
  } | null;
}) {
  const { active } = useWorkspace();
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<"team" | "lineup" | null>(null);

  const mode = team
    ? teamWriteMode(active, team.editableMatchIds.length)
    : null;
  const canEditTeam =
    team !== null &&
    teamAction(
      mode,
      Boolean(team.program || team.school || team.unattached),
      team.editableMatchIds.length,
      team.matchIds.length,
    ) !== null;
  const canEditLineup = scouted?.canSetLineup === true;
  const hasMenu = canEditTeam || canEditLineup;
  useRememberProfileFrame((askHref ? 1 : 0) + (hasMenu ? 1 : 0));

  return (
    <div className="flex shrink-0 items-center gap-1">
      {matchScope}

      {askHref && (
        <ChromeTooltip label={`Ask about ${firstName}`}>
          <Link
            href={askHref}
            aria-label={`Ask about ${firstName}`}
            data-ask-about="opponent"
            className={ICON_BUTTON}
          >
            <MessageSquare
              className="size-4"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </Link>
        </ChromeTooltip>
      )}

      {hasMenu && (
        <ChromeTooltip label="More" hidden={menuOpen || editing !== null}>
          {/* The tooltip and the popover each want to own the trigger's props
              (both are `asChild`), so the tooltip anchors to this span, as in
              `ProfileActions`. */}
          <span className="inline-flex">
            <FloatMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              width={212}
              align="end"
              label="More"
              trigger={
                <button
                  type="button"
                  aria-label="More"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className={ICON_BUTTON}
                >
                  <MoreHorizontal
                    className="size-4"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
              }
            >
              {canEditTeam && (
                <FloatMenuItem
                  label="Edit team"
                  icon={
                    <Pencil
                      className={MENU_ROW_ICON}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  }
                  onSelect={() => {
                    setMenuOpen(false);
                    setEditing("team");
                  }}
                />
              )}
              {canEditLineup && (
                <FloatMenuItem
                  label="Edit lineup"
                  icon={
                    <ListOrdered
                      className={MENU_ROW_ICON}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  }
                  onSelect={() => {
                    setMenuOpen(false);
                    setEditing("lineup");
                  }}
                />
              )}
            </FloatMenu>
          </span>
        </ChromeTooltip>
      )}

      {/* Mounted only while open, so each opening starts from the stored
          value and a refused save's line does not outlive the dialog. */}
      {editing === "team" && team && mode && (
        <EditOpponentTeamDialog
          name={name}
          firstName={firstName}
          mode={mode}
          programId={active.id}
          team={team}
          onClose={() => setEditing(null)}
        />
      )}
      {editing === "lineup" && scouted && (
        <EditScoutedLineupDialog
          playerId={scouted.playerId}
          playerName={name}
          lineupSpot={scouted.lineupSpot}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
