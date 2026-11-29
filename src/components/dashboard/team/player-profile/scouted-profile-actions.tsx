"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ListOrdered, Loader2, MoreHorizontal } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { MenuSelect } from "@/components/ui/menu-select";
import { MENU_ROW_ICON } from "@/components/dashboard/matches/match-actions/menu-row-classes";
import { SettingsField } from "@/components/dashboard/settings/settings-card";
import {
  DialogProblem,
  RosterDialog,
} from "@/components/dashboard/team/dialog-shell";
import { advButton } from "@/lib/ui/adv-button";
import {
  SCOUTED_LINEUP_FAILED,
  scoutedLineupOptions,
  scoutedLineupSpot,
  scoutedLineupValue,
} from "@/lib/data/scouted-lineup";
import { setScoutedLineup } from "@/lib/data/scouted-lineup-actions";
import { ICON_BUTTON } from "./profile-actions";

/**
 * The scouting profile's title-row actions: ⋯ with one row, **Edit lineup**.
 *
 * The same control as the roster profile's ⋯ (`profile-actions.tsx`): its
 * 32px icon button, its dark "More" tooltip, its `FloatMenu`. It is its own
 * component, and not a mode of `ProfileActions`, because that one edits a
 * roster row and this page has none: a scouted player is the team's own
 * `scouted_players` row, and the only thing staff change on it by hand is
 * where the player sits in their singles lineup.
 *
 * Staff only. `canSetLineup` is `scouted_player()`'s own answer for this
 * viewer; with it false nothing renders, as the roster's ⋯ is absent for a
 * teammate. The database refuses a write regardless (`set_scouted_lineup`).
 */
export function ScoutedProfileActions({
  playerId,
  playerName,
  lineupSpot,
  canSetLineup,
}: {
  playerId: string;
  /** For the dialog's sentence. */
  playerName: string;
  lineupSpot: number | null;
  canSetLineup: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);

  if (!canSetLineup) return null;

  return (
    <div className="flex shrink-0 items-center gap-1">
      <ChromeTooltip label="More" hidden={menuOpen || editing}>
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
                setEditing(true);
              }}
            />
          </FloatMenu>
        </span>
      </ChromeTooltip>

      {/* Mounted only while open, so each opening starts from the stored
          spot and a refused save's line does not outlive the dialog. */}
      {editing && (
        <EditScoutedLineupDialog
          playerId={playerId}
          playerName={playerName}
          lineupSpot={lineupSpot}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

/**
 * One field and Cancel / Save, in the roster dialogs' shell at the design
 * system's form width (440px).
 *
 * Saving goes through the `setScoutedLineup` Server Action as the signed-in
 * user. A refusal shows its one line and the dialog stays open on the value
 * that was refused; success closes it and refreshes the page, so the rail's
 * Lineup row and its date are the saved ones. While the save is in flight
 * the spinner rides in Save and Cancel, the X and Esc are held.
 */
export function EditScoutedLineupDialog({
  playerId,
  playerName,
  lineupSpot,
  onClose,
}: {
  playerId: string;
  playerName: string;
  lineupSpot: number | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [value, setValue] = useState(() => scoutedLineupValue(lineupSpot));
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function save() {
    setError(null);
    start(async () => {
      let result: Awaited<ReturnType<typeof setScoutedLineup>>;
      try {
        result = await setScoutedLineup({
          playerId,
          spot: scoutedLineupSpot(value),
        });
      } catch {
        setError(SCOUTED_LINEUP_FAILED);
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onClose();
      router.refresh();
    });
  }

  return (
    <RosterDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      width={440}
      title="Edit lineup"
      description={`Where ${playerName} plays in their team's singles lineup, as you last saw it.`}
      footer={
        <>
          <div className="flex-1" />
          <button
            type="button"
            className={advButton("outline")}
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={advButton("primary")}
            disabled={busy}
            onClick={save}
          >
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            Save
          </button>
        </>
      }
    >
      {/* `labelless`: a wrapping <label> would forward every click to the
          trigger and reopen the menu it just closed (`PlayerMenuField`). */}
      <SettingsField label="Lineup spot" labelless>
        <MenuSelect
          label="Lineup spot"
          variant="underline"
          value={value}
          options={scoutedLineupOptions(lineupSpot)}
          disabled={busy}
          onChange={setValue}
        />
      </SettingsField>
      <DialogProblem message={error} />
    </RosterDialog>
  );
}
