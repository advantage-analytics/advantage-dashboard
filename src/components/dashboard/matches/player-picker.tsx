"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import {
  CutPickerPill,
  CutPickerRow,
} from "@/components/dashboard/shared/cut-picker";
import { FloatMenu, FloatMenuDivider } from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { getInitials } from "@/lib/data/match-utils";
import type { RosterPlayerChoice } from "@/lib/data/roster-player-cut";

export const ALL_PLAYERS = "All players";
const NOUN = ["match", "matches"] as const;

/**
 * Whose matches the team list shows: one of the program's own players, or
 * everyone. The matches twin of the Opponents page's program pill: a press
 * beside the views, not a checklist inside Filters. A match between two
 * teammates counts for both.
 */
export function PlayerPicker({
  choices,
  value,
  onChange,
  counts,
  total,
}: {
  choices: readonly RosterPlayerChoice[];
  /** A roster profile id, or `null` for everyone. */
  value: string | null;
  onChange: (next: string | null) => void;
  /** Matches picking each player would leave, under the cut that is on. */
  counts: ReadonlyMap<string, number>;
  /** What All players would leave. */
  total: number;
}) {
  const [open, setOpen] = useState(false);
  const chosen = choices.find((choice) => choice.id === value) ?? null;
  // A link can name a player none of these matches seats: the list is empty
  // then, so the pill must not read "All players".
  const label = chosen?.name ?? (value === null ? ALL_PLAYERS : "This player");
  const pick = (next: string | null) => {
    if (next !== value) onChange(next);
    setOpen(false);
  };

  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      align="start"
      width={264}
      sideOffset={6}
      label="Player"
      className="max-w-[calc(100vw-32px)]"
      trigger={
        <CutPickerPill
          label={label}
          mark={
            chosen && (
              <PersonAvatar
                initials={getInitials(chosen.name)}
                photoUrl={chosen.photoUrl}
                className="size-4 text-[8px]"
              />
            )
          }
          picked={value !== null}
          engaged={open}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={`Player: ${label}`}
        />
      }
    >
      <div className="flex max-h-[min(320px,60vh)] flex-col overflow-y-auto">
        <CutPickerRow
          label={ALL_PLAYERS}
          mark={
            <span
              aria-hidden="true"
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-subtle)]"
            >
              <Users
                className="size-3 text-[var(--ink-700)]"
                strokeWidth={1.5}
              />
            </span>
          }
          count={total}
          noun={NOUN}
          chosen={value === null}
          onSelect={() => pick(null)}
        />
        <FloatMenuDivider className="shrink-0" />
        {choices.map((choice) => (
          <CutPickerRow
            key={choice.id}
            label={choice.name}
            mark={
              <PersonAvatar
                initials={getInitials(choice.name)}
                photoUrl={choice.photoUrl}
                className="size-6 text-[9px]"
              />
            }
            count={counts.get(choice.id) ?? 0}
            noun={NOUN}
            chosen={choice.id === value}
            onSelect={() => pick(choice.id)}
          />
        ))}
      </div>
    </FloatMenu>
  );
}
