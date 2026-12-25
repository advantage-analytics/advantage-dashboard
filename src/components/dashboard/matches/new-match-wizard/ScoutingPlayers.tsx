"use client";

import { useEffect, useRef, useState } from "react";
import { Binoculars, Pencil } from "lucide-react";
import { OpponentTeamField } from "@/components/dashboard/matches/opponent-team-field";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import { MenuSelect } from "@/components/ui/menu-select";
import { Popover, PopoverAnchor } from "@/components/ui/popover";
import { StatePill } from "@/components/ui/state-pill";
import { normalizedPersonName } from "@/lib/data/person-name";
import { BACKHAND_OPTIONS, HAND_OPTIONS } from "@/lib/matches/hand-options";
import type { Backhand, Hand } from "@/lib/matches/patch-match";
import { advField } from "@/lib/ui/adv-field";
import { cn } from "@/lib/utils";
import type { OpponentPlayed } from "@/lib/wizard/actions";
import {
  scoutingCourtEnds,
  scoutingNamePlaceholders,
} from "./court-end-question";
import { FieldCaption, Required } from "./FieldCaption";
import {
  knownOpponentNamed,
  seatOnNaming,
  suggestOpponents,
  type KnownOpponents,
} from "./known-opponents";
import {
  NameMenu,
  PlayedMenuSection,
  ScoutedMenuSection,
  TEAM_PLAYED_LABEL,
} from "./OpponentMenu";
import type { OpponentStyle } from "./opponent-style";
import { floatMenuDividerCls, noteIconCls, noteStripCls } from "./styles";
import type {
  FormData,
  OpponentTeamProgram,
  OpponentTeamSource,
} from "./types";
import { SEAT_LABELS } from "./validation";

/**
 * The details step's Players section for a SCOUTING match (frames 1c / 1c′).
 *
 * A scouting match is film of two players who are both somebody else's, so
 * this section has none of the played match's vocabulary: no roster player
 * read back from step 1, no "You" pill, no "Save to your profile" (the hand
 * and backhand here are a scouted player's — they must never reach the
 * uploader's own row) and no teammates. A name is typed, or picked from the
 * players this team has already scouted or played, which fills their school,
 * hand and backhand with it. A pick is only those answers: no id travels, and
 * the save finds the person by school and name as it does for a typed one
 * (`resolveScoutingSeats`). Both rows are the same row:
 *
 *   [crest]  typed name ✎ (end)    Hand        Backhand
 *            school ✎ / Add their team
 *
 * The crest slot sits left of the name; the school is the line under it,
 * picked through the same directory search as "Add their team"
 * (`OpponentTeamField`, `layout="under-name"`). Seat one's school is the
 * form's `playerTeam*` trio, seat two's the existing `opponentTeam*` trio.
 *
 * Seat ORDER is load-bearing. Seat one is `player1_name`, the player the
 * court-end answer (`initialTopPlayerIsPlayer1`) is about — one of the three
 * inputs that attribute every statistic to the wrong player when wrong
 * (`docs/ui-revamp-guardrails.md` §4). That answer was given a step earlier,
 * usually before either name existed, so each empty name field says which
 * end of the first frame it is the name for (`scoutingNamePlaceholders`), and
 * a typed one keeps saying it in a grey pill (`scoutingCourtEnds`).
 *
 * The grey note under the rows says who can see the match and where it shows.
 *
 * Only this section is replaced: the score, context and video sections of
 * `DetailsStepContent` are the played match's own, unchanged.
 */

const SEAT = SEAT_LABELS.scouting;

type InputValue =
  string | number | boolean | OpponentTeamProgram | null | undefined;

export interface ScoutingPlayersProps {
  formData: FormData;
  onInputChange: (field: keyof FormData, value: InputValue) => void;
  /** The program recording the film — the note names its staff. */
  programName: string;
  /**
   * Whether this upload asks the court-end question. An import has no trim
   * step, so an answer left from another source says nothing about it.
   */
  asksCourtEnd: boolean;
  /** The missing-answer labels Continue was pressed without. */
  flagged: ReadonlySet<string>;
  /** Everyone this team has scouted or played, for the name fields. */
  known: KnownOpponents;
}

/** A required field's "still missing" line, under the field, in form red. */
function MissingNote({ children }: { children: string }) {
  return (
    <span className="text-[11px] leading-[1.4] text-[var(--error)]">
      {children}
    </span>
  );
}

/**
 * The 20px slot left of a name: the school's crest (initials when it has no
 * image), or a dashed empty square while the seat has no school — so the two
 * names line up whichever of them has one.
 */
