"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Minus, Play, Plus, Scale } from "lucide-react";
import { TIEBREAK_TARGET } from "@/lib/services/labels/score";
import {
  opponent,
  type LabelGameType,
  type LabelSide,
  type LabelStartScore,
} from "@/lib/services/labels/session";
import { parseLabelStartScore } from "@/lib/services/labels/session-fields";
import type { LabelScoreMismatch } from "@/lib/services/labels/set-scores";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { BlackTextAction, RAIL_PRESS, gameSlot } from "./label-black-parts";
import type { SideNames } from "./label-format";

/**
 * Where the video starts in the match (`label_sessions.start_score`), on the
 * points rail — Design A (2026-10-24):
 *
 * - The prompt: the yellow row above point 1, asked when set 1's
 *   labelled games do not make the score and no start is saved. A second
 *   answer to the same mismatch the "Score doesn't add up" chip names (the
 *   other is "Video ends early"). "Set the starting score" opens the editor;
 *   "It starts at 0–0" saves a 0–0 start — the session's own answer, so the
 *   prompt does not come back, and it counts exactly as no start does.
 * - The saved line: a 30px line under the rail header, "Video starts at
 *   2–0 · 15–0", with Edit. The label rail leaves it out for a 0–0 start,
 *   which says nothing.
 * - The editor: that line, opened in place. A row per player as a scoreboard
 *   has them: sets and games as −/+ steppers, the first game's points as
 *   0 / 15 / 30 / 40 (a count when that game is a tiebreak). It refuses a
 *   start whose points already settle the first game.
 *
 * Nobody picks a server here: it is the first game's, set on its boundary and
 * handed in, so the call follows a change made there. Every pair is p1 first,
 * as `LabelStartScore` stores it; the points read as the rail's scores do —
 * the server's first in an ordinary game, player 1's in a tiebreak.
 */

const CALLS = ["0", "15", "30", "40"] as const;

const PAIR = (pair: readonly [number, number]) => `${pair[0]}–${pair[1]}`;

/** The first game's points as the rail calls them: "15–0", or "3–2" in a tiebreak. */
function pointsCall(start: LabelStartScore, gameType: LabelGameType): string {
  const [p1, p2] = start.points;
  if (gameType !== "game") return `${p1}–${p2}`;
  const count = { p1, p2 };
  const server = start.server;
  const receiver = opponent(server);
  return `${CALLS[Math.min(count[server], 3)]}–${CALLS[Math.min(count[receiver], 3)]}`;
}

/**
 * "2–0 · 15–0": the games, then the first game's points. Sets lead, as
 * "sets 1–0 · 2–0 · 15–0", only once one has been played.
 */
export function formatStartScore(
  start: LabelStartScore,
  gameType: LabelGameType = "game",
): string {
  const parts = [PAIR(start.games), pointsCall(start, gameType)];
  if (start.sets[0] + start.sets[1] > 0) {
    parts.unshift(`sets ${PAIR(start.sets)}`);
  }
  return parts.join(" · ");
}

/** A start the match's own 0–0 already says. */
export function isZeroStart(start: LabelStartScore): boolean {
  return [...start.sets, ...start.games, ...start.points].every((n) => n === 0);
}

/**
 * Why the editor will not save `start`, or null. A start whose points already
 * settle the first game — an ordinary game past 40, a tiebreak at its target
 * and two clear — would open the video on a game that is over.
 */
export function startScoreError(
  start: LabelStartScore,
  gameType: LabelGameType,
): string | null {
  const [p1, p2] = start.points;
  if (gameType === "game") {
    return Math.max(p1, p2) > 3
      ? "An ordinary game's points stop at 40."
      : null;
  }
  const target = TIEBREAK_TARGET[gameType];
  if (Math.max(p1, p2) >= target && Math.abs(p1 - p2) >= 2) {
    return `At ${p1}–${p2} the ${gameType === "tiebreak" ? "tiebreak" : "match tiebreak"} is already won.`;
  }
  return null;
}

/** A 0–0 start with `server`: "It starts at 0–0", saved. */
export function zeroStartScore(server: LabelSide): LabelStartScore {
  return { sets: [0, 0], games: [0, 0], points: [0, 0], server };
}

/**
 * The prompt above point 1: the yellow row, its reason the mismatch
 * in a sentence, its two answers. A plain function, as `gameSlot` is, so a
 * spec can walk it.
 */
