"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Flag,
  Keyboard,
  MoreHorizontal,
  PanelRightClose,
  Redo2,
  RotateCcw,
  Split,
  Trash2,
  Undo2,
} from "lucide-react";

import {
  pointHints,
  type PointHint,
} from "@/components/admin/labels/label-black-mark";
import {
  shotTrayActions,
  TRAY_ACTION_PERMISSION,
  type ShotTrayAction,
} from "@/components/admin/labels/label-black-shot-row";
import {
  spinOptions,
  type SideNames,
} from "@/components/admin/labels/label-format";
import { pointMenuActions } from "@/components/admin/labels/label-point-menu";
import {
  allows,
  type LabelRowOperations,
  type PlayingWindow,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import {
  LabelStartScoreEditor,
  LabelStartScoreLine,
  zeroStartScore,
} from "@/components/admin/labels/label-start-score";
import { errorKindShotId } from "@/components/admin/labels/stroke-keys";
import {
  handOf,
  pointResultLabel,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import type { FlagStop } from "@/lib/services/labels/flag-nav";
import { gameOverflow } from "@/lib/services/labels/game-shift";
import { drawsGhosts } from "@/lib/services/labels/marks-state";
import { gameInSetOf, type LabelGame } from "@/lib/services/labels/operations";
import { overflowBandQuestions } from "@/lib/services/labels/overflow-questions";
import { gameKey } from "@/lib/services/labels/score";
import {
  liveShotsInOrder,
  type LabelErrorKind,
  type LabelPoint,
  type LabelShot,
  type LabelSide,
} from "@/lib/services/labels/session";
import { cn } from "@/lib/utils";

import {
  FilmDarkMenu,
  FilmDarkMenuDivider,
  FilmDarkMenuItem,
  FilmDarkMenuLabel,
} from "../film-dark-menu";
import { lastNameOf } from "../film-list-filters";
import { scoreColumns } from "../film-score";
import { pointDetail, rallyNumbering, shotRowCells } from "../film-shots";
import { groupPointsByGame, PointRow } from "../point-list";
import { LIST_TONE, WELL_TONE } from "../point-list-tone";
import { useViewerMark } from "../use-viewer-mark";
import type { CleanSession } from "./use-clean-session";

/** The flag's amber: the film room's one warning ink. */
const FLAG_INK = "#FDE68A";

/**
 * Clean match's list (Match Cleaning canvas, "SimpleReal4" with shot tray B,
 * 2026-12-16): the room's own Video list — its game bands, its 52px point
 * rows with the same title and grey line — with three things added for
 * cleaning:
 *
 * - **Flags** in the row's end slot: an amber flag on a point the checks ask
 *   about, its question in amber in place of the grey line, and the count in
 *   the header (the chip steps through them, as `]` does).
 * - **A ⋯ menu** on the open point for the point's own actions: move it to
 *   the next or previous game, combine, switch players, a let or not a
 *   point, checked, reset.
 * - **The open point's shots** on the point row's columns — # under the
 *   initials, player, stroke, spin (a menu), direction, the call under the
 *   score — and under the selected shot the console's tray: Split point here
 *   on the left, Delete shot alone at the right edge.
 *
 * No times and no coordinates: a reviewer moves a landing on the court.
 * Everything writes through the in-browser session (`useCleanSession`); the
 * console's keys stay `CleanRail`'s.
 */
export function CleanPointList({
  session,
  names,
  permissions,
  operations,
  openPointId,
  playingPointId,
  playingShotId,
  playingWindow,
  selectedShotId,
  flagStops,
  onNextFlag,
  onSelectPoint,
  onSelectShot,
  onShowShortcuts,
  onCollapse,
  headerEnd,
  strip,
}: {
  session: CleanSession;
  names: SideNames;
  permissions: ReadonlySet<RailAction>;
  operations: LabelRowOperations;
  openPointId: string | null;
  playingPointId: string | null;
  playingShotId: string | null;
  playingWindow: PlayingWindow | null;
  selectedShotId: string | null;
  /** The score flags `]` walks: the header counts them, the rows show them. */
  flagStops: readonly FlagStop[];
  onNextFlag: () => void;
  onSelectPoint: (pointId: string) => void;
  onSelectShot: (shotId: string) => void;
  onShowShortcuts: () => void;
  onCollapse?: () => void;
  /** "Update stats" (disabled in the prototype). */
  headerEnd: React.ReactNode;
  /** Compare mode's strip, under the header. */
  strip: React.ReactNode;
}) {
  const t = LIST_TONE.dark;
  const sides = useMatchSides();
  const workspace = useViewerMark();
  const { context: labelContext } = useMatchFilters();
  const youIsPlayer1 = sides.you.isPlayer1;
  const youName = sides.you.name;
  const oppName = sides.opp.name;
  const youLast = lastNameOf(youName);
  const oppLast = lastNameOf(oppName);
  const { rows, points, marks, scores, adScoring, startScore } = session;
  const ghosts = drawsGhosts(marks);
  const may = (action: RailAction) => allows({ permissions }, action);

  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const { hasGameScore, hasPointScore } = useMemo(
    () => scoreColumns(points),
    [points],
  );
  const groups = useMemo(
    () =>
      groupPointsByGame(
        points,
        points,
        youIsPlayer1,
        youName,
        oppName,
        hasGameScore,
      ),
    [points, youIsPlayer1, youName, oppName, hasGameScore],
  );

  // A point's flag: its first open question, or the score stop's words.
  const flagByPoint = useMemo(() => {
    const out = new Map<string, string>();
    for (const stop of flagStops) {
      if (out.has(stop.pointId)) continue;
      const words =
        "items" in stop ? stop.items[0]?.question : (stop.label ?? null);
      if (words) out.set(stop.pointId, words);
    }
    return out;
  }, [flagStops]);

  // Variant D's band questions: a game won early, its leftovers' answers.
  const bandQuestions = useMemo(() => {
    if (!may("gameBoundary")) return null;
    return overflowBandQuestions(
      gameOverflow(rows, adScoring, null, startScore),
      scores.games,
      rows,
      marks.serveSides,
    );
    // `may` reads `permissions` alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissions, rows, adScoring, startScore, scores.games, marks]);

  // Where the video starts: the saved line, or the editor once asked for.
  const [startEditing, setStartEditing] = useState(false);
  const firstGame = scores.games[0];
  const firstServer: LabelSide = firstGame?.server ?? "p1";
  const firstGameType = firstGame?.gameType ?? "game";

  // The open point stays in view as `]` and the arrows move it.
  const scrollerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!openPointId) return;
    const row = scrollerRef.current?.querySelector<HTMLElement>(
      `[data-point-id="${CSS.escape(openPointId)}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [openPointId]);

  const hintEdit = {
    onPatchPoint: session.patchPoint,
    onPatchShot: session.patchShot,
    operations,
  };
  const flagCount = flagStops.length;

  return (
    <section
      aria-label="Clean match"
      data-clean-list=""
      className="flex h-full min-h-0 flex-col text-white"
    >
      <div className={t.header}>
        {flagCount > 0 ? (
          <ChromeTooltip label="Next point to check ( ] )" side="bottom">
            <button
              type="button"
              onClick={onNextFlag}
              data-clean-flags=""
              className="mb-[7px] inline-flex h-6 shrink-0 cursor-pointer items-center gap-[5px] rounded-full bg-[rgba(253,230,138,0.14)] px-2 text-[11px] font-medium focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
              style={{ color: FLAG_INK }}
            >
              <Flag
                className="size-[11px]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              {flagCount} to check
            </button>
          </ChromeTooltip>
        ) : (
          <span className="mb-[7px] inline-flex h-6 items-center gap-[5px] px-1 text-[11px] text-[var(--on-dark-muted)]">
            <Check
              className="size-[11px]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            Nothing to check
          </span>
        )}
        <div className="flex-1" />
        <HeaderIcon
          label="Undo (⌘Z)"
          disabled={!session.canUndo}
          onClick={session.undo}
        >
          <Undo2 className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
        </HeaderIcon>
        <HeaderIcon
          label="Redo (⌘⇧Z)"
          disabled={!session.canRedo}
          onClick={session.redo}
        >
          <Redo2 className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
        </HeaderIcon>
        <HeaderIcon label="Keyboard shortcuts (⌘/)" onClick={onShowShortcuts}>
          <Keyboard className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
        </HeaderIcon>
        <SessionMenu
          canSetStart={startScore === null && !startEditing}
          onSetStart={() => setStartEditing(true)}
          onResetAll={session.resetAll}
        />
        <span className="mb-[7px]">{headerEnd}</span>
        {onCollapse && (
          <ChromeTooltip label="Collapse point list">
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Collapse point list"
              className={t.collapse}
            >
              <PanelRightClose
                className={t.collapseIcon}
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
          </ChromeTooltip>
        )}
      </div>

      {strip}

      {startScore !== null && !startEditing ? (
        <LabelStartScoreLine
          start={startScore}
          names={names}
          gameType={firstGameType}
          onEdit={() => setStartEditing(true)}
        />
      ) : null}

      <div
        ref={scrollerRef}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-2"
      >
        {startEditing ? (
          <LabelStartScoreEditor
            initial={startScore}
            defaultServer={firstServer}
            names={names}
            gameType={firstGameType}
            onCancel={() => setStartEditing(false)}
            onSave={(start) => {
              setStartEditing(false);
              session.setStartScore(start);
            }}
          />
        ) : null}
        {groups.map((group) => {
          const firstRow = rowById.get(group.points[0]?.id ?? "");
          const question =
            firstRow && bandQuestions
              ? bandQuestions.get(gameKey(firstRow as LabelGame))
              : undefined;
          return (
            <div key={group.key} className="flex flex-col">
              <div className={t.gameHeader}>
                <span className={t.gameLabel}>
                  Set {group.setNumber} · Game {group.gameNumber}
                </span>
                <div className="flex-1" />
                <span className={t.gameMeta}>
                  {group.gameScore ? `${group.gameScore} · ` : ""}
                  {group.serverName} serves
                  {group.tiebreak ? " first" : ""}
                </span>
              </div>
              {question ? (
                <QuestionLine
                  text={question.text}
                  title={question.title}
                  actions={question.actions.map((a) => ({
                    label: a.label,
                    run:
                      a.kind === "recheck"
                        ? () => onSelectPoint(a.pointId)
                        : () => operations.onShiftGameOverflow(a.fromPointId),
                  }))}
                  indent={14}
                />
              ) : null}
              {group.points.map((point) => {
                const row = rowById.get(point.id);
                if (!row) return null;
                const isYou = point.wonByPlayer1 === youIsPlayer1;
                const isOpen = point.id === openPointId;
                const isActive = point.id === playingPointId;
                const flag = flagByPoint.get(point.id) ?? null;
                const trailing = isOpen ? (
                  <PointMenu
                    row={row}
                    session={session}
                    names={names}
                    operations={operations}
                    permissions={permissions}
                    ghosts={ghosts}
                  />
                ) : flag ? (
                  <Flag
                    className="size-3"
                    strokeWidth={1.8}
                    style={{ color: FLAG_INK }}
                    aria-label="To check"
                  />
                ) : row.checkedAt ? (
                  <Check
                    className="size-3 text-white/45"
                    strokeWidth={2}
                    aria-label="Checked"
                  />
                ) : null;
                return (
                  <div key={point.id} className="flex flex-col">
                    <PointRow
                      point={point}
                      title={pointResultLabel(point, labelContext)}
                      detail={flag ?? pointDetail(point, labelContext.hands)}
                      detailInk={flag ? FLAG_INK : undefined}
                      isYou={isYou}
                      initials={isYou ? sides.you.initials : sides.opp.initials}
                      crestUrl={
                        (isYou ? sides.you : sides.opp).player.crestUrl ?? null
                      }
                      workspace={workspace}
                      showPointScore={hasPointScore}
                      isActive={isActive || isOpen}
                      activeStart={isActive ? (playingWindow?.start ?? 0) : 0}
                      activeEnd={isActive ? (playingWindow?.end ?? 0) : 0}
                      showProgress={isActive}
                      onSelect={(p) => onSelectPoint(p.id)}
                      tone="dark"
                      trailing={trailing}
                    />
                    {isOpen ? (
                      <OpenPoint
                        row={row}
                        point={point}
                        ghosts={ghosts}
                        hints={pointHints(row, marks, names, hintEdit)}
                        playingShotId={playingShotId}
                        selectedShotId={selectedShotId}
                        youIsPlayer1={youIsPlayer1}
                        youLast={youLast}
                        oppLast={oppLast}
                        hand={(isP1: boolean) => handOf(isP1, labelContext)}
                        may={may}
                        operations={operations}
                        onSelectShot={onSelectShot}
                        onPatchShot={session.patchShot}
                        onPatchPoint={session.patchPoint}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function HeaderIcon({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <ChromeTooltip label={label} side="bottom">
      <span className="mb-[7px] inline-flex">
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          className="inline-flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--on-dark)] transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
        >
          {children}
        </button>
      </span>
    </ChromeTooltip>
  );
}

/** The header's ⋯: where the video starts, and starting over. */
function SessionMenu({
  canSetStart,
  onSetStart,
  onResetAll,
}: {
  canSetStart: boolean;
  onSetStart: () => void;
  onResetAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label="Cleaning"
      width={240}
      trigger={
        <button
          type="button"
          aria-label="More"
          className="mb-[7px] inline-flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--on-dark)] transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        >
          <MoreHorizontal
            className="size-3.5"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </button>
      }
    >
      {canSetStart ? (
        <FilmDarkMenuItem
          label="Where the video starts…"
          description="When the film starts after 0–0"
          onSelect={pick(onSetStart)}
        />
      ) : null}
      <FilmDarkMenuItem
        label="Undo all changes"
        description="Back to Advantage's reading"
        onSelect={pick(onResetAll)}
      />
    </FilmDarkMenu>
  );
}

/** An amber question with its answers as text actions. */
function QuestionLine({
  text,
  title,
  actions,
  indent,
}: {
  text: string;
  title?: string;
  actions: readonly { label: string; run: () => void }[];
  indent: number;
}) {
  return (
    <div
      data-clean-question=""
      className="flex min-h-[30px] items-center gap-3 pr-[14px] text-[11px]"
      style={{ paddingLeft: indent }}
    >
      {title ? (
        <ChromeTooltip label={title} side="bottom">
          <span className="min-w-0 flex-1 truncate" style={{ color: FLAG_INK }}>
            {text}
          </span>
        </ChromeTooltip>
      ) : (
        <span className="min-w-0 flex-1 truncate" style={{ color: FLAG_INK }}>
          {text}
        </span>
      )}
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            action.run();
          }}
          className="shrink-0 cursor-pointer font-medium whitespace-nowrap text-white/80 transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

/* ── The point's ⋯ ────────────────────────────────────────────────────── */

function PointMenu({
  row,
  session,
  names,
  operations,
  permissions,
  ghosts,
}: {
  row: LabelPoint;
  session: CleanSession;
  names: SideNames;
  operations: LabelRowOperations;
  permissions: ReadonlySet<RailAction>;
  ghosts: boolean;
}) {
  const [open, setOpen] = useState(false);
  const may = (action: RailAction) => allows({ permissions }, action);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  // Planned only while open: it scans every row.
  const planned = open
    ? pointMenuActions(
        row,
        {
          points: session.rows,
          names,
          adScoring: session.adScoring,
          matchTiebreakSet: null,
          startScore: session.startScore,
          onPatchPoint: session.patchPoint,
          ghosts,
        },
        operations,
      )
    : null;
  const moves = open && may("gameBoundary") ? gameMoves(row, session) : [];
  const resettable = planned?.reset && may("resetPoint");
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label={`Point ${row.pointIndex + 1}`}
      width={252}
      trigger={
        <button
          type="button"
          aria-label={`Point ${row.pointIndex + 1} actions`}
          data-point-menu=""
          className={cn(
            "inline-flex size-[22px] cursor-pointer items-center justify-center rounded-[var(--radius-button)] text-white/75 transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.14] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            open && "bg-white/[0.14] text-white",
          )}
        >
          <MoreHorizontal
            className="size-3.5"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </button>
      }
    >
      <FilmDarkMenuLabel>Point {row.pointIndex + 1}</FilmDarkMenuLabel>
      {moves.map((move) => (
        <FilmDarkMenuItem
          key={move.label}
          label={move.label}
          description={move.description}
          onSelect={pick(move.run)}
        />
      ))}
      {planned && may("combinePoints") && planned.combineAbove ? (
        <FilmDarkMenuItem
          label="Combine with point above"
          description={planned.combineAbove.description}
          onSelect={pick(planned.combineAbove.run)}
        />
      ) : null}
      {planned && may("combinePoints") && planned.combineBelow ? (
        <FilmDarkMenuItem
          label="Combine with point below"
          description={planned.combineBelow.description}
          onSelect={pick(planned.combineBelow.run)}
        />
      ) : null}
      {planned && may("switchPlayers") && planned.switchPlayers ? (
        <FilmDarkMenuItem
          label="Switch players"
          description={planned.switchPlayers.description}
          onSelect={pick(planned.switchPlayers.run)}
        />
      ) : null}
      {planned && may("letOrNotAPoint") && planned.markLet ? (
        <FilmDarkMenuItem
          label="Mark as a let"
          description="Replayed: the score does not move"
          onSelect={pick(planned.markLet)}
        />
      ) : null}
      {planned && may("letOrNotAPoint") && planned.markNotAPoint ? (
        <FilmDarkMenuItem
          label="Not a point"
          description="A rally the analysis counted by mistake"
          onSelect={pick(planned.markNotAPoint)}
        />
      ) : null}
      {planned && may("letOrNotAPoint") && planned.countPoint ? (
        <FilmDarkMenuItem
          label="Count this point"
          onSelect={pick(planned.countPoint)}
        />
      ) : null}
      <FilmDarkMenuItem
        label={row.checkedAt ? "Mark unchecked" : "Mark checked"}
        description="⌘↩"
        onSelect={pick(() => session.setChecked(row.id, !row.checkedAt))}
      />
      {resettable ? (
        <>
          <FilmDarkMenuDivider />
          <FilmDarkMenuItem
            label="Reset point"
            description="Back to Advantage's reading"
            onSelect={pick(planned.reset!)}
          />
        </>
      ) : null}
    </FilmDarkMenu>
  );
}

/**
 * "Move to game N": a game's first point back into the game before it, or
 * its last point on into the next — by moving that game's start
 * (`moveGameBoundary`), as dragging the console's band does. Only within a
 * set, and only while the game keeps a point.
 */
export function gameMoves(
  row: LabelPoint,
  session: Pick<CleanSession, "rows" | "moveGameBoundary">,
): { label: string; description: string; run: () => void }[] {
  if (row.setNumber === null || row.gameNumber === null) return [];
  const live = session.rows.filter((p) => p.status !== "deleted");
  const at = live.findIndex((p) => p.id === row.id);
  const same = (p: LabelPoint | undefined) =>
    p !== undefined &&
    p.setNumber === row.setNumber &&
    p.gameNumber === row.gameNumber;
  const before = live[at - 1];
  const after = live[at + 1];
  const game: LabelGame = {
    setNumber: row.setNumber,
    gameNumber: row.gameNumber,
  };
  const out: { label: string; description: string; run: () => void }[] = [];
  const nameOf = (p: LabelPoint) =>
    `game ${gameInSetOf(session.rows, { setNumber: p.setNumber!, gameNumber: p.gameNumber! })}`;
  if (
    before &&
    !same(before) &&
    before.setNumber === row.setNumber &&
    same(after)
  ) {
    out.push({
      label: `Move to ${nameOf(before)}`,
      description: `The point after starts ${nameOf(row)}`,
      run: () => session.moveGameBoundary(game, after!.id),
    });
  }
  if (
    after &&
    !same(after) &&
    after.setNumber === row.setNumber &&
    same(before)
  ) {
    out.push({
      label: `Move to ${nameOf(after)}`,
      description: `${nameOf(after).replace(/^g/, "G")} starts at this point`,
      run: () =>
        session.moveGameBoundary(
          { setNumber: after.setNumber!, gameNumber: after.gameNumber! },
          row.id,
        ),
    });
  }
  return out;
}

/* ── The open point: its questions, shots and the selected shot's tray ─── */

/** # · player · stroke · spin · direction · call · end slot, on the row's 14px sides. */
const SHOT_GRID =
  "grid-cols-[30px_44px_minmax(0,1fr)_84px_84px_52px_18px] gap-x-3";

function OpenPoint({
  row,
  point,
  ghosts,
  hints,
  playingShotId,
  selectedShotId,
  youIsPlayer1,
  youLast,
  oppLast,
  hand,
  may,
  operations,
  onSelectShot,
  onPatchShot,
  onPatchPoint,
}: {
  row: LabelPoint;
  point: MatchPoint;
  ghosts: boolean;
  hints: readonly PointHint[];
  playingShotId: string | null;
  selectedShotId: string | null;
  youIsPlayer1: boolean;
  youLast: string;
  oppLast: string;
  hand: (isPlayer1: boolean) => ReturnType<typeof handOf>;
  may: (action: RailAction) => boolean;
  operations: LabelRowOperations;
  onSelectShot: (shotId: string) => void;
  onPatchShot: CleanSession["patchShot"];
  onPatchPoint: CleanSession["patchPoint"];
}) {
  const w = WELL_TONE.dark;
  const shots = liveShotsInOrder(row, ghosts);
  const matchShots = new Map((point.shots ?? []).map((s) => [s.id, s]));
  const numbering = rallyNumbering(point.shots);
  const errorShotId = errorKindShotId(row);
  return (
    <div data-clean-open-point="">
      {hints.map((hint) => (
        <QuestionLine
          key={hint.code}
          text={hint.label}
          title={hint.detail}
          actions={hint.actions}
          indent={58}
        />
      ))}
      <div className={w.inner}>
        {shots.map((shot, i) => {
          const film = matchShots.get(shot.id) ?? null;
          const number = numbering.numbers.get(shot.id) ?? i + 1;
          const selected = shot.id === selectedShotId;
          const lit = !selectedShotId && shot.id === playingShotId;
          return (
            <div key={shot.id} className="flex flex-col">
              <CleanShotRow
                shot={shot}
                film={film}
                number={number}
                playerName={
                  film
                    ? film.isPlayer1 === youIsPlayer1
                      ? youLast
                      : oppLast
                    : ""
                }
                hand={film ? hand(film.isPlayer1) : null}
                selected={selected}
                lit={lit}
                canSpin={may("spin")}
                onSelect={() => onSelectShot(shot.id)}
                onSpin={(spin) => onPatchShot(shot.id, { spin })}
              />
              {selected ? (
                <ShotTrayB
                  number={number}
                  actions={shotTrayActions({
                    shot,
                    number,
                    point: row,
                    pointNumber: row.pointIndex + 1,
                    operations,
                  }).filter((a) => may(TRAY_ACTION_PERMISSION[a.key]))}
                  errorKind={
                    errorShotId === shot.id && may("errorKind")
                      ? {
                          kind: row.errorKind,
                          pick: (kind) =>
                            kind !== row.errorKind &&
                            onPatchPoint(row.id, { error_kind: kind }),
                        }
                      : null
                  }
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CleanShotRow({
  shot,
  film,
  number,
  playerName,
  hand,
  selected,
  lit,
  canSpin,
  onSelect,
  onSpin,
}: {
  shot: LabelShot;
  film: MatchShot | null;
  number: number;
  playerName: string;
  hand: ReturnType<typeof handOf> | null;
  selected: boolean;
  lit: boolean;
  canSpin: boolean;
  onSelect: () => void;
  onSpin: (spin: LabelShot["spin"]) => void;
}) {
  const w = WELL_TONE.dark;
  const cells = film
    ? shotRowCells(film, number, playerName, null, hand)
    : null;
  const call = cells?.result ?? "—";
  const missed = /^(out|net)$/i.test(call);
  return (
    <div
      role="button"
      tabIndex={0}
      data-shot-id={shot.id}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "grid h-[34px] w-full cursor-pointer items-center px-[14px] text-left transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        SHOT_GRID,
        selected ? "bg-white/[0.08]" : lit ? w.lit : w.rest,
      )}
    >
      <span
        className="mono tabular text-center text-[10px]"
        style={{ color: w.order }}
      >
        {number}
      </span>
      <span className="truncate text-[11px]" style={{ color: w.muted }}>
        {cells?.player ?? "—"}
      </span>
      <span
        className="truncate text-[11px] font-medium"
        style={{ color: selected || lit ? w.strokeLit : w.stroke }}
      >
        {cells?.stroke ?? "—"}
      </span>
      {canSpin ? (
        <SpinMenu
          shot={shot}
          label={cells?.spin ?? "—"}
          emphasised={selected}
          onSpin={onSpin}
        />
      ) : (
        <span className="truncate text-[11px]" style={{ color: w.muted }}>
          {cells?.spin ?? "—"}
        </span>
      )}
      <span className="truncate text-[11px]" style={{ color: w.muted }}>
        {cells?.placement ?? "—"}
      </span>
      <span
        className="truncate text-right text-[11px]"
        style={{ color: missed ? "rgb(248,113,113)" : w.muted }}
      >
        {call}
      </span>
      <span aria-hidden="true" />
    </div>
  );
}

function SpinMenu({
  shot,
  label,
  emphasised,
  onSpin,
}: {
  shot: LabelShot;
  label: string;
  emphasised: boolean;
  onSpin: (spin: LabelShot["spin"]) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label="Spin"
      width={180}
      align="start"
      trigger={
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`Spin: ${label}`}
          className={cn(
            "-ml-1.5 inline-flex h-6 max-w-full min-w-0 cursor-pointer items-center gap-1 justify-self-start rounded-[var(--radius-button)] px-1.5 text-[11px] transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            emphasised || open ? "text-white" : "text-white/50",
            open && "bg-white/[0.08]",
          )}
        >
          <span className="truncate">{label}</span>
          {emphasised || open ? (
            <ChevronDown
              className="size-2.5 shrink-0 text-white/40"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : null}
        </button>
      }
    >
      {spinOptions(shot.stroke).map((option) => (
        <FilmDarkMenuItem
          key={option.value}
          label={option.label}
          chosen={shot.spin === option.value}
          onSelect={() => {
            setOpen(false);
            if (shot.spin !== option.value) onSpin(option.value);
          }}
        />
      ))}
    </FilmDarkMenu>
  );
}

/**
 * Tray B (canvas "Shot tray · six placements", 2026-12-16): the console's
 * strip under the selected shot — Split point here (and Reset shot when the
 * shot was changed) on the left from the player column, Forced | Unforced on
 * the shot that ended the point in an error, and Delete shot alone at the
 * right edge, away from Split. 32px, 10px words, the console's wash.
 */
function ShotTrayB({
  number,
  actions,
  errorKind,
}: {
  number: number;
  actions: readonly ShotTrayAction[];
  errorKind: {
    kind: LabelErrorKind | null;
    pick: (kind: LabelErrorKind) => void;
  } | null;
}) {
  const left = actions.filter((a) => a.key !== "delete");
  const remove = actions.find((a) => a.key === "delete") ?? null;
  const icon = (key: ShotTrayAction["key"]) =>
    key === "split" ? Split : key === "reset" ? RotateCcw : Trash2;
  return (
    <div
      data-shot-tray=""
      role="group"
      aria-label={`Shot ${number} actions`}
      onClick={(e) => e.stopPropagation()}
      className="flex h-8 min-w-0 flex-nowrap items-center gap-3 bg-white/[0.12] pr-[14px] pl-[56px] text-[10px] leading-[13px] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
    >
      {left.map((action) => {
        const Icon = icon(action.key);
        return (
          <TrayButton
            key={action.key}
            action={action}
            icon={
              <Icon className="size-2.5" strokeWidth={2} aria-hidden="true" />
            }
          />
        );
      })}
      {errorKind ? (
        <span
          role="group"
          aria-label={`Shot ${number}: forced or unforced error`}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-[var(--radius-button)] bg-white/[0.08] p-0.5"
        >
          {(["forced", "unforced"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={errorKind.kind === kind}
              aria-keyshortcuts="E"
              onClick={() => errorKind.pick(kind)}
              className={cn(
                "h-5 cursor-pointer rounded-[4px] px-1.5 text-[10px] font-medium transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
                errorKind.kind === kind
                  ? "bg-white/[0.16] text-white"
                  : "text-white/60 hover:text-white",
              )}
            >
              {kind === "forced" ? "Forced" : "Unforced"}
            </button>
          ))}
        </span>
      ) : null}
      <span aria-hidden="true" className="min-w-0 flex-1" />
      {remove ? (
        <TrayButton
          action={remove}
          icon={
            <Trash2 className="size-2.5" strokeWidth={2} aria-hidden="true" />
          }
          aria-keyshortcuts="Backspace"
        />
      ) : null}
    </div>
  );
}

function TrayButton({
  action,
  icon,
  "aria-keyshortcuts": keys,
}: {
  action: ShotTrayAction;
  icon: React.ReactNode;
  "aria-keyshortcuts"?: string;
}) {
  const button = (
    <button
      type="button"
      data-shot-action={action.key}
      aria-label={action.ariaLabel}
      aria-keyshortcuts={keys}
      onClick={(e) => {
        e.stopPropagation();
        action.run();
      }}
      className="inline-flex h-[22px] min-w-0 shrink-0 cursor-pointer items-center gap-[5px] whitespace-nowrap text-white/75 transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
    >
      {icon}
      {action.label}
    </button>
  );
  return action.description ? (
    <ChromeTooltip label={action.description} side="bottom">
      {button}
    </ChromeTooltip>
  ) : (
    button
  );
}
