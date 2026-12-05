"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { MenuSelect } from "@/components/ui/menu-select";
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
