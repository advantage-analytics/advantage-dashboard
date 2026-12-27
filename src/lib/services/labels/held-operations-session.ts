/**
 * The kept row operations, run (`held-operations.ts`): each is the very
 * service its own server action calls, with the same name on the Undo journal
 * and the same gate on its own rows. The arguments are the browser's word, so
 * every one goes in as `unknown` and the service reads it.
 */
import type { LabelWriteDependencies } from "./edit-session";
import {
  setLabelGameServer,
  setLabelGameServers,
  setLabelGameType,
} from "./game-operations-session";
import {
  combineLabelGames,
  cutLabelSet,
  foldLabelTiebreak,
  pullLabelGamePoints,
  shiftLabelGameOverflow,
  splitLabelGame,
} from "./game-shift-session";
import type { HeldOperationName } from "./held-operations";
import {
  addLabelShot,
  deleteLabelPoint,
  deleteLabelShot,
  moveLabelPoint,
  moveLabelPoints,
  removeLabelShotsAfter,
  restoreLabelPoint,
  restoreLabelShot,
  restoreLabelShots,
} from "./operations-session";
import {
  switchLabelPointPlayers,
  switchLabelPointsPlayers,
} from "./player-swap-session";
import { combineLabelPoints } from "./point-combine-session";
import { insertLabelPoint } from "./point-insert-session";
import { splitLabelPoint } from "./point-split-session";
import { resetLabelPointWhole, resetLabelShot } from "./reset-session";
import { updateLabelSessionFields } from "./session-fields-session";
import { restoreLabelSiteRemoval } from "./site-removal-session";
import { dismissLabelSuggestion } from "./suggestions-session";
import { setLabelPointsUnseen } from "./unseen-session";

interface HeldOperation {
  /** Its name on the Undo journal, as its own server action files it. */
  action: string | ((args: readonly unknown[]) => string);
  run: (
    args: readonly unknown[],
    deps: LabelWriteDependencies,
  ) => Promise<object>;
}

export const RUN_HELD: Record<HeldOperationName, HeldOperation> = {
  deleteShot: {
    action: "Delete shot",
    run: ([shotId, reason], deps) => deleteLabelShot(shotId, reason, deps),
  },
  restoreShot: {
    action: "Restore shot",
    run: ([shotId], deps) => restoreLabelShot(shotId, deps),
  },
  removeShotsAfter: {
    action: "Remove shots",
    run: ([shotId], deps) => removeLabelShotsAfter(shotId, deps),
  },
  restoreShots: {
    action: "Restore shots",
    run: ([shotIds], deps) => restoreLabelShots(shotIds, deps),
  },
  addShot: {
    action: "Add shot",
    run: ([pointId, afterShotId, filmTime, shotId], deps) =>
      addLabelShot(pointId, afterShotId, filmTime, shotId, deps),
  },
  deletePoint: {
    action: "Delete point",
    run: ([pointId], deps) => deleteLabelPoint(pointId, deps),
  },
  restorePoint: {
    action: "Restore point",
    run: ([pointId], deps) => restoreLabelPoint(pointId, deps),
  },
  movePoint: {
    action: "Move point",
    run: ([pointId, to, switchServer], deps) =>
      moveLabelPoint(pointId, to, switchServer, deps),
  },
  movePoints: {
    action: "Move game boundary",
    run: ([pointIds, to, switchServer, lock], deps) =>
      moveLabelPoints(pointIds, to, switchServer, lock ?? undefined, deps),
  },
  resetShot: {
    action: "Reset shot",
    run: ([shotId], deps) => resetLabelShot(shotId, deps),
  },
  resetPoint: {
    action: "Reset point",
    run: ([pointId, sessionId], deps) =>
      resetLabelPointWhole(pointId, sessionId, deps),
  },
  setGameServer: {
    action: "Set server",
    run: ([sessionId, game, server], deps) =>
      setLabelGameServer(sessionId, game, server, deps),
  },
  setGameServers: {
    action: "Put players right",
    run: ([sessionId, games], deps) =>
      setLabelGameServers(sessionId, games, deps),
  },
  setGameType: {
    action: "Set game type",
    run: ([sessionId, game, type], deps) =>
      setLabelGameType(sessionId, game, type, deps),
  },
  restoreSiteRemoval: {
    action: "Restore removed shot",
    run: ([shotId], deps) => restoreLabelSiteRemoval(shotId, deps),
  },
  dismissSuggestion: {
    action: "Dismiss suggestion",
    run: ([pointId, key], deps) => dismissLabelSuggestion(pointId, key, deps),
  },
  insertPoint: {
    action: "Add point",
    run: ([sessionId, anchorPointId, position, newId], deps) =>
      insertLabelPoint(sessionId, anchorPointId, position, deps, newId),
  },
  splitPoint: {
    action: "Split point",
    run: ([pointId, shotId, newId], deps) =>
      splitLabelPoint(pointId, shotId, deps, newId),
  },
  combinePoints: {
    action: "Combine points",
    run: ([pointId, direction, openingServe], deps) =>
      combineLabelPoints(pointId, direction, openingServe ?? undefined, deps),
  },
  switchPlayers: {
    action: "Switch players",
    run: ([pointId], deps) => switchLabelPointPlayers(pointId, deps),
  },
  switchPlayersByEnd: {
    action: "Switch players by court end",
    run: ([pointIds, onlyIfContradicts], deps) =>
      switchLabelPointsPlayers(pointIds, deps, onlyIfContradicts === true),
  },
  setPointsUnseen: {
    action: ([, , unseen]) => (unseen ? "Can't see" : "Bring shots back"),
    run: ([sessionId, pointIds, unseen], deps) =>
      setLabelPointsUnseen(sessionId, pointIds, unseen, deps),
  },
  shiftGameOverflow: {
    action: "Move points to next game",
    run: ([sessionId, fromPointId], deps) =>
      shiftLabelGameOverflow(sessionId, fromPointId, deps),
  },
  splitGame: {
    action: "Start a new game",
    run: ([sessionId, atPointId], deps) =>
      splitLabelGame(sessionId, atPointId, deps),
  },
  pullGamePoints: {
    action: "Pull points into game",
    run: ([sessionId, gameKey], deps) =>
      pullLabelGamePoints(sessionId, gameKey, deps),
  },
  combineGames: {
    action: "Combine games",
    run: ([sessionId, gameKey, direction], deps) =>
      combineLabelGames(sessionId, gameKey, direction, deps),
  },
  foldTiebreak: {
    action: "Fold tiebreak",
    run: ([sessionId, setNumber], deps) =>
      foldLabelTiebreak(sessionId, setNumber, deps),
  },
  cutSet: {
    action: "Start next set",
    run: ([sessionId, setNumber], deps) =>
      cutLabelSet(sessionId, setNumber, deps),
  },
  updateSessionFields: {
    action: "Edit score",
    run: ([sessionId, patch], deps) =>
      updateLabelSessionFields(sessionId, patch, deps),
  },
};

/** An operation's name on the Undo journal. */
export function actionOf(
  name: HeldOperationName,
  args: readonly unknown[],
): string {
  const { action } = RUN_HELD[name];
  return typeof action === "string" ? action : action(args);
}
