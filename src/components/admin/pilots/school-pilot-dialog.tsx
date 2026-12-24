"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { PilotDialog } from "@/components/admin/pilots/pilot-dialog";
import { DateField } from "@/components/ui/date-field";
import { shortDay } from "@/lib/billing/plan-copy";
import { PILOT_LATEST_END } from "@/lib/billing/plans";
import {
  SCHOOL_PILOT_HOURS_FROM,
  SCHOOL_PILOT_MAX_HOURS,
  parsePilotHours,
  pilotTeamName,
  pastFreeWarning,
  pilotEndPresets,
  type SchoolPilotRow,
} from "@/lib/data/school-pilots-view";
import { advField } from "@/lib/ui/adv-field";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";

/** A team that can be put on a pilot. */
export interface PilotSchoolOption {
  programId: string;
  schoolName: string;
  squad: string;
  onPilot: boolean;
}

/** What Edit pilot needs of a pilot: the Schools row, or the team page's. */
export type EditablePilot = Pick<
  SchoolPilotRow,
  | "programId"
  | "schoolName"
  | "squad"
  | "usedSeconds"
  | "pilotHours"
  | "endsOn"
  | "freeUntil"
  | "note"
>;

export interface SchoolPilotValues {
  programId: string;
  /** Null means 75. */
  pilotHours: number | null;
  endsOn: string;
  freeUntil: string | null;
  note: string;
}

const CAPTION = "text-[11px] text-[var(--ink-600)]";
const HINT = "text-[11px] leading-[1.5] text-[var(--ink-500)]";

/**
 * Edit pilot and Start a pilot, one form. Editing prints each
 * field's saved value beside it once it differs, so what would change is read
 * where it changes; starting asks for the school, the hours and the last
 * day, and fills none of them in.
 *
 * Mounted only while open, so each open starts clean.
 */
