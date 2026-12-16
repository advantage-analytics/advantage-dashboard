"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  acceptedHint,
  firstHintAction,
  pointHints,
} from "@/components/admin/labels/label-black-mark";
import { ACCEPT_KEY } from "@/components/admin/labels/label-black-parts";
import { LabelBlackRail } from "@/components/admin/labels/label-black-rail";
import { strokeChangePatch } from "@/components/admin/labels/label-black-shot-row";
import { sideNames } from "@/components/admin/labels/label-format";
import {
  allows,
  USER_REVIEW_ACTIONS,
  VERIFIED_TAG_ACTIONS,
  type LabelRowOperations,
  type PlayingWindow,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import { isShortcutSheetKey } from "@/components/admin/labels/label-shortcuts";
import { LabelShortcutsDialog } from "@/components/admin/labels/label-shortcuts-dialog";
import { INITIAL_SAVE_STATUS } from "@/components/admin/labels/save-status";
import {
  errorKindKeyPatch,
  hasEarlierServe,
  isErrorKindKey,
  isLetKey,
  isNetKey,
  isStrokeKey,
  isUnforcedKey,
  letKeyPatch,
  netKeyPatch,
  strokeKeyChange,
} from "@/components/admin/labels/stroke-keys";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  consoleSlotStops,
  errorStops,
  openFlags,
  scoreStop,
  stepFlag,
  type FlagStop,
} from "@/lib/services/labels/flag-nav";
import { sessionScoreMismatch } from "@/lib/services/labels/set-scores";
import { drawsGhosts } from "@/lib/services/labels/marks-state";
import {
  ADD_SHOT_AT_START,
  switchedHitter,
} from "@/lib/services/labels/operations";
import {
  isNonPointEnding,
  liveShotsInOrder,
  type LabelPoint,
  type MatchScore,
} from "@/lib/services/labels/session";

import { CleanCompareStrip } from "./clean-compare-strip";
import { cleanShortcutGroups } from "./clean-shortcuts";
import type { CleanSession } from "./use-clean-session";

/**
 * Clean match (prototype): the film room's drawer in clean mode IS the label
 * console's rail (`LabelBlackRail`, dark tone) — its rows, wells, chips,
 * game bands, flag summary, motion and checks — driven by an in-browser
 * session (`useCleanSession`) instead of the console's server actions, with
 * `permissions` (`cleanPermissions`) limiting what a reviewer may change.
 *
 * The console's keys come with it, read only while the room is cleaning
 * (the sheet, ⌘ / or ?, lists them: `cleanShortcutGroups`): F B V O S and
 * 1–4 on the selected stroke, H its hitter, N into the net, L a let, E / U
 * forced or unforced, C hit or landing on the court, ⌫ delete the shot,
 * Y accept, R / ⇧R reset, ↑ ↓ the shots, esc let go, ⌘↩ check the point,
 * ] [ and ' ; step the flags (then the errors to mark), ⌘Z / ⌘⇧Z undo and
 * redo.
 */
