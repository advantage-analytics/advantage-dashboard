"use client";

import { useState, type ComponentPropsWithRef } from "react";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import {
  CutPickerPill,
  CutPickerRow,
} from "@/components/dashboard/shared/cut-picker";
import { FloatMenu, FloatMenuDivider } from "@/components/ui/float-menu";
import {
  NO_PROGRAM_KEY,
  UNATTACHED_KEY,
  type OpponentProgramChoice,
} from "./opponents-views";

const ALL_PROGRAMS = "All programs";
const NOUN = ["opponent", "opponents"] as const;

/** "No team" and "Unattached" are not places, so they carry no crest. */
const isPlace = (choice: OpponentProgramChoice) =>
  choice.value !== NO_PROGRAM_KEY && choice.value !== UNATTACHED_KEY;

function Crest({
  choice,
  size,
}: {
  choice: OpponentProgramChoice;
  size: 16 | 20;
}) {
  return (
    <ProgramCrest
      name={choice.label}
      crestUrl={choice.crestUrl}
      shortCode={choice.shortCode}
      size={size}
    />
  );
}

/** The program pill. Drawn on its own, at rest, by the loading skeleton. */
export function ProgramPickerPill({
  chosen,
  ...props
}: Omit<ComponentPropsWithRef<typeof CutPickerPill>, "label" | "picked"> & {
  chosen: OpponentProgramChoice | null;
}) {
  return (
    <CutPickerPill
      {...props}
      label={chosen?.label ?? ALL_PROGRAMS}
      picked={chosen !== null}
      mark={
        chosen !== null && isPlace(chosen) ? (
          <Crest choice={chosen} size={16} />
        ) : undefined
      }
    />
  );
}

/**
 * Which program's opponents the team page lists: one at a time, or all.
 *
 * The one filter that sits outside the Filters panel, at the user's request
 * (2026-12-24). A coach scouting a dual asks "who do they have", so it is a
 * press beside the views instead of a checklist two levels down. The count on
 * a row is what picking it would leave under the chip and filter that are on.
 */
export function ProgramPicker({
  choices,
  value,
  onChange,
  counts,
  total,
}: {
  choices: readonly OpponentProgramChoice[];
  /** `opponentProgramKey`, or `null` for All programs. */
  value: string | null;
  onChange: (next: string | null) => void;
  counts: ReadonlyMap<string, number>;
  /** What All programs would leave. */
  total: number;
}) {
  const [open, setOpen] = useState(false);
  const chosen = choices.find((choice) => choice.value === value) ?? null;
  const places = choices.filter(isPlace);
  const rest = choices.filter((choice) => !isPlace(choice));
  const pick = (next: string | null) => {
    if (next !== value) onChange(next);
    setOpen(false);
  };
  const row = (choice: OpponentProgramChoice) => (
    <CutPickerRow
      key={choice.value}
      label={choice.label}
      mark={isPlace(choice) ? <Crest choice={choice} size={20} /> : undefined}
      count={counts.get(choice.value) ?? 0}
      noun={NOUN}
      chosen={choice.value === value}
      onSelect={() => pick(choice.value)}
    />
  );

  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      align="start"
      width={304}
      sideOffset={6}
      label="Program"
      className="max-w-[calc(100vw-32px)]"
      trigger={
        <ProgramPickerPill
          chosen={chosen}
          engaged={open}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={`Program: ${chosen?.label ?? ALL_PROGRAMS}`}
        />
      }
    >
      <div className="flex max-h-[min(320px,60vh)] flex-col overflow-y-auto">
        <CutPickerRow
          label={ALL_PROGRAMS}
          count={total}
          noun={NOUN}
          chosen={value === null}
          onSelect={() => pick(null)}
        />
        {places.length > 0 && <FloatMenuDivider className="shrink-0" />}
        {places.map(row)}
        {rest.length > 0 && <FloatMenuDivider className="shrink-0" />}
        {rest.map(row)}
      </div>
    </FloatMenu>
  );
}