export function SchoolPilotDialog({
  row,
  fixedSchool,
  schools = [],
  onSearch,
  today,
  pending = false,
  problem = null,
  onSave,
  onClose,
}: {
  /** The pilot being edited; absent starts a new one. */
  row?: EditablePilot;
  /** Starting from a team's own page: the team, already chosen. */
  fixedSchool?: PilotSchoolOption;
  schools?: readonly PilotSchoolOption[];
  /**
   * Told what is typed, when `schools` is a search's answer to it. Without it
   * the dialog narrows `schools` by name itself.
   */
  onSearch?: (query: string) => void;
  /** `YYYY-MM-DD`, UTC. */
  today: string;
  pending?: boolean;
  /** Why the last save failed. */
  problem?: string | null;
  onSave: (values: SchoolPilotValues) => void;
  onClose: () => void;
}) {
  const presets = pilotEndPresets(today);
  const [school, setSchool] = useState<PilotSchoolOption | null>(
    fixedSchool ?? null,
  );
  const [hoursText, setHoursText] = useState(
    row?.pilotHours != null ? String(row.pilotHours) : "",
  );
  const [endsOn, setEndsOn] = useState(row?.endsOn ?? "");
  const [custom, setCustom] = useState(
    row !== undefined && !presets.includes(row.endsOn),
  );
  const [freeUntil, setFreeUntil] = useState(row?.freeUntil ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [noteOpen, setNoteOpen] = useState(Boolean(row?.note));
  const [endBlank, setEndBlank] = useState(false);
  const [freeBlank, setFreeBlank] = useState(false);

  const parsed = parsePilotHours(hoursText);
  // A pilot that is over keeps its last day while something else is edited.
  const endError =
    endsOn !== "" &&
    endsOn !== row?.endsOn &&
    (endsOn < today || endsOn > PILOT_LATEST_END)
      ? `Pick a last day from today to ${shortDay(PILOT_LATEST_END)}.`
      : null;
  const warning = endsOn ? pastFreeWarning(endsOn, freeUntil || null) : null;
  const after = parsed.ok ? (parsed.hours ?? SCHOOL_PILOT_MAX_HOURS) : null;
  const before = row ? (row.pilotHours ?? SCHOOL_PILOT_MAX_HOURS) : null;
  const was = {
    hours: row && after !== null && after !== before ? `${before} h` : null,
    ends: row && endsOn !== row.endsOn ? shortDay(row.endsOn) : null,
    free:
      row && freeUntil !== (row.freeUntil ?? "")
        ? row.freeUntil
          ? shortDay(row.freeUntil)
          : "not set"
        : null,
  };
  const changed =
    was.hours !== null ||
    was.ends !== null ||
    was.free !== null ||
    note.trim() !== (row?.note ?? "");
  const programId = row?.programId ?? school?.programId ?? null;
  const ready =
    programId !== null &&
    parsed.ok &&
    endsOn !== "" &&
    endError === null &&
    !(custom && endBlank) &&
    // An empty field also reports blank segments; only a half-cleared date holds
    // the save.
    !(freeUntil !== "" && freeBlank);
  const canSubmit = ready && (row ? changed : hoursText.trim() !== "");

  const overUsed =
    row !== undefined &&
    today >= SCHOOL_PILOT_HOURS_FROM &&
    parsed.ok &&
    (parsed.hours ?? SCHOOL_PILOT_MAX_HOURS) * 3600 < row.usedSeconds;
  const hoursHint = overUsed
    ? "They have used more than this. New uploads stop until the 1st."
    : today < SCHOOL_PILOT_HOURS_FROM
      ? `1 to ${SCHOOL_PILOT_MAX_HOURS}, from January 1.`
      : `1 to ${SCHOOL_PILOT_MAX_HOURS}.`;

  return (
    <PilotDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      pending={pending}
      title={row ? "Edit pilot" : "Start a pilot"}
      description={
        row
          ? pilotTeamName(row)
          : fixedSchool
            ? `${pilotTeamName(fixedSchool)} can upload as soon as you save.`
            : "The team can upload as soon as you save."
      }
      problem={problem ?? (parsed.ok ? endError : parsed.error)}
      submitLabel={row ? "Save changes" : "Start pilot"}
      pendingLabel={row ? "Saving…" : "Starting…"}
      canSubmit={canSubmit}
      onSubmit={() => {
        if (!canSubmit || !parsed.ok || programId === null) return;
        onSave({
          programId,
          pilotHours: parsed.hours,
          endsOn,
          freeUntil: freeUntil || null,
          note: note.trim(),
        });
      }}
    >
      {row || fixedSchool ? null : (
        <SchoolField
          schools={schools}
          onSearch={onSearch}
          value={school}
          onChange={setSchool}
        />
      )}

      <Block label="Hours a month" was={was.hours} hint={hoursHint}>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Hours a month"
          value={hoursText}
          placeholder={row ? String(SCHOOL_PILOT_MAX_HOURS) : undefined}
          autoComplete="off"
          data-focus-ring="none"
          onChange={(event) => setHoursText(event.target.value)}
          className={cn(
            advField("underline"),
            "w-full tabular-nums outline-none",
          )}
        />
      </Block>

      <Block label="Last day" was={was.ends}>
        <div
          role="radiogroup"
          aria-label="Last day"
          className="flex flex-wrap gap-1.5"
        >
          {presets.map((day) => (
            <Choice
              key={day}
              label={shortDay(day)}
              on={!custom && endsOn === day}
              onSelect={() => {
                setCustom(false);
                setEndsOn(day);
              }}
            />
          ))}
          <Choice label="Custom" on={custom} onSelect={() => setCustom(true)} />
        </div>
        {custom ? (
          <DateField
            label="Last day"
            value={endsOn}
            onChange={setEndsOn}
            onIncompleteChange={setEndBlank}
            min={today}
            max={PILOT_LATEST_END}
          />
        ) : null}
      </Block>

      <Block
        label="Free until"
        was={was.free}
        hint={
          warning
            ? undefined
            : "The last day SplitStep covers them. Only admins see it."
        }
      >
        <DateField
          label="Free until"
          value={freeUntil}
          onChange={setFreeUntil}
          onIncompleteChange={setFreeBlank}
        />
        {warning ? (
          <span
            role="status"
            className="flex items-center gap-1.5 text-[11px] leading-[1.5] text-[var(--warning-text)]"
          >
            <TriangleAlert
              className="size-3 shrink-0"
              strokeWidth={1.5}
              aria-hidden
            />
            {warning}
          </span>
        ) : null}
      </Block>

      {noteOpen ? (
        <Block label="Private note">
          <input
            type="text"
            aria-label="Private note"
            value={note}
            maxLength={280}
            placeholder="Only admins see this"
            autoComplete="off"
            autoFocus={!row?.note}
            data-focus-ring="none"
            onChange={(event) => setNote(event.target.value)}
            className={cn(advField("underline"), "w-full outline-none")}
          />
        </Block>
      ) : (
        <button
          type="button"
          className={cn(TEXT_ACTION_CLASS, "self-start")}
          onClick={() => setNoteOpen(true)}
        >
          Add a private note
        </button>
      )}
    </PilotDialog>
  );
}

/** A caption over its control, with the saved value beside it once it differs. */
function Block({
  label,
  was = null,
  hint,
  children,
}: {
  label: string;
  was?: string | null;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className={cn(CAPTION, "flex justify-between gap-3 tabular-nums")}>
        <span>{label}</span>
        {was ? <span>Was {was}</span> : null}
      </span>
      {children}
      {hint ? <span className={HINT}>{hint}</span> : null}
    </div>
  );
}

function Choice({
  label,
  on,
  onSelect,
}: {
  label: string;
  on: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onSelect}
      className={cn(
        "h-8 cursor-pointer rounded-[var(--radius-button)] border px-3 text-[12px] whitespace-nowrap tabular-nums transition-colors duration-200 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        on
          ? "border-[var(--blue)] bg-[var(--blue-soft)] font-medium text-[var(--ink-900)]"
          : "border-[var(--border-field)] bg-[var(--surface-card)] text-[var(--ink-700)] hover:bg-[var(--surface-subtle)]",
      )}
    >
      {label}
    </button>
  );
}

