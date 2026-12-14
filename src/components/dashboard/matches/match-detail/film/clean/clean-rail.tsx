"use client";

import { useEffect, useMemo, useRef } from "react";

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
import { INITIAL_SAVE_STATUS } from "@/components/admin/labels/save-status";
import {
  errorKindKeyPatch,
  hasEarlierServe,
  isErrorKindKey,
  isNetKey,
  isStrokeKey,
  isUnforcedKey,
  netKeyPatch,
  strokeKeyChange,
} from "@/components/admin/labels/stroke-keys";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { openFlags, stepFlag } from "@/lib/services/labels/flag-nav";
import { drawsGhosts } from "@/lib/services/labels/marks-state";
import { switchedHitter } from "@/lib/services/labels/operations";
import {
  liveShotsInOrder,
  type LabelPoint,
  type MatchScore,
} from "@/lib/services/labels/session";

import { CleanCompareStrip } from "./clean-compare-strip";
import type { CleanSession } from "./use-clean-session";

/**
 * Clean match (prototype): the film room's drawer in clean mode IS the label
 * console's rail (`LabelBlackRail`, dark tone) — its rows, wells, chips,
 * game bands, flag summary, motion and checks — driven by an in-browser
 * session (`useCleanSession`) instead of the console's server actions, with
 * `permissions` (`cleanPermissions`) limiting what a reviewer may change.
 *
 * The console's keys come with it, read only while the room is cleaning:
 * F B V O S and 1–4 on the selected stroke, H its hitter, N into the net,
 * E / U forced or unforced, C hit or landing on the court, R / ⇧R reset,
 * ⌘↩ check the point, ] [ and ' ; step the flags, ⌘Z / ⌘⇧Z undo and redo.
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
    shiftGameOverflow,
  } = session;
  const operations = useMemo<LabelRowOperations>(() => {
    // What `cleanPermissions` never allows a reviewer stays a no-op, for
    // the type.
    const none = () => {};
    return {
      onAskDeleteShot: none,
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
      onDismissSuggestion: none,
      onInsertPoint: none,
      onShiftGameOverflow: shiftGameOverflow,
      onSplitPoint: splitPoint,
      onCombinePoints: none,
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
    shiftGameOverflow,
    onSelectShot,
  ]);

  // The console's keys, ahead of the room's own (capture), only for what the
  // console means by them; anything else falls through to the film.
  const latest = useRef({
    session,
    openPointId,
    selectedShotId,
    onSelectPoint,
    onToggleTarget,
    permissions,
  });
  useEffect(() => {
    latest.current = {
      session,
      openPointId,
      selectedShotId,
      onSelectPoint,
      onToggleTarget,
      permissions,
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (
        target?.closest?.(
          "input, select, textarea, [contenteditable='true'], [role='dialog'], [role='menu']",
        )
      ) {
        return;
      }
      const {
        session: s,
        openPointId: openId,
        selectedShotId: shotId,
      } = latest.current;
      const take = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const key = e.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;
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
        s.setChecked(point.id, !point.checkedAt);
        return;
      }
      if (key === "]" || key === "[" || key === "'" || key === ";") {
        if (e.metaKey || e.ctrlKey) return;
        const data = key === "'" || key === ";";
        const flags = openFlags(s.rows, s.marks).filter((f) => f.data === data);
        const next = stepFlag(
          flags,
          s.rows,
          openId,
          key === "]" || key === "'" ? 1 : -1,
        );
        take();
        if (next) latest.current.onSelectPoint(next.pointId);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const shot = point?.shots.find((x) => x.id === shotId) ?? null;
      if (!point || !shot) return;
      const ghosts = drawsGhosts(s.marks);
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
      if (lower === "c" && !e.shiftKey && may("positions")) {
        take();
        latest.current.onToggleTarget();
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
      playingPointId={playingPointId}
      playingShotId={playingShotId}
      playingWindow={playingWindow}
      matchScore={matchScore}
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
  );
}

function noop() {}

/**
 * Compare mode (admins, against an analyst): the review preset plus what an
 * analyst re-types — hitter, stroke, spin, the court positions and a point's
 * players — so the run can match the analyst's labels field for field.
 */
const COMPARE_ACTIONS: ReadonlySet<RailAction> = new Set<RailAction>([
  ...USER_REVIEW_ACTIONS,
  "hitter",
  "stroke",
  "spin",
  "positions",
  "switchPlayers",
]);

/**
 * What the room lets this reviewer change: the review preset (calls, forced /
 * unforced, splitting a point, adding a shot, moving a game's end, resets);
 * on a verified match forced / unforced alone; in compare mode, which starts
 * from the analysis before anyone verified it, the compare preset.
 */
export function cleanPermissions(
  verified: boolean,
  compare = false,
): ReadonlySet<RailAction> {
  if (compare) return COMPARE_ACTIONS;
  return verified ? VERIFIED_TAG_ACTIONS : USER_REVIEW_ACTIONS;
}
