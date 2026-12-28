"use client";

/**
 * The Details step's opponent menu body and the read-back that replaces the
 * input once someone is named (`/dashboard/matches/new`, step 4,
 * `DetailsStepContent.tsx`). Split out so the section order and the teammate
 * state can be rendered offline; the popover, the input and every pick
 * handler stay in `DetailsStepContent`.
 *
 * Sections, in order:
 *   - a dual: the opponent school's roster (this line's holders, then the
 *     rest), then Teammates;
 *   - otherwise: who this player has played, then Teammates — or Teammates first
 *     when Match type is Practice (`teammatesFirst()` in `teammates.ts`) —
 *     then, once something is typed or a school is set, who else the team
 *     has played and scouted (`suggestOpponents`);
 *   - the New opponent row, while the typed term names nobody listed.
 */

import type * as React from "react";
import { Pencil } from "lucide-react";

import { PopoverContent } from "@/components/ui/popover";
import { StatePill } from "@/components/ui/state-pill";
import { cn } from "@/lib/utils";
import type { OpponentPlayed, OpponentRosterRow } from "@/lib/wizard/actions";

import type { OpponentSuggestions } from "./known-opponents";
import {
  OPPONENT_MENU_WIDTH_CLS,
  OpponentMenuRow,
  OpponentNewRow,
} from "./OpponentMenuRow";
import { TeammatesMenuSection, type RosterMenuPlayer } from "./RosterMenu";
import { floatMenuCls, floatMenuDividerCls, floatMenuLabelCls } from "./styles";

/** "Aug 22" for a history row. */
export function formatMonthDay(date: string): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function rosterMetaVsUs(p: OpponentRosterRow) {
  return (
    <>
      {p.classYear ? `${p.classYear} · ` : ""}
      {p.meetings === 0
        ? "no matches vs us"
        : `${p.meetings} ${p.meetings === 1 ? "match" : "matches"} vs us`}
    </>
  );
}

/** Over opponents only somebody else on the team has played. */
export const TEAM_PLAYED_LABEL = "People your team has played";

/**
 * The menu under a name field, for both kinds of match. The field stays in
 * charge of the keyboard: opening never takes its focus, a press on a row
 * never blurs it (that would settle the half-typed name first), and focus
 * arriving in the field is not a click away from the menu.
 */
export function NameMenu({
  menuRef,
  children,
}: {
  menuRef: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <PopoverContent
      ref={menuRef}
      align="start"
      sideOffset={6}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onInteractOutside={(e) => {
        const target = e.detail.originalEvent.target;
        if (target instanceof Element && target.matches("[data-name-field]"))
          e.preventDefault();
      }}
      className={cn(
        floatMenuCls,
        OPPONENT_MENU_WIDTH_CLS,
        "max-h-[min(420px,var(--radix-popover-content-available-height))] overflow-y-auto *:shrink-0",
      )}
    >
      {children}
    </PopoverContent>
  );
}

/** People played before, newest first; nothing when empty. */
export function PlayedMenuSection({
  label,
  rows,
  onPick,
}: {
  /** "People Spencer has played" — whose matches these are. */
  label: string;
  rows: readonly OpponentPlayed[];
  onPick: (row: OpponentPlayed) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <>
      <span className={floatMenuLabelCls} data-menu-section="played">
        {label}
      </span>
      {rows.map((p) => (
        <OpponentMenuRow
          key={p.name}
          name={p.name}
          onPick={() => onPick(p)}
          meta={
            <>
              {p.matches} {p.matches === 1 ? "match" : "matches"} · Last{" "}
              {formatMonthDay(p.lastDate)}
            </>
          }
        />
      ))}
    </>
  );
}

/** The players a team has only film of, each with their school. */
export function ScoutedMenuSection({
  rows,
  onPick,
}: {
  rows: readonly OpponentPlayed[];
  onPick: (row: OpponentPlayed) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <>
      <span className={floatMenuLabelCls} data-menu-section="scouted">
        Players you&apos;ve scouted
      </span>
      {rows.map((p) => (
        <OpponentMenuRow
          // One name at two schools is two people.
          key={`${p.name}:${p.opponentProgram?.id ?? p.opponentSchool}`}
          name={p.name}
          onPick={() => onPick(p)}
          meta={
            p.opponentProgram?.shortCode ??
            p.opponentProgram?.schoolName ??
            p.opponentSchool
          }
        />
      ))}
    </>
  );
}

