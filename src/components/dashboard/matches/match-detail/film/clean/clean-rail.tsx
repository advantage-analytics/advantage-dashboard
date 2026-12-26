"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { canSplitAtShot } from "@/lib/services/labels/point-split";

import {
  acceptedHint,
  firstHintAction,
  pointHints,
  volleyKeyAction,
} from "@/components/admin/labels/label-black-mark";
import {
  ACCEPT_KEY,
  REFUSE_KEY,
} from "@/components/admin/labels/label-black-parts";
import { strokeChangePatch } from "@/components/admin/labels/label-black-shot-row";
import {
  placementLabel,
  sideNames,
} from "@/components/admin/labels/label-format";
import {
  allows,
  USER_REVIEW_ACTIONS,
  type LabelRowOperations,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import { isShortcutSheetKey } from "@/components/admin/labels/label-shortcuts";
import { LabelShortcutsDialog } from "@/components/admin/labels/label-shortcuts-dialog";
import {
  hasEarlierServe,
  isLetKey,
  isStrokeKey,
  letKeyPatch,
  strokeKeyChange,
} from "@/components/admin/labels/stroke-keys";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  consoleSlotStops,
  openFlags,
  scoreStop,
  stepFlag,
  type FlagStop,
} from "@/lib/services/labels/flag-nav";
import { sessionScoreMismatch } from "@/lib/services/labels/set-scores";
import { drawsGhosts } from "@/lib/services/labels/marks-state";
import { shotToLandOn, type EditPlace } from "@/lib/services/labels/undo-diff";
import {
  nextLiveStroke,
  withFilledLanding,
} from "@/lib/services/labels/volley-link";
import {
  ADD_SHOT_AT_START,
  switchedHitter,
} from "@/lib/services/labels/operations";
import {
  isNonPointEnding,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type MatchScore,
} from "@/lib/services/labels/session";

import { CleanCheckStrip } from "./clean-check-strip";
import { CleanCompareStrip, useStartCompare } from "./clean-compare-strip";
import type { PointListTools } from "../point-list";
import {
  cleanHints,
  CleanListContext,
  useCleanTools,
} from "./clean-point-list";
import {
  directionOptions,
  directionPatch,
  serveSideByOrder,
} from "./clean-direction";
import { serveHitterPatch } from "./clean-edits";
import { cleaningExport, downloadCleaning } from "./clean-export";
import type { CleanGuide } from "./clean-flags";
import { cleanShortcutGroups } from "./clean-shortcuts";
import { nextCall } from "./next-call";
import type { CleanSession } from "./use-clean-session";

/**
 * The session, with Undo and Redo that also go to the shot the edit was made
 * on: ⌘↩ moves on to the next, so what an undo gave back was off the screen.
 * An edit of no shot (a check, a server) goes to its point; on that one
 * already, the film stays where it is.
 */