function CrestSlot({
  program,
  school,
}: {
  program: OpponentTeamProgram | null | undefined;
  school: string | undefined;
}) {
  const name = program?.schoolName ?? school?.trim() ?? "";
  if (!name) {
    return (
      <span
        aria-hidden="true"
        data-crest-slot="empty"
        className="size-[20px] shrink-0 rounded-[var(--radius-cell)] border border-dashed border-[var(--ink-300)]"
      />
    );
  }
  return (
    <ProgramCrest
      name={name}
      crestUrl={program?.crestUrl ?? null}
      shortCode={program?.shortCode}
      size={20}
    />
  );
}

/** One typed seat: crest, name, school under the name, hand and backhand. */
function SeatRow({
  seat,
  name,
  placeholder,
  courtEnd,
  nameMissing,
  onName,
  program,
  school,
  source,
  onTeam,
  hand,
  backhand,
  handMissing,
  backhandMissing,
  onHand,
  onBackhand,
  styleSource,
  onStyle,
  known,
  otherName,
}: {
  seat: 1 | 2;
  name: string;
  placeholder: string;
  /** The end this seat was answered for, or null with no answer. */
  courtEnd: string | null;
  nameMissing: boolean;
  onName: (name: string) => void;
  program: OpponentTeamProgram | null | undefined;
  school: string | undefined;
  source: OpponentTeamSource | undefined;
  onTeam: (team: {
    program: OpponentTeamProgram | null;
    school: string | null;
    source: OpponentTeamSource | undefined;
  }) => void;
  hand: Hand | undefined;
  backhand: Backhand | undefined;
  handMissing: boolean;
  backhandMissing: boolean;
  onHand: (hand: Hand) => void;
  onBackhand: (backhand: Backhand) => void;
  /** "history" while the hand and backhand are ones we remembered. */
  styleSource: FormData["playerStyleSource"];
  onStyle: (style: OpponentStyle) => void;
  known: KnownOpponents;
  /** The other seat's name: nobody plays themselves. */
  otherName: string;
}) {
  const label = `Player ${seat}`;
  const typed = name.trim();
  // A seat with no name opens as its field; a named one reads back with a
  // pencil. Leaving the field with something typed settles it.
  const [naming, setNaming] = useState(!typed);
  // Focus follows the pencil, never the page load: the score is above this.
  const focusOnEdit = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!naming || !focusOnEdit.current) return;
    focusOnEdit.current = false;
    inputRef.current?.focus();
  }, [naming]);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Who the seat held when its field opened: every key press writes the name,
  // so the form no longer says.
  const [heldAs, setHeldAs] = useState(typed);
  // A school answered by hand; a remembered one was the last person's.
  const askedSchool =
    source === "history"
      ? null
      : { programId: program?.id, name: program?.schoolName ?? school };
  const offered = suggestOpponents(known, {
    // Reopening a named seat asks who else it could be, not for that name.
    term:
      normalizedPersonName(name) === normalizedPersonName(heldAs) ? "" : name,
    school: askedSchool,
    player: null,
    except: otherName,
  });
  const anyOffered = offered.team.length + offered.scouted.length > 0;

  /** Names the seat: a row picked from the menu, or what was typed. */
  function settle(picked?: OpponentPlayed) {
    const nextName = picked?.name ?? typed;
    if (!nextName) return;
    const next = seatOnNaming({
      heldName: heldAs,
      name: nextName,
      picked,
      // A school answered by hand says which person this is: a typed name
      // never brings another one over it.
      remembered:
        source === "history" || !(program || school?.trim())
          ? knownOpponentNamed(known, nextName)
          : undefined,
      team: {
        opponentTeamProgram: program ?? undefined,
        opponentTeamSchool: school,
        opponentTeamSource: source,
      },
      style: { hand, backhand },
      styleSource,
    });
    if (nextName !== name) onName(nextName);
    if (next.team)
      onTeam({
        program: next.team.opponentTeamProgram ?? null,
        school: next.team.opponentTeamSchool ?? null,
        source: next.team.opponentTeamSource,
      });
    if (next.style) onStyle(next.style);
    setHeldAs(nextName);
    setMenuOpen(false);
    setNaming(false);
  }

  return (
    <div
      data-scouting-seat={seat}
      className="flex flex-col gap-3 sm:col-span-3 sm:grid sm:grid-cols-subgrid sm:items-start"
    >
      <span className="flex min-w-0 items-start gap-2.5">
        {/* Level with the name's own line: the 34px field while it is being
            typed, the 13px read-back (set 6px down, like the played match's
            name) once it is. */}
        <span
          className={cn(
            "flex shrink-0 items-center",
            naming ? "h-[34px]" : "h-5 sm:mt-1.5",
          )}
        >
          <CrestSlot program={program} school={school} />
        </span>
        <span
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            naming ? "gap-1" : "gap-0.5 sm:pt-1.5",
          )}
        >
          {naming ? (
            <>
              <Popover open={menuOpen && anyOffered} onOpenChange={setMenuOpen}>
                <PopoverAnchor asChild>
                  <input
                    ref={inputRef}
                    value={name}
                    placeholder={placeholder}
                    aria-label={`${label} name`}
                    data-name-field=""
                    // The underline going 2px blue is the focus mark; a ring
                    // would be a second one. See `advField()` and `focus.css`.
                    data-focus-ring="none"
                    autoComplete="off"
                    onFocus={() => setMenuOpen(true)}
                    onChange={(e) => {
                      onName(e.target.value);
                      setMenuOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      e.currentTarget.blur();
                    }}
                    onBlur={(e) => {
                      if (
                        e.relatedTarget instanceof Node &&
                        menuRef.current?.contains(e.relatedTarget)
                      )
                        return;
                      setMenuOpen(false);
                      settle();
                    }}
                    aria-invalid={nameMissing || undefined}
                    className={cn(
                      advField("underline"),
                      "w-full outline-none",
                      nameMissing && "border-[var(--error)]",
                    )}
                  />
                </PopoverAnchor>
                <NameMenu menuRef={menuRef}>
                  <ScoutedMenuSection rows={offered.scouted} onPick={settle} />
                  {offered.scouted.length > 0 && offered.team.length > 0 && (
                    <span className={floatMenuDividerCls} />
                  )}
                  <PlayedMenuSection
                    label={TEAM_PLAYED_LABEL}
                    rows={offered.team}
                    onPick={settle}
                  />
                </NameMenu>
              </Popover>
              {nameMissing && (
                <MissingNote>Name this player to continue</MissingNote>
              )}
            </>
          ) : (
            <span className="flex h-5 min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  focusOnEdit.current = true;
                  setHeldAs(typed);
                  setNaming(true);
                }}
                aria-label={`Change ${label.toLowerCase()}, ${typed}`}
                className="group inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-[13px] text-[var(--ink-900)]"
              >
                <span className="truncate">{typed}</span>
                <Pencil
                  className="size-3 shrink-0 text-[var(--ink-400)] transition-colors duration-[var(--duration-hover)] group-hover:text-[var(--ink-700)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
              {courtEnd && (
                <StatePill className="shrink-0">
                  {courtEnd}
                  <span className="sr-only"> at the start</span>
                </StatePill>
              )}
            </span>
          )}
          <OpponentTeamField
            layout="under-name"
            forName={typed || label}
            program={program}
            school={school}
            source={source}
            onChange={onTeam}
          />
        </span>
      </span>
      <div className="flex flex-col gap-3 sm:contents">
        <div className="flex min-w-0 flex-col gap-2">
          <FieldCaption label="Hand" required className="sm:hidden" />
          <MenuSelect
            label={`${label} hand`}
            variant="underline"
            value={hand}
            placeholder="Hand"
            invalid={handMissing}
            options={HAND_OPTIONS}
            onChange={onHand}
          />
          {handMissing && <MissingNote>Pick a hand to continue</MissingNote>}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <FieldCaption label="Backhand" required className="sm:hidden" />
          <MenuSelect
            label={`${label} backhand`}
            variant="underline"
            value={backhand}
            placeholder="Backhand"
            invalid={backhandMissing}
            options={BACKHAND_OPTIONS}
            onChange={onBackhand}
          />
          {backhandMissing && (
            <MissingNote>Pick a backhand to continue</MissingNote>
          )}
        </div>
      </div>
    </div>
  );
}