export function CleanRail({
  session,
  openPointId,
  playingPointId,
  playingShotId,
  playingWindow,
  selectedShotId,
  fileOffset,
  onSelectPoint,
  onSelectShot,
  onToggleTarget,
  onLetGo,
  onCollapse,
}: {
  session: CleanSession;
  openPointId: string | null;
  playingPointId: string | null;
  playingShotId: string | null;
  playingWindow: PlayingWindow | null;
  selectedShotId: string | null;
  /** The film clock's offset: rows print times on the file's clock. */
  fileOffset: number;
  onSelectPoint: (pointId: string) => void;
  onSelectShot: (
    shotId: string,
    target?: "contact" | "landing",
    options?: { seek?: boolean },
  ) => void;
  /** C: the court's clicks move the hit, or the landing. */
  onToggleTarget: () => void;
  /**
   * Esc: let go of the shot picked in the list and play its point from the
   * start. Null while no shot is picked (the film's own shot is followed).
   */
  onLetGo: (() => void) | null;
  /** Hide the list: the room's drawer folds away (P, or "Points" to bring it back). */
  onCollapse?: () => void;
}) {
  const { match } = useMatchData();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const permissions = cleanPermissions(
    Boolean(match.verification),
    session.compare !== null,
  );
  const names = useMemo(
    () => sideNames(match.player1.name, match.player2.name),
    [match.player1.name, match.player2.name],
  );
  const matchScore = useMemo<MatchScore | null>(
    () =>
      match.score.sets.length > 0
        ? ({
            player1: match.score.sets.map((s) => s.player1),
            player2: match.score.sets.map((s) => s.player2),
          } as MatchScore)
        : null,
    [match.score.sets],
  );

  const {
    setChecked,
    resetShot,
    resetPoint,
    switchPlayers,
    splitPoint,
    addShot,
    deleteShot,
    shiftGameOverflow,
    combinePoints,
    dismissSuggestion,
  } = session;
  const operations = useMemo<LabelRowOperations>(() => {
    // What `cleanPermissions` never allows a reviewer stays a no-op, for
    // the type.
    const none = () => {};
    return {
      // No confirm, as for a stroke the console's labeller added: the room
      // keeps nothing until Update stats, and Undo is one key away.
      onAskDeleteShot: (shotId) => deleteShot(shotId),
      onAskDeletePoint: none,
      onRestoreShot: none,
      onRestorePoint: none,
      onMovePoint: none,
      onAddShot: (pointId, afterShotId) => {
        const id = addShot(pointId, afterShotId);
        // The new stroke is the one the court's next click places.
        if (id) onSelectShot(id, undefined, { seek: false });
      },
      onRestoreSiteRemoval: none,
      onDismissSuggestion: dismissSuggestion,
      onInsertPoint: none,
      onShiftGameOverflow: shiftGameOverflow,
      onSplitPoint: splitPoint,
      onCombinePoints: combinePoints,
      onSetChecked: setChecked,
      onAskResetShot: (shotId) => resetShot(shotId),
      onAskResetPoint: resetPoint,
      onSwitchPlayers: switchPlayers,
    };
  }, [
    setChecked,
    resetShot,
    resetPoint,
    switchPlayers,
    splitPoint,
    addShot,
    deleteShot,
    shiftGameOverflow,
    combinePoints,
    dismissSuggestion,
    onSelectShot,
  ]);

  // The score flags ] and [ walk, as the console builds them: the flags on
  // points, the entered score against the rows, and the amber slots between
  // rows (a game won early, a point missing). The header counts the same.
  const { rows, scores, marks, adScoring, startScore } = session;
  const slotJumpStops = useMemo(
    () =>
      withoutAnswered(
        rows,
        consoleSlotStops(
          {
            points: rows,
            games: scores.games,
            finalScore: null,
            matchScore,
            videoEndsEarly: null,
            startScore,
            adScoring,
            matchTiebreakSet: null,
          },
          false,
        ),
      ),
    [rows, scores.games, matchScore, adScoring, startScore],
  );
  const scoreStops = useMemo<readonly FlagStop[]>(() => {
    const stop = scoreStop(
      sessionScoreMismatch({
        points: rows,
        games: scores.games,
        finalScore: null,
        matchScore,
        videoEndsEarly: null,
        startScore,
      }),
      rows,
    );
    return [
      ...openFlags(rows, marks).filter((flag) => !flag.data),
      ...(stop ? [stop] : []),
      ...slotJumpStops,
    ];
  }, [rows, scores.games, matchScore, marks, slotJumpStops, startScore]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const shortcutGroups = useMemo(
    () => cleanShortcutGroups(permissions),
    [permissions],
  );
  // The rail's own accept target (a row between points it draws, armed on
  // the open point), which Y answers first, as in the console.
  const acceptRowRef = useRef<(() => void) | null>(null);

  // The console's keys, ahead of the room's own (capture), only for what the
  // console means by them; anything else falls through to the film.
  const latest = useRef({
    session,
    openPointId,
    playingPointId,
    selectedShotId,
    onSelectPoint,
    onSelectShot,
    onToggleTarget,
    onLetGo,
    permissions,
    operations,
    names,
    scoreStops,
  });
  useEffect(() => {
    latest.current = {
      session,
      openPointId,
      playingPointId,
      selectedShotId,
      onSelectPoint,
      onSelectShot,
      onToggleTarget,
      onLetGo,
      permissions,
      operations,
      names,
      scoreStops,
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (
        target?.closest?.(
          "input, select, textarea, [contenteditable='true'], [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']",
        )
      ) {
        return;
      }
      const {
        session: s,
        openPointId: openId,
        playingPointId: playingId,
        selectedShotId: shotId,
      } = latest.current;
      const take = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const key = e.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;
      // ⌘ / (or ?) opens the shortcut sheet.
      if (isShortcutSheetKey(e)) {
        take();
        setSheetOpen(true);
        return;
      }
      if (lower === "z" && (e.metaKey || e.ctrlKey) && !e.altKey) {
        take();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      const point = s.rows.find((p) => p.id === openId) ?? null;
      if (key === "Enter" && (e.metaKey || e.ctrlKey)) {
        if (!point) return;
        take();
        if (!e.repeat) s.setChecked(point.id, !point.checkedAt);
        return;
      }
      if (key === "]" || key === "[" || key === "'" || key === ";") {
        if (e.metaKey || e.ctrlKey) return;
        const data = key === "'" || key === ";";
        const direction = key === "]" || key === "'" ? 1 : -1;
        const flags: readonly FlagStop[] = data
          ? openFlags(s.rows, s.marks).filter((f) => f.data)
          : latest.current.scoreStops;
        take();
        // With no score flag open, ] and [ carry on into the errors to mark.
        const next =
          !data && flags.length === 0
            ? stepFlag(errorStops(s.rows), s.rows, openId, direction)
            : stepFlag(flags, s.rows, openId, direction);
        if (next) latest.current.onSelectPoint(next.pointId);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Esc lets go of a shot picked in the list: the film plays the point
      // again from its start. With none picked, the room's own Esc runs.
      if (key === "Escape") {
        const letGo = latest.current.onLetGo;
        if (letGo) {
          take();
          letGo();
        }
        return;
      }
      // Enter: back to the start of the point the film is on.
      if (key === "Enter" && !e.shiftKey) {
        if (!playingId) return;
        take();
        latest.current.onSelectPoint(playingId);
        return;
      }
      const ghosts = drawsGhosts(s.marks);
      // ↑ ↓: the open point's shots, one at a time, as the console walks them;
      // the ends do not wrap.
      if ((key === "ArrowUp" || key === "ArrowDown") && !e.shiftKey) {
        if (!point) return;
        const shots = liveShotsInOrder(point, ghosts);
        if (shots.length === 0) return;
        take();
        const at = shots.findIndex((x) => x.id === shotId);
        const step = key === "ArrowDown" ? 1 : -1;
        const next =
          at === -1
            ? step === 1
              ? 0
              : shots.length - 1
            : Math.min(shots.length - 1, Math.max(0, at + step));
        if (next !== at) {
          (document.activeElement as HTMLElement | null)?.blur?.();
          latest.current.onSelectShot(shots[next].id);
        }
        return;
      }
      if (e.repeat) return;
      const shot = point?.shots.find((x) => x.id === shotId) ?? null;
      if (!point || !shot) return;
      // A key whose field this reviewer may not change falls through to the
      // film's own shortcuts.
      const may = (action: RailAction) =>
        allows({ permissions: latest.current.permissions }, action);
      if (isStrokeKey(key)) {
        const change = strokeKeyChange(
          key,
          shot,
          hasEarlierServe(point, shot.id, ghosts),
        );
        if (change && !may("stroke" in change ? "stroke" : "spin")) return;
        take();
        if (change) {
          s.patchShot(
            shot.id,
            "stroke" in change
              ? strokeChangePatch(shot, change.stroke)
              : change,
          );
        }
        return;
      }
      if (lower === "h" && !e.shiftKey && may("hitter")) {
        const live = liveShotsInOrder(point, ghosts);
        const at = live.findIndex((x) => x.id === shot.id);
        const hitter =
          at === -1
            ? null
            : switchedHitter(shot, at > 0 ? live[at - 1] : null, point.server);
        take();
        if (hitter) s.patchShot(shot.id, { hitter });
        return;
      }
      if (isNetKey(key) && !e.shiftKey && may("result")) {
        const patch = netKeyPatch(shot);
        take();
        if (patch) s.patchShot(shot.id, patch);
        return;
      }
      // L is a let on a serve, as in the console; ⇧L stays the film's Loop.
      if (isLetKey(key) && !e.shiftKey && may("result")) {
        const patch = letKeyPatch(shot, false);
        take();
        if (patch) s.patchShot(shot.id, patch);
        return;
      }
      if (
        (isErrorKindKey(key) || isUnforcedKey(key)) &&
        !e.shiftKey &&
        may("errorKind")
      ) {
        take();
        if (isUnforcedKey(key)) {
          if (errorKindKeyPatch(point, shot.id)) {
            s.patchPoint(point.id, { error_kind: "unforced" });
          }
        } else {
          const patch = errorKindKeyPatch(point, shot.id);
          if (patch) s.patchPoint(point.id, patch);
        }
        return;
      }
      // C: which end a court click moves — only with a shot picked, when the
      // court shows it alone. Otherwise the room's own C (show the court).
      if (
        lower === "c" &&
        !e.shiftKey &&
        may("positions") &&
        latest.current.onLetGo
      ) {
        take();
        latest.current.onToggleTarget();
        return;
      }
      // A adds a shot after the selected one, ⇧A before it.
      if (lower === "a" && may("addShot")) {
        take();
        const live = liveShotsInOrder(point, ghosts);
        const at = live.findIndex((x) => x.id === shot.id);
        const after = e.shiftKey
          ? at > 0
            ? live[at - 1].id
            : ADD_SHOT_AT_START
          : shot.id;
        const id = s.addShot(point.id, after);
        if (id) latest.current.onSelectShot(id, undefined, { seek: false });
        return;
      }
      // Y answers the open point's question: a row the rail armed, else the
      // hint under the selected shot (or the first one).
      if (lower === ACCEPT_KEY.toLowerCase() && !e.shiftKey) {
        const row = acceptRowRef.current;
        if (row) {
          take();
          row();
          return;
        }
        const hint = acceptedHint(
          pointHints(point, s.marks, latest.current.names, {
            onPatchPoint: s.patchPoint,
            onPatchShot: s.patchShot,
            operations: latest.current.operations,
          }),
          point,
          shot.id,
        );
        const action = hint ? firstHintAction(hint) : null;
        if (action) {
          take();
          action.run();
        }
        return;
      }
      // ⌫ (or Delete) takes the selected stroke out of the rally, as in the
      // console; the next shot is picked so ⌫ can run on down a dead-ball run.
      if (
        (key === "Backspace" || key === "Delete") &&
        !e.shiftKey &&
        may("deleteShot")
      ) {
        take();
        const live = liveShotsInOrder(point, ghosts);
        const at = live.findIndex((x) => x.id === shot.id);
        const next = live[at + 1] ?? live[at - 1] ?? null;
        s.deleteShot(shot.id);
        if (next) latest.current.onSelectShot(next.id);
        return;
      }
      if (lower === "r" && may(e.shiftKey ? "resetPoint" : "resetShot")) {
        take();
        if (e.shiftKey) s.resetPoint(point.id);
        else s.resetShot(shot.id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <>
      <LabelShortcutsDialog
        open={sheetOpen}
        groups={shortcutGroups}
        onOpenChange={setSheetOpen}
      />
      <LabelBlackRail
        player1Name={match.player1.name}
        player2Name={match.player2.name}
        checked={session.checked}
        total={session.total}
        saveStatus={INITIAL_SAVE_STATUS}
        onUndo={session.undo}
        onRedo={session.redo}
        canUndo={session.canUndo}
        canRedo={session.canRedo}
        tone="dark"
        permissions={permissions}
        overflowOnBands
        scrollerRef={scrollerRef}
        affordance={null}
        onFollow={noop}
        points={session.rows as LabelPoint[]}
        scores={session.scores}
        adScoring={session.adScoring}
        fileOffset={fileOffset}
        names={names}
        marks={session.marks}
        expandedPointId={openPointId}
        onTogglePoint={onSelectPoint}
        editable
        selectedShotId={selectedShotId}
        onSelectShot={onSelectShot}
        onPatchPoint={session.patchPoint}
        onPatchShot={session.patchShot}
        operations={operations}
        acceptRowRef={acceptRowRef}
        slotStops={slotJumpStops}
        onShowShortcuts={() => setSheetOpen(true)}
        onCollapse={onCollapse}
        playingPointId={playingPointId}
        playingShotId={playingShotId}
        playingWindow={playingWindow}
        matchScore={matchScore}
        startScore={startScore}
        onSaveStartScore={session.setStartScore}
        onGoToPoint={onSelectPoint}
        onMoveGameBoundary={session.moveGameBoundary}
        errorCount={
          <ChromeTooltip label="Prototype: nothing is saved" side="bottom">
            {/* A span carries the tooltip: a disabled button fires no hover. */}
            <span className="inline-flex">
              <button
                type="button"
                disabled
                className="h-7 cursor-default rounded-[6px] bg-[#3B82F6] px-3 text-[12px] font-medium whitespace-nowrap text-white opacity-50"
              >
                Update stats{session.changed > 0 ? ` · ${session.changed}` : ""}
              </button>
            </span>
          </ChromeTooltip>
        }
        errorStrip={
          <CleanCompareStrip
            session={session}
            matchId={match.id}
            onGoToPoint={onSelectPoint}
          />
        }
      />
    </>
  );
}

function noop() {}

/**
 * The room's slot stops less those on a row the reviewer already called a
 * let or not a point: a game won early whose leftover is no point at all
 * asks nothing (the console still asks its labeller to move the row).
 */
function withoutAnswered<T extends { pointId: string }>(
  rows: readonly LabelPoint[],
  stops: readonly T[],
): T[] {
  const answered = new Set(
    rows.filter((p) => isNonPointEnding(p.ending)).map((p) => p.id),
  );
  return stops.filter((stop) => !answered.has(stop.pointId));
}

/**
 * What the room lets this reviewer change: the review preset
 * (`USER_REVIEW_ACTIONS`), or on a verified match forced / unforced alone.
 * Compare mode starts from the analysis, before anyone verified it, so it
 * always has the review preset.
 */
export function cleanPermissions(
  verified: boolean,
  compare = false,
): ReadonlySet<RailAction> {
  return verified && !compare ? VERIFIED_TAG_ACTIONS : USER_REVIEW_ACTIONS;
}