export function OpponentMenuBody({
  inDual,
  lineSchool,
  lineSlot,
  rosterShown,
  playedLabel,
  shown,
  teammates,
  teammatesFirst,
  chosenTeammateId,
  nameTerm,
  exactKnown,
  onPickRoster,
  onPickPlayed,
  onPickTeammate,
  onCreate,
}: {
  inDual: boolean;
  lineSchool: string | null;
  lineSlot: string | null;
  /** The dual opponent school's roster, already filtered by the term. */
  rosterShown: readonly OpponentRosterRow[];
  /** "People you've played", or whose matches they are. */
  playedLabel: string;
  /** Who else to offer (`suggestOpponents`); unused in a dual. */
  shown: OpponentSuggestions;
  /** The Teammates section, filtered by the term; null where it never shows. */
  teammates: { label: string; players: readonly RosterMenuPlayer[] } | null;
  teammatesFirst: boolean;
  /** The teammate currently named as the opponent, for the check. */
  chosenTeammateId: string | null;
  /** The typed term, trimmed. */
  nameTerm: string;
  /** Whether the term is exactly someone listed — no New row then. */
  exactKnown: boolean;
  onPickRoster: (row: OpponentRosterRow) => void;
  onPickPlayed: (row: OpponentPlayed) => void;
  onPickTeammate: (row: RosterMenuPlayer) => void;
  onCreate: (name: string) => void;
}) {
  const held = rosterShown.filter((p) => p.heldThisLine);
  const rest = rosterShown.filter((p) => !p.heldThisLine);

  const others = inDual ? (
    <>
      {held.length > 0 && (
        <span className={floatMenuLabelCls} data-menu-section="line-roster">
          {lineSchool}
          {lineSlot ? ` · ${lineSlot} last season` : ""}
        </span>
      )}
      {held.map((p) => (
        <OpponentMenuRow
          key={p.playerId}
          name={p.name}
          onPick={() => onPickRoster(p)}
          meta={rosterMetaVsUs(p)}
        />
      ))}
      {rest.length > 0 && (
        <span className={floatMenuLabelCls} data-menu-section="line-roster">
          {held.length > 0 ? "Rest of their roster" : `${lineSchool}'s roster`}
        </span>
      )}
      {rest.slice(0, 8).map((p) => (
        <OpponentMenuRow
          key={p.playerId}
          name={p.name}
          onPick={() => onPickRoster(p)}
          meta={rosterMetaVsUs(p)}
        />
      ))}
    </>
  ) : (
    <PlayedMenuSection
      label={playedLabel}
      rows={shown.own}
      onPick={onPickPlayed}
    />
  );
  const othersShown = inDual ? rosterShown.length > 0 : shown.own.length > 0;

  const matesShown = (teammates?.players.length ?? 0) > 0;
  const mates =
    teammates && matesShown ? (
      <TeammatesMenuSection
        label={teammates.label}
        players={teammates.players}
        chosenPlayerId={chosenTeammateId}
        onChoose={onPickTeammate}
      />
    ) : null;
  const between =
    matesShown && othersShown ? <span className={floatMenuDividerCls} /> : null;
  // A dual names the other school's players, so its roster is the list there.
  const teamShown = !inDual && shown.team.length > 0;
  const filmShown = !inDual && shown.scouted.length > 0;
  const anyShown = othersShown || matesShown || teamShown || filmShown;

  return (
    <>
      {teammatesFirst ? (
        <>
          {mates}
          {between}
          {others}
        </>
      ) : (
        <>
          {others}
          {between}
          {mates}
        </>
      )}
      {teamShown && (
        <>
          {(othersShown || matesShown) && (
            <span className={floatMenuDividerCls} />
          )}
          <PlayedMenuSection
            label={TEAM_PLAYED_LABEL}
            rows={shown.team}
            onPick={onPickPlayed}
          />
        </>
      )}
      {filmShown && (
        <>
          {(othersShown || matesShown || teamShown) && (
            <span className={floatMenuDividerCls} />
          )}
          <ScoutedMenuSection rows={shown.scouted} onPick={onPickPlayed} />
        </>
      )}
      {nameTerm && !exactKnown && (
        <>
          {anyShown && <span className={floatMenuDividerCls} />}
          <OpponentNewRow
            onPick={() => onCreate(nameTerm)}
            label={
              // One keyed element per branch, never a fragment: the two hold
              // different numbers of text nodes, and React removing a text
              // node a page translator has moved throws NotFoundError.
              inDual ? (
                <span key="dual">
                  New player for{" "}
                  <span className="font-medium text-[var(--ink-900)]">
                    {lineSchool}
                  </span>
                </span>
              ) : (
                <span key="solo">
                  New opponent{" "}
                  <span className="font-medium text-[var(--ink-900)]">
                    &ldquo;{nameTerm}&rdquo;
                  </span>
                </span>
              )
            }
            hint={inDual ? "name only" : "only you see this name"}
          />
        </>
      )}
      {!nameTerm && !anyShown && (
        <span className={cn(floatMenuLabelCls, "pb-2")}>Type their name.</span>
      )}
    </>
  );
}

/**
 * The opponent, named: the name (click to change it), the provenance micro
 * line, then their team. A teammate's team is this program, so the grey
 * "Teammate" pill stands in the name row instead and no "Add their team" is
 * offered; any other opponent gets `teamField` back.
 */
export function OpponentReadBack({
  name,
  provenance,
  isTeammate,
  teamField,
  onChange,
}: {
  name: string;
  provenance: string | null;
  isTeammate: boolean;
  /** The "their team" field, or null where the workspace never asks it. */
  teamField: React.ReactNode;
  onChange: () => void;
}) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 sm:pt-1.5">
      <span className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onChange}
          aria-label={`Change the opponent, ${name}`}
          className="group inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-[13px] text-[var(--ink-900)]"
        >
          <span className="truncate">{name}</span>
          <Pencil
            className="size-3 shrink-0 text-[var(--ink-400)] transition-colors duration-[var(--duration-hover)] group-hover:text-[var(--ink-700)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </button>
        {isTeammate && <StatePill className="shrink-0">Teammate</StatePill>}
      </span>
      {provenance && (
        <span className="text-micro whitespace-nowrap">{provenance}</span>
      )}
      {!isTeammate && teamField}
    </span>
  );
}