export function startScorePrompt({
  mismatch,
  anchor,
  recordSays,
  onSet,
  onStartsAtZero,
}: {
  mismatch: LabelScoreMismatch;
  /** The first live point's id: the row it sits above. */
  anchor: string;
  /** True when the score held is the match record's, not one entered here. */
  recordSays: boolean;
  onSet: () => void;
  onStartsAtZero: () => void;
}) {
  const source = recordSays ? "the record says" : "the entered score says";
  return gameSlot({
    icon: Scale,
    row: "start-score-prompt",
    anchor,
    title: "Does the video start mid-match?",
    reason: `Set ${mismatch.setNumber} adds up to ${mismatch.labelled}, but ${source} ${mismatch.entered}.`,
    action: (
      <span className="flex items-center gap-1">
        <BlackTextAction
          answer
          ink="quiet"
          data-start-score-zero=""
          onClick={(event) => {
            event.stopPropagation();
            onStartsAtZero();
          }}
        >
          It starts at 0–0
        </BlackTextAction>
        <BlackTextAction
          answer
          ink="amber"
          data-start-score-set=""
          onClick={(event) => {
            event.stopPropagation();
            onSet();
          }}
        >
          Set the starting score
        </BlackTextAction>
      </span>
    ),
    actionLabel: "Set the starting score",
    details: [],
  });
}

const LINE_RULE =
  "shrink-0 shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent)]";

/** The play mark and "Video starts at 2–0 · 15–0", or why it can't be saved. */
function LineWords({
  start,
  gameType,
  error = null,
}: {
  start: LabelStartScore;
  gameType: LabelGameType;
  error?: string | null;
}) {
  return (
    <>
      <Play
        className="size-3 shrink-0 text-white/45"
        strokeWidth={1.8}
        aria-hidden="true"
      />
      {error ? (
        <span
          data-start-score-error=""
          role="alert"
          className="min-w-0 flex-1 truncate text-[11px] text-[var(--rail-amber)]"
        >
          {error}
        </span>
      ) : (
        <span
          data-start-score-text=""
          className="min-w-0 flex-1 truncate text-[11px] text-white/70"
        >
          Video starts at {formatStartScore(start, gameType)}
        </span>
      )}
    </>
  );
}

/** The saved start, as a 30px line under the rail header. */
export function LabelStartScoreLine({
  start,
  server,
  gameType = "game",
  onEdit,
}: {
  start: LabelStartScore;
  /** Who serves the first game: whose points are called first. */
  server: LabelSide;
  gameType?: LabelGameType;
  /** Absent on a read-only rail: the line alone. */
  onEdit?: () => void;
}) {
  return (
    <div
      data-start-score-line=""
      className={cn(
        "flex h-[30px] items-center gap-2 pr-[10px] pl-[14px]",
        LINE_RULE,
      )}
    >
      <LineWords start={{ ...start, server }} gameType={gameType} />
      {onEdit ? (
        <BlackTextAction
          ink="quiet"
          data-start-score-edit=""
          aria-label="Edit where the video starts"
          onClick={onEdit}
        >
          Edit
        </BlackTextAction>
      ) : null}
    </div>
  );
}

const SIDES: readonly LabelSide[] = ["p1", "p2"];

const FOCUS =
  "focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

const STEP =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-white/55 hover:bg-white/[0.08] hover:text-white disabled:cursor-default disabled:text-white/20 disabled:hover:bg-transparent";