export function ScoutingPlayers({
  formData,
  onInputChange,
  programName,
  asksCourtEnd,
  flagged,
  known,
}: ScoutingPlayersProps) {
  const courtEndAnswer = asksCourtEnd
    ? (formData.initialTopPlayerIsPlayer1 ?? undefined)
    : undefined;
  const [placeholderOne, placeholderTwo] =
    scoutingNamePlaceholders(courtEndAnswer);
  const ends = scoutingCourtEnds(courtEndAnswer);

  return (
    <div
      data-testid="scouting-players"
      className="flex flex-col gap-3.5 border-t border-[var(--border-hairline)] pt-6"
    >
      <div className="flex flex-col gap-[5px]">
        <span className="inline-flex items-center gap-1">
          <span className="eyebrow">Players</span>
          <Required />
        </span>
        <span className="text-micro">
          Two players who aren&rsquo;t on your roster — each named here with
          their school
        </span>
      </div>

      {/* The played match's own grid — name, hand, backhand — so the selects
          sit where they always do and the headings are printed once. */}
      <div className="flex flex-col gap-6 sm:grid sm:grid-cols-[260px_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-5 sm:gap-y-4">
        <div aria-hidden="true" className="hidden sm:contents">
          <span />
          <FieldCaption label="Hand" required />
          <FieldCaption label="Backhand" required />
        </div>

        <SeatRow
          seat={1}
          name={formData.playerName}
          placeholder={placeholderOne}
          courtEnd={ends?.[0] ?? null}
          nameMissing={flagged.has(SEAT.playerName)}
          onName={(name) => onInputChange("playerName", name)}
          program={formData.playerTeamProgram}
          school={formData.playerTeamSchool}
          source={formData.playerTeamSource}
          onTeam={(team) => {
            onInputChange("playerTeamProgram", team.program ?? undefined);
            onInputChange("playerTeamSchool", team.school ?? undefined);
            onInputChange("playerTeamSource", team.source);
          }}
          hand={formData.playerHand as Hand | undefined}
          backhand={formData.playerBackhand as Backhand | undefined}
          handMissing={flagged.has(SEAT.playerHand)}
          backhandMissing={flagged.has(SEAT.playerBackhand)}
          onHand={(hand) => {
            onInputChange("playerHand", hand);
            onInputChange("playerStyleSource", undefined);
          }}
          onBackhand={(backhand) => {
            onInputChange("playerBackhand", backhand);
            onInputChange("playerStyleSource", undefined);
          }}
          styleSource={formData.playerStyleSource}
          onStyle={(style) => {
            onInputChange("playerHand", style.hand);
            onInputChange("playerBackhand", style.backhand);
            onInputChange("playerStyleSource", style.source);
          }}
          known={known}
          otherName={formData.opponentName}
        />

        <SeatRow
          seat={2}
          name={formData.opponentName}
          placeholder={placeholderTwo}
          courtEnd={ends?.[1] ?? null}
          nameMissing={flagged.has(SEAT.opponentName)}
          onName={(name) => {
            onInputChange("opponentName", name);
            // A typed seat is nobody the opponent menu remembered: an id or a
            // "teammate" mark left from before Scouting was chosen must not
            // ride along under a new name.
            if (formData.opponentSource !== undefined)
              onInputChange("opponentSource", undefined);
            if (formData.opponentPlayerId)
              onInputChange("opponentPlayerId", undefined);
          }}
          program={formData.opponentTeamProgram}
          school={formData.opponentTeamSchool}
          source={formData.opponentTeamSource}
          onTeam={(team) => {
            onInputChange("opponentTeamProgram", team.program ?? undefined);
            onInputChange("opponentTeamSchool", team.school ?? undefined);
            onInputChange("opponentTeamSource", team.source);
          }}
          hand={formData.opponentHand as Hand | undefined}
          backhand={formData.opponentBackhand as Backhand | undefined}
          handMissing={flagged.has(SEAT.opponentHand)}
          backhandMissing={flagged.has(SEAT.opponentBackhand)}
          onHand={(hand) => {
            onInputChange("opponentHand", hand);
            onInputChange("opponentStyleSource", undefined);
          }}
          onBackhand={(backhand) => {
            onInputChange("opponentBackhand", backhand);
            onInputChange("opponentStyleSource", undefined);
          }}
          styleSource={formData.opponentStyleSource}
          onStyle={(style) => {
            onInputChange("opponentHand", style.hand);
            onInputChange("opponentBackhand", style.backhand);
            onInputChange("opponentStyleSource", style.source);
          }}
          known={known}
          otherName={formData.playerName}
        />
      </div>

      <div className={noteStripCls} data-testid="scouting-note">
        <Binoculars
          className={`${noteIconCls} text-[var(--ink-400)]`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span>
          <b className="font-medium">Scouting.</b> Only {programName}&rsquo;s
          staff can see this match. It shows on Opponents under both players and
          stays out of your roster, team statistics and records.
        </span>
      </div>
    </div>
  );
}
