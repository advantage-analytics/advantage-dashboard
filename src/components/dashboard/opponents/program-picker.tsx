"use client";

import { useState, type ComponentPropsWithRef } from "react";
import { ChevronDown } from "lucide-react";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  ChosenCheck,
  FloatMenu,
  FloatMenuDivider,
} from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";
import {
  NO_PROGRAM_KEY,
  UNATTACHED_KEY,
  type OpponentProgramChoice,
} from "./opponents-views";

const ALL_PROGRAMS = "All programs";

/** "No team" and "Unattached" are not places, so they carry no crest. */
const isPlace = (choice: OpponentProgramChoice) =>
  choice.value !== NO_PROGRAM_KEY && choice.value !== UNATTACHED_KEY;

/**
 * The program pill beside the view chips: `Chip`'s height, edge and ink, with
 * a crest once a program is picked and the chevron that says it opens a menu.
 * Drawn on its own, at rest, by the loading skeleton.
 */
export function ProgramPickerPill({
  chosen,
  engaged = false,
  className,
  ...props
}: Omit<ComponentPropsWithRef<"button">, "title"> & {
  chosen: OpponentProgramChoice | null;
  /** The menu is open. */
  engaged?: boolean;
}) {
  const lit = engaged || chosen !== null;
  const crest = chosen !== null && isPlace(chosen);
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-[26px] max-w-[240px] min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border pr-2 text-[12px]",
        crest ? "pl-[5px]" : "pl-[11px]",
        "transition-colors duration-[var(--duration-hover)] outline-none focus-visible:shadow-[var(--focus-ring)]",
        lit
          ? "border-[var(--border-medium)] bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
          : "border-[var(--border-hairline)] font-normal text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]",
        className,
      )}
    >
      {crest && (
        <ProgramCrest
          name={chosen.label}
          crestUrl={chosen.crestUrl}
          shortCode={chosen.shortCode}
          size={16}
        />
      )}
      <span className="truncate">{chosen?.label ?? ALL_PROGRAMS}</span>
      <ChevronDown
        className="size-3 shrink-0 text-[var(--ink-400)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * Which program's opponents the team page lists: one at a time, or all.
 *
 * The one filter that sits outside the Filters panel, at the user's request
 * (2026-12-24). A coach scouting a dual asks "who do they have", so it is a
 * press beside the views instead of a checklist two levels down. The count on
 * a row is what picking it would leave under the chip and filter that are on;
 * a program with nobody left is quiet but still there to pick.
 *
 * Names never wrap. One the row has to cut says itself in full on hover.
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
    <PickerRow
      key={choice.value}
      label={choice.label}
      crest={isPlace(choice) ? choice : undefined}
      count={counts.get(choice.value) ?? 0}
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
        <PickerRow
          label={ALL_PROGRAMS}
          count={total}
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

/** `FloatMenuItem`'s geometry with a 20px crest where that has a 12px glyph. */
function PickerRow({
  label,
  crest,
  count,
  chosen,
  onSelect,
}: {
  label: string;
  crest?: OpponentProgramChoice;
  count: number;
  chosen: boolean;
  onSelect: () => void;
}) {
  // Measured as the pointer or focus arrives, so a name that fits stays quiet.
  const [cut, setCut] = useState(false);
  const measure = (event: React.SyntheticEvent<HTMLButtonElement>) => {
    const name = event.currentTarget.querySelector("[data-program-name]");
    setCut(name !== null && name.scrollWidth > name.clientWidth);
  };
  return (
    <ChromeTooltip label={label} side="right" wrap hidden={!cut}>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={chosen}
        aria-label={`${label}, ${count} ${count === 1 ? "opponent" : "opponents"}`}
        onPointerEnter={measure}
        onFocus={measure}
        onClick={onSelect}
        className={cn(
          "flex min-h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 py-1.5 text-left transition-colors duration-100",
          "focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none",
          !chosen && "hover:bg-[var(--surface-subtle)]",
        )}
      >
        {crest && (
          <ProgramCrest
            name={crest.label}
            crestUrl={crest.crestUrl}
            shortCode={crest.shortCode}
            size={20}
          />
        )}
        <span
          data-program-name=""
          className={cn(
            "min-w-0 flex-1 truncate text-[12px]",
            count === 0 ? "text-[var(--ink-600)]" : "text-[var(--ink-900)]",
          )}
        >
          {label}
        </span>
        <span className="tabular shrink-0 text-[11px] text-[var(--ink-600)]">
          {count}
        </span>
        <ChosenCheck chosen={chosen} />
      </button>
    </ChromeTooltip>
  );
}
