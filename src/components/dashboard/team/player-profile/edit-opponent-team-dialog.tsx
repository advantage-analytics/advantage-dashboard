"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  OpponentTeamField,
  type OpponentTeamChange,
} from "@/components/dashboard/matches/opponent-team-field";
import {
  applyOpponentTeam,
  describeApplies,
  UNATTACHED_CHOICE,
  type TeamChoice,
  type TeamWriteMode,
} from "@/components/dashboard/opponents/add-opponent-team";
import { SettingsField } from "@/components/dashboard/settings/settings-card";
import {
  DialogProblem,
  RosterDialog,
} from "@/components/dashboard/team/dialog-shell";
import { Checkbox } from "@/components/ui/checkbox";
import type { TeamOpponent } from "@/lib/data/team-opponents";
import { advButton } from "@/lib/ui/adv-button";

/** The Opponents row's team, and the matches a change is written on. */
export type EditableOpponentTeam = Pick<
  TeamOpponent,
  "program" | "school" | "unattached" | "matchIds" | "editableMatchIds"
>;

/**
 * "Edit team": where an opponent plays, in the roster dialogs' shell. The
 * upload wizard's own team field, or Unattached, which is an answer and not a
 * gap. The write is the matches against them (`applyOpponentTeam`), which is
 * where the Opponents row reads a team from; the line under the field says
 * how many it will change and what it replaces.
 *
 * Save is disabled until the choice differs from what is stored. A refusal, or
 * a write that reached only some of the matches, shows its one line and the
 * dialog stays open; a full save closes it and refreshes the page.
 */
export function EditOpponentTeamDialog({
  name,
  firstName,
  mode,
  programId,
  team,
  onClose,
}: {
  name: string;
  firstName: string;
  mode: TeamWriteMode;
  programId: string;
  team: EditableOpponentTeam;
  onClose: () => void;
}) {
  const router = useRouter();
  const [unattached, setUnattached] = useState(team.unattached);
  // Null until a school is chosen: the stored answer stands.
  const [picked, setPicked] = useState<OpponentTeamChange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const choice: TeamChoice | null = unattached ? UNATTACHED_CHOICE : picked;
  const shown = picked ?? { program: team.program, school: team.school };
  const dirty = unattached
    ? !team.unattached
    : picked !== null &&
      (team.unattached ||
        (picked.program?.id ?? null) !== (team.program?.id ?? null) ||
        (picked.school ?? null) !== (team.school ?? null));
  const current = team.program?.schoolName ?? team.school;

  function save() {
    if (!choice) return;
    setError(null);
    start(async () => {
      const result = await applyOpponentTeam({
        mode,
        programId,
        matchIds: team.matchIds,
        editableMatchIds: team.editableMatchIds,
        choice,
      });
      // Anything that saved made the page stale, even a partial write.
      if (result.saved > 0) router.refresh();
      if (result.error) {
        setError(result.error);
        return;
      }
      onClose();
    });
  }

  return (
    <RosterDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      width={440}
      title="Edit team"
      description={`Where ${name} plays.`}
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
            disabled={busy || !dirty}
            onClick={save}
          >
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            Save
          </button>
        </>
      }
    >
      <SettingsField label="Team" labelless>
        {unattached ? (
          <span className="text-[12px] text-[var(--ink-700)]">Unattached</span>
        ) : (
          <OpponentTeamField
            program={shown.program}
            school={shown.school}
            readOnly={busy}
            onChange={(next) => {
              setError(null);
              setPicked(next);
            }}
          />
        )}
      </SettingsField>
      <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--ink-700)]">
        <Checkbox
          checked={unattached}
          disabled={busy}
          onChange={(checked) => {
            setError(null);
            setUnattached(checked);
          }}
        />
        Unattached: not with a school or club
      </label>
      <p className="text-[11px] leading-[1.6] text-[var(--ink-500)]">
        {describeApplies(
          mode,
          team.editableMatchIds.length,
          team.matchIds.length,
          firstName,
          current,
        )}
      </p>
      <DialogProblem message={error} />
    </RosterDialog>
  );
}