function useUndoInPlace(
  session: CleanSession,
  openPointId: string | null,
  selectedShotId: string | null,
  onGoToPoint: (pointId: string) => void,
  onSelectShot: (shotId: string) => void,
  onChecked: (pointId: string, checked: boolean) => void,
): CleanSession {
  const { undo, redo, undoAt, redoAt, rows, setOpen } = session;
  const goingTo = useRef<{
    place: EditPlace | null;
    was: readonly LabelPoint[];
  } | null>(null);
  useEffect(() => {
    setOpen(openPointId, selectedShotId);
  }, [setOpen, openPointId, selectedShotId]);
  // Once the rows are the ones before the edit: a point it had taken out is
  // only then back in the list.
  useEffect(() => {
    const to = goingTo.current;
    goingTo.current = null;
    const id = to?.place?.pointId;
    const point = rows.find((p) => p.id === id);
    if (!to || !point || point.status === "deleted") return;
    if (point.id !== openPointId) onGoToPoint(point.id);
    // Folded as it was ticked: open again, still to check.
    else if (point.checkedAt === null) onChecked(point.id, false);
    const was = to.was.find((p) => p.id === id);
    const shotId = shotToLandOn(was, point, to.place?.shotId);
    if (shotId !== null) onSelectShot(shotId);
    // Only new rows: the film moving on is not an undo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  return useMemo(
    () => ({
      ...session,
      undo: () => {
        goingTo.current = { place: undoAt, was: rows };
        undo();
      },
      redo: () => {
        goingTo.current = { place: redoAt, was: rows };
        redo();
      },
    }),
    [session, undo, redo, undoAt, redoAt, rows],
  );
}

/**
 * Clean match (prototype), around the film room's drawer in both states: the
 * drawer's one list gets its cleaning tools from here (`useCleanTools`) and
 * turns them on with `on`. The label console's session, checks and keys are
 * underneath, driven by an in-browser session (`useCleanSession`) instead of
 * the console's server actions, with `permissions` (`cleanPermissions`)
 * limiting what a reviewer may change.
 *
 * The console's keys come with it, read only while the room is cleaning
 * (the sheet, ⌘ / or ?, lists them: `cleanShortcutGroups`): F B V O S and
 * 1–4 on the selected stroke, H its hitter, C its call, D its direction, L a
 * let, T hit or landing on the court, ⌫ delete the shot,
 * Y yes and N no to a question, R / ⇧R reset, ↑ ↓ the shots, esc let go, ⌘↩ check the point,
 * ] [ and ' ; step the flags, ⌘Z / ⌘⇧Z undo and
 * redo.
 */
export function CleanRail({
  on,
  keys,
  session: given,
  openPointId,
  playingPointId,
  playingShotId,
  selectedShotId,
  guide,
  matchScore = null,
  onCheckedOn,
  onSelectPoint,
  onGoToPoint,
  onSelectShot,
  onChecked,
  onToggleTarget,
  onLetGo,
  onUndoSave,
  ballEnds,
  children,
}: {
  /** Cleaning. Off, the list is the one watched, and no key is taken. */
  on: boolean;
  /** The list is on screen: its keys are read only then. */
  keys: boolean;
  session: CleanSession;
  openPointId: string | null;
  playingPointId: string | null;
  playingShotId: string | null;
  selectedShotId: string | null;
  /** What is left to check (`cleanGuide`); null where nothing may change. */
  guide: CleanGuide | null;
  /** The score entered on the match; only ever read. */
  matchScore?: MatchScore | null;
  /** ⌘↩ checked this point: go on to the next. */
  onCheckedOn: (pointId: string) => void;
  onSelectPoint: (pointId: string) => void;
  /** As `onSelectPoint`, and a filter that hides the point gives way. */
  onGoToPoint: (pointId: string) => void;
  onSelectShot: (
    shotId: string,
    target?: "contact" | "landing",
    options?: { seek?: boolean },
  ) => void;
  /** A point was checked or unchecked, by its tick or ⌘↩. */
  onChecked: (pointId: string, checked: boolean) => void;
  /** C: the court's clicks move the hit, or the landing. */
  onToggleTarget: () => void;
  /**
   * Esc: let go of the shot picked in the list and play its point from the
   * start. Null while no shot is picked (the film's own shot is followed).
   */
  onLetGo: (() => void) | null;
  /** Take back the last check; absent with none to take back. */
  onUndoSave?: () => void;
  /** Where each shot's ball was last tracked (`ballEndsByShot`). */
  ballEnds?: ReadonlyMap<string, { x: number; y: number }>;
  /** The room's drawer, in both states: its list takes the tools. */
  children: (tools: PointListTools) => React.ReactNode;
}) {
  const session = useUndoInPlace(
    given,
    openPointId,
    selectedShotId,
    onGoToPoint,
    onSelectShot,
    onChecked,
  );
  const { match } = useMatchData();
  const verified = Boolean(match.verification) && session.compare === null;
  const permissions = cleanPermissions(verified);
  const compare = useStartCompare(session, match.id);
  const names = useMemo(
    () => sideNames(match.player1.name, match.player2.name),
    [match.player1.name, match.player2.name],
  );
  const {
    setChecked,
    answerLastShot,
    resetShot,
    resetPoint,
    switchPlayers,
    splitPoint,
    addShot,
    deleteShot,
    restoreShot,
    shiftGameOverflow,
    combinePoints,
    dismissSuggestion,
  } = session;
  // Read by the two below, which must not change as the film moves on: every
  // row of the list holds one of them.
  const placeRef = useRef({ openPointId, onCheckedOn });
  useEffect(() => {
    placeRef.current = { openPointId, onCheckedOn };
  });
  /**
   * A point's tick. Refused for want of an ending, the point opens on the
   * question that settles it, still to check; true when it took.
   */
  const checkPoint = useCallback(
    (pointId: string, checked: boolean): boolean => {
      const done = setChecked(pointId, checked);
      onChecked(pointId, checked && done);
      if (!done && placeRef.current.openPointId !== pointId) {
        onSelectPoint(pointId);
      }
      return done;
    },
    [setChecked, onChecked, onSelectPoint],
  );
  // ⌘↩ asked instead of ticking: the answer goes on to the next point, as the
  // tick would have.
  const goOnRef = useRef<string | null>(null);
  const answerPoint = useCallback(
    (...answer: Parameters<CleanSession["answerLastShot"]>) => {
      const [pointId] = answer;
      const goesOn = goOnRef.current === pointId;
      goOnRef.current = null;
      if (!answerLastShot(...answer)) return;
      onChecked(pointId, true);
      if (goesOn) placeRef.current.onCheckedOn(pointId);
    },
    [answerLastShot, onChecked],
  );
  const operations = useMemo<LabelRowOperations>(() => {
    // What `cleanPermissions` never allows a reviewer stays a no-op, for
    // the type.
    const none = () => {};
    return {
      // No confirm, as for a stroke the console's labeller added: the room
      // saves nothing, and Undo is one key away.
      onAskDeleteShot: (shotId) => deleteShot(shotId),
      onAskDeletePoint: none,
      onRestoreShot: restoreShot,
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
      onSetChecked: checkPoint,
      onAskResetShot: (shotId) => resetShot(shotId),
      onAskResetPoint: resetPoint,
      onSwitchPlayers: switchPlayers,
    };
  }, [
    checkPoint,
    resetShot,
    resetPoint,
    switchPlayers,
    splitPoint,
    addShot,
    deleteShot,
    restoreShot,
    shiftGameOverflow,
    combinePoints,
    dismissSuggestion,
    onSelectShot,
  ]);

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
    onGoToPoint,
    onSelectShot,
    onToggleTarget,
    onLetGo,
    permissions,
    operations,
    names,
    guide,
    onCheckedOn,
    checkPoint,
    answerPoint,
    verified,
  });
  useEffect(() => {
    latest.current = {
      session,
      openPointId,
      playingPointId,
      selectedShotId,
      onGoToPoint,
      onSelectShot,
      onToggleTarget,
      onLetGo,
      permissions,
      operations,
      names,
      guide,
      onCheckedOn,
      checkPoint,
      answerPoint,
      verified,
    };
  });
  const strip = useMemo(
    () => (
      <>
        <CleanCompareStrip
          session={session}
          message={compare.message}
          onGoToPoint={onSelectPoint}
        />
        <CleanCheckStrip
          session={session}
          names={names}
          onGoToPoint={onSelectPoint}
        />
      </>
    ),
    [session, names, compare.message, onSelectPoint],
  );
  const onShowShortcuts = useCallback(() => setSheetOpen(true), []);
  const onExport = useCallback(
    () =>
      downloadCleaning(
        cleaningExport(latest.current.session, {
          id: match.id,
          p1: match.player1.name,
          p2: match.player2.name,
        }),
      ),
    [match.id, match.player1.name, match.player2.name],
  );
  const { tools, context } = useCleanTools({
    on,
    session,
    names,
    permissions,
    operations,
    verified,
    pickedShotId: onLetGo ? selectedShotId : null,
    playingShotId,
    guide,
    onSelectPoint,
    onSelectShot,
    onAnswerLastShot: answerPoint,
    onFold: onChecked,
    onShowShortcuts,
    onCompare: compare.start,
    onExport,
    onUndoSave,
    ballEnds,
    strip,
    matchScore,
  });
  const ballEndsRef = useRef(ballEnds);
  useEffect(() => {
    ballEndsRef.current = ballEnds;
  }, [ballEnds]);
  const handsRef = useRef(context.hands);
  useEffect(() => {
    handsRef.current = context.hands;
  }, [context.hands]);
  useEffect(() => {
    if (!on || !keys) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      const owner = target?.closest?.(
        "input, select, textarea, [contenteditable='true'], [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']",
      );
      // The room is a dialog too: a control focused in the list (the trigger
      // a menu closed back to) is the room's, and the keys still run.
      if (owner && !owner.querySelector("[data-clean-bar=cleaning]")) return;
      // Enter presses the control it is on.
      if (
        e.key === "Enter" &&
        !e.metaKey &&
        !e.ctrlKey &&
        target?.closest?.("button")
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
        // A verified match's ticks are Advantage's.
        if (!e.repeat && !latest.current.verified) {
          const checks = !point.checkedAt;
          // Worked out first: the rows below are still the ones before it.
          const { checkPoint: check, onCheckedOn: goOn } = latest.current;
          const done = check(point.id, checks);
          goOnRef.current = done ? null : point.id;
          if (checks && done) goOn(point.id);
        }
        return;
      }
      // ] and [ walk what is left to check, the bar's own list.
      if (key === "]" || key === "[") {
        if (e.metaKey || e.ctrlKey) return;
        const direction = key === "]" ? 1 : -1;
        const flags: readonly FlagStop[] = latest.current.guide?.walk ?? [];
        take();
        const next = stepFlag(flags, s.rows, openId, direction);
        if (next) latest.current.onGoToPoint(next.pointId);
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
      if (!point) return;
      // Y answers the open point's question: a row the rail armed, else the
      // hint under the selected shot, or the first one with none selected:
      // a flagged point is reached before any shot of it is. N is that hint's No.
      // F and B answer "Volley?" with its shot, or none, picked.
      const refuses = lower === REFUSE_KEY.toLowerCase();
      const accepts = lower === ACCEPT_KEY.toLowerCase();
      const sides = lower === "f" || lower === "b";
      if ((accepts || refuses || sides) && !e.shiftKey) {
        const row = acceptRowRef.current;
        if (row && accepts) {
          take();
          row();
          return;
        }
        // The shot the list has picked, not the one the film is on: the row
        // that wears the keys is the one they answer.
        const picked = latest.current.onLetGo ? shotId : null;
        const hint = acceptedHint(
          cleanHints(point, s.marks, latest.current.names, {
            onPatchPoint: s.patchPoint,
            onPatchShot: s.patchShot,
            onEndPointAt: s.endPointAt,
            calls: s.calls,
            onCallShot: s.callShot,
            onSettlePoint: s.settlePoint,
            onAnswerLastShot: latest.current.answerPoint,
            operations: latest.current.operations,
          }),
          point,
          picked,
        );
        if (refuses) {
          if (!hint?.dismissKey) return;
          take();
          s.dismissSuggestion(point.id, hint.dismissKey);
          return;
        }
        const action = sides
          ? allows({ permissions: latest.current.permissions }, "stroke")
            ? volleyKeyAction(hint, lower, picked)
            : null
          : hint && firstHintAction(hint);
        if (action) {
          take();
          action.run();
          return;
        }
        // F and B are the shot's own stroke keys everywhere else.
        if (!sides) return;
      }
      if (!shot) return;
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
              ? {
                  ...strokeChangePatch(shot, change.stroke),
                  ...serveHitterPatch(change.stroke, shot.hitter, point.server),
                }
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
      // L is a let on a serve, as in the console; ⇧L stays the film's Loop.
      if (isLetKey(key) && !e.shiftKey && may("result")) {
        const patch = letKeyPatch(shot, false);
        take();
        if (patch) s.callShot(shot.id, patch);
        return;
      }
      // C: the shot's call, in to out to net and round again.
      if (lower === "c" && !e.shiftKey && may("result")) {
        take();
        s.callShot(shot.id, {
          result: nextCall(shot.result),
          result_called: true,
        });
        return;
      }
      // D: its direction, the next one across the court. ⇧D stays Skip dead
      // time, and so does D with no shot in hand.
      if (lower === "d" && !e.shiftKey && may("positions")) {
        const hands = handsRef.current;
        // A shot with nowhere it was hit still takes one (`assumedHit`).
        const guess = {
          pointShots: point.shots,
          ballEnds: ballEndsRef.current,
          serveSide: serveSideByOrder(s.rows, point.id),
          hitterFar: s.hitterFar(shot.id),
        };
        const read = withFilledLanding(
          shot,
          nextLiveStroke(point, shot.id, ghosts),
        );
        const ways = directionOptions(read, hands, guess);
        const now = ways.indexOf(placementLabel(read, hands) ?? "");
        const way = ways[(now + 1) % ways.length];
        const patch = way ? directionPatch(read, way, hands, guess) : null;
        take();
        if (patch) s.patchShot(shot.id, patch);
        return;
      }
      // X cuts the point at the picked shot: it and those after it become
      // the next point, as the tray's Split here does.
      if (lower === "x" && !e.shiftKey && may("splitPoint")) {
        if (!canSplitAtShot(point, shot.id)) return;
        take();
        s.splitPoint(point.id, shot.id);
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
      // R puts the shot back as the analysis read it. A whole point is the
      // point menu's Reset point.
      if (lower === "r" && !e.shiftKey && may("resetShot")) {
        take();
        s.resetShot(shot.id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on, keys]);

  return (
    <CleanListContext value={context}>
      <LabelShortcutsDialog
        dark
        open={sheetOpen}
        groups={shortcutGroups}
        description="These ten do most of the checking. Shot keys act on the shot you picked."
        onOpenChange={setSheetOpen}
      />
      {children(tools)}
    </CleanListContext>
  );
}

const NOTHING: ReadonlySet<RailAction> = new Set();

/**
 * What the room lets this reviewer change: the review preset
 * (`USER_REVIEW_ACTIONS`), or on a verified match nothing.
 * Compare mode starts from the analysis, before anyone verified it, so it
 * always has the review preset.
 */
export function cleanPermissions(
  verified: boolean,
  compare = false,
): ReadonlySet<RailAction> {
  return verified && !compare ? NOTHING : USER_REVIEW_ACTIONS;
}