/** Type a school, pick its team. Teams already on a pilot say so. */
function SchoolField({
  schools,
  onSearch,
  value,
  onChange,
}: {
  schools: readonly PilotSchoolOption[];
  onSearch?: (query: string) => void;
  value: PilotSchoolOption | null;
  onChange: (next: PilotSchoolOption | null) => void;
}) {
  const [query, setQuery] = useState("");
  const text = query.trim().toLowerCase();
  const matches =
    value !== null || text === ""
      ? []
      : (onSearch
          ? schools
          : schools.filter((s) =>
              `${s.schoolName} ${s.squad}`.toLowerCase().includes(text),
            )
        ).slice(0, 6);
  return (
    <div className="flex flex-col">
      <Block label="School">
        <input
          type="text"
          value={value ? pilotTeamName(value) : query}
          aria-label="School"
          placeholder="Search schools"
          autoComplete="off"
          autoFocus
          data-focus-ring="none"
          onChange={(event) => {
            onChange(null);
            setQuery(event.target.value);
            onSearch?.(event.target.value);
          }}
          className={cn(advField("underline"), "w-full outline-none")}
        />
      </Block>
      {/* A search answers from two letters on. */}
      {value === null && text.length > (onSearch ? 1 : 0) ? (
        <div className="mt-1.5 flex flex-col rounded-[var(--radius-dropdown)] border border-[var(--border-hairline)] p-1">
          {matches.length === 0 ? (
            <span className="px-2.5 py-2 text-[12px] text-[var(--ink-600)]">
              {onSearch
                ? `No college matches “${query.trim()}”. Start any other team from its own page.`
                : `No school matches “${query.trim()}”`}
            </span>
          ) : (
            matches.map((option) => (
              <button
                key={option.programId}
                type="button"
                disabled={option.onPilot}
                onClick={() => {
                  onChange(option);
                  setQuery("");
                }}
                className="flex items-baseline justify-between gap-3 rounded-[var(--radius-element)] px-2.5 py-2 text-left text-[12px] text-[var(--ink-900)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none enabled:cursor-pointer enabled:hover:bg-[var(--surface-subtle)] disabled:text-[var(--ink-500)]"
              >
                <span className="truncate">{pilotTeamName(option)}</span>
                {option.onPilot ? (
                  <span className="shrink-0 text-[11px]">On a pilot</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