/** − value +, for one player's count. */
function Stepper({
  label,
  value,
  max,
  onChange,
  data,
}: {
  /** "Lee's games": the buttons' names. */
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
  data: string;
}) {
  return (
    <span
      role="group"
      aria-label={label}
      {...{ [`data-${data}`]: String(value) }}
      className="inline-flex items-center justify-self-center"
    >
      <button
        type="button"
        aria-label={`${label}: one fewer`}
        disabled={value <= 0}
        onClick={() => onChange(value - 1)}
        className={cn(STEP, RAIL_PRESS, FOCUS)}
      >
        <Minus className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
      <span className="mono tabular w-8 text-center text-[13px] text-white">
        {value}
      </span>
      <button
        type="button"
        aria-label={`${label}: one more`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className={cn(STEP, RAIL_PRESS, FOCUS)}
      >
        <Plus className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </span>
  );
}

/** 0 / 15 / 30 / 40, one pressed: any call is one click. */
function PointCalls({
  label,
  value,
  onChange,
  data,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  data: string;
}) {
  return (
    <span
      role="group"
      aria-label={label}
      {...{ [`data-${data}`]: "" }}
      className="inline-flex"
    >
      {CALLS.map((call, count) => (
        <button
          key={call}
          type="button"
          aria-pressed={count === value}
          onClick={() => onChange(count)}
          className={cn(
            "mono tabular h-7 w-10 cursor-pointer rounded-[6px] text-[13px]",
            RAIL_PRESS,
            FOCUS,
            count === value
              ? "bg-white/[0.14] text-white"
              : "text-white/55 hover:text-white",
          )}
        >
          {call}
        </button>
      ))}
    </span>
  );
}

type Pair = "sets" | "games" | "points";

/**
 * The saved line opened in place. Save hands up the start as
 * `parseLabelStartScore` reads it; it is disabled while `startScoreError` has
 * something to say, which the line says instead of the score. Escape cancels.
 */
export function LabelStartScoreEditor({
  initial,
  server,
  names,
  gameType,
  onCancel,
  onSave,
}: {
  /** The saved start; null starts the editor at 0–0. */
  initial: LabelStartScore | null;
  /** Who serves the first game: saved with the start. */
  server: LabelSide;
  names: SideNames;
  /** The first game's type: a tiebreak counts its points. */
  gameType: LabelGameType;
  onCancel: () => void;
  onSave: (start: LabelStartScore) => void;
}) {
  const [typed, setTyped] = useState<LabelStartScore>(
    () => initial ?? zeroStartScore(server),
  );
  const draft = { ...typed, server };
  const error = startScoreError(draft, gameType);
  const put = (key: Pair, side: LabelSide) => (value: number) =>
    setTyped((d) => ({
      ...d,
      [key]: side === "p1" ? [value, d[key][1]] : [d[key][0], value],
    }));
  // The button that opened it is gone: focus comes here, so Escape is heard.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);
  return (
    <div
      ref={root}
      tabIndex={-1}
      role="group"
      aria-label="Score before the first point on video"
      data-start-score-editor=""
      data-start-score-game-type={gameType}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
      className={cn("pr-[14px] pl-[14px] outline-none", LINE_RULE)}
    >
      <div className="flex h-10 items-center gap-2">
        <LineWords start={draft} gameType={gameType} error={error} />
        <BlackTextAction
          ink="quiet"
          data-start-score-cancel=""
          onClick={onCancel}
        >
          Cancel
        </BlackTextAction>
        <button
          type="button"
          data-start-score-save=""
          disabled={error !== null}
          onClick={() => {
            const start = parseLabelStartScore(draft);
            if (start && startScoreError(start, gameType) === null) {
              onSave(start);
            }
          }}
          className={cn(advButton("primary", "sm"), "h-6 px-2.5")}
        >
          Save
        </button>
      </div>
      {/* The names stand under the line's words, and the scores share the rest
          of the row, so Points ends under Save. */}
      <div className="grid grid-cols-[minmax(0,max-content)_auto_auto_auto] items-center justify-between gap-x-4 gap-y-1 pb-3">
        <span />
        {["Sets", "Games", "Points"].map((label) => (
          <span
            key={label}
            className="py-1 text-center text-[11px] text-white/50"
          >
            {label}
          </span>
        ))}
        {SIDES.map((side, i) => (
          <Fragment key={side}>
            <span className="truncate pl-5 text-[12px] font-medium text-white">
              {names[side]}
            </span>
            <Stepper
              label={`${names[side]}'s sets`}
              data={`start-sets-${side}`}
              value={draft.sets[i]}
              max={4}
              onChange={put("sets", side)}
            />
            <Stepper
              label={`${names[side]}'s games`}
              data={`start-games-${side}`}
              value={draft.games[i]}
              max={12}
              onChange={put("games", side)}
            />
            {gameType === "game" ? (
              <PointCalls
                label={`${names[side]}'s points`}
                data={`start-points-${side}`}
                value={Math.min(draft.points[i], 3)}
                onChange={put("points", side)}
              />
            ) : (
              <Stepper
                label={`${names[side]}'s points`}
                data={`start-points-${side}`}
                value={draft.points[i]}
                max={30}
                onChange={put("points", side)}
              />
            )}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
