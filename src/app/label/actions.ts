"use server";

/**
 * The labeller console's server actions (`/label/[sessionId]`): every row and
 * session write the console makes, minus the two that are an admin's alone —
 * Mark complete and Reopen — plus the labeller's submit, which publishes the
 * session (submit-session.ts). Each is the same
 * T3-gated service the admin page's actions call (`requireLabelActor` /
 * `requireLabelActorFor` inside the service), so a caller the session is not
 * assigned to, or one whose session is submitted or complete, is refused with
 * the service's own sentence (`ACTOR_REQUIRED`, `SUBMITTED`, …) and nothing is
 * written.
 *
 * A twin of `admin/labels/actions.ts` on purpose rather than a re-export:
 * nothing under `/label` imports from `src/app/admin/`, so a labeller's
 * bundle and action ids never name an admin module. Keep the two lists in
 * step when a console write is added; the console only shows what it is
 * handed, so an action left out here is simply absent for the labeller.
 */

import { revalidatePath } from "next/cache";
import {
  editLabelPoint,
  editLabelShot,
  editLabelShots,
  type LabelPointEditResult,
  type LabelShotEditResult,
} from "@/lib/services/labels/edit-session";
import {
  addLabelShot,
  deleteLabelPoint,
  deleteLabelShot,
  markLabelPointChecked,
  moveLabelPoint,
  moveLabelPoints,
  removeLabelShotsAfter,
  restoreLabelPoint,
  restoreLabelShot,
  restoreLabelShots,
  unmarkLabelPointChecked,
  type LabelAddShotResult,
  type LabelCheckedResult,
  type LabelMovePointResult,
  type LabelMovePointsResult,
  type LabelPointStatusResult,
  type LabelShotStatusResult,
  type LabelShotsRemoveResult,
  type LabelShotsRestoreResult,
} from "@/lib/services/labels/operations-session";
import {
  resetLabelPointWhole,
  resetLabelShot,
  type LabelPointWholeResetResult,
} from "@/lib/services/labels/reset-session";
import {
  setLabelGameServer,
  setLabelGameServers,
  setLabelGameType,
  type LabelGameServersResult,
  type LabelGameWriteResult,
} from "@/lib/services/labels/game-operations-session";
import {
  restoreLabelSiteRemoval,
  type LabelSiteRemovalRestoreResult,
} from "@/lib/services/labels/site-removal-session";
import {
  dismissLabelSuggestion,
  type LabelDismissSuggestionResult,
} from "@/lib/services/labels/suggestions-session";
import type { InsertPosition } from "@/lib/services/labels/point-insert";
import type { GameBoundaryLock } from "@/lib/services/labels/game-boundary";
import {
  insertLabelPoint,
  type LabelInsertPointResult,
} from "@/lib/services/labels/point-insert-session";
import {
  combineLabelGames,
  cutLabelSet,
  foldLabelTiebreak,
  pullLabelGamePoints,
  shiftLabelGameOverflow,
  splitLabelGame,
  type LabelGameShiftResult,
} from "@/lib/services/labels/game-shift-session";
import {
  splitLabelPoint,
  type LabelSplitPointResult,
} from "@/lib/services/labels/point-split-session";
import type {
  CombineDirection,
  OpeningServeCall,
} from "@/lib/services/labels/point-combine";
import {
  combineLabelPoints,
  type LabelCombinePointsResult,
} from "@/lib/services/labels/point-combine-session";
import {
  switchLabelPointPlayers,
  switchLabelPointsPlayers,
  type LabelPlayerSwitchResult,
  type LabelPlayersSwitchResult,
} from "@/lib/services/labels/player-swap-session";
import type { LabelSessionFieldsPatch } from "@/lib/services/labels/session-fields";
import {
  updateLabelSessionFields,
  type LabelSessionFieldsResult,
} from "@/lib/services/labels/session-fields-session";
import type { LabelSessionStatusResult } from "@/lib/services/labels/session-status-session";
import { submitLabelSession } from "@/lib/services/labels/submit-session";
import {
  redoLabelOp,
  undoLabelOp,
  type LabelRedoResult,
  type LabelUndoResult,
} from "@/lib/services/labels/undo-session";
import {
  setLabelPointsUnseen,
  type LabelUnseenResult,
} from "@/lib/services/labels/unseen-session";
import {
  addMissingShots,
  type LabelAddMissingShotsResult,
  type MissingShotAdd,
} from "@/lib/services/labels/add-missing-shots";
import {
  recordLabelOpenCounts,
  type LabelOpenCounts,
  type LabelOpenCountsResult,
} from "@/lib/services/labels/open-counts-session";
import {
  recordLabelConsoleBeat,
  type LabelConsoleBeatResult,
} from "@/lib/services/labels/console-beat-session";
import {
  claimLabelMatch,
  type ClaimLabelMatchResult,
} from "@/lib/services/labels/claim-session";
import { labellerShotPatchError } from "@/lib/services/labels/edit";
import {
  readLabelPlayersSwitched,
  saveLabelUploadEdits,
  switchLabelSessionPlayers,
  type LabelUploadWriteResult,
} from "@/lib/services/labels/upload-edits-session";
import {
  saveHeldLabelWrites,
  type HeldWritesAnswer,
} from "@/lib/services/labels/held-writes-session";
import type { HeldWrite } from "@/lib/services/labels/held-writes";
import { newestLabelOp } from "@/lib/services/labels/joined-op";
import { targetId, targetIds } from "@/lib/services/labels/label-actor";
import { withLabelOp } from "@/lib/supabase/op-context";
import type { LabelGame } from "@/lib/services/labels/operations";
import type { LabelGameType, LabelSide } from "@/lib/services/labels/session";

/**
 * Autosave one edit to a label shot — `hitter`, `stroke`, `result`, `spin`,
 * a `contact_*` or `landing_*` pair, `video_time`, `unclear` or
 * `result_called` (whether the result is the labeller's own call), and nothing
 * else: shot kinds (`tags`) are an admin's, refused here before anything is
 * read (`labellerShotPatchError`). Returns the status the shot now has, or
 * why nothing was written.
 */
export async function updateLabelShot(
  shotId: string,
  patch: Record<string, unknown>,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelShotEditResult> {
  const refused = labellerShotPatchError(patch);
  if (refused) return { error: refused };
  return withLabelOp(
    "Edit shot",
    () => editLabelShot(shotId, patch),
    await newestLabelOp(joins, { shotId: targetId(shotId) }),
  );
}

/**
 * A click's linked writes (volley-link.ts), in order and as one undo step. The
 * first to fail stops the rest, so a follower never moves without its edit.
 */
export async function updateLabelShots(
  writes: { shotId: string; patch: Record<string, unknown> }[],
): Promise<LabelShotEditResult[]> {
  // One refused write refuses them all: the batch is one undo step.
  const refused = writes
    .map((write) => labellerShotPatchError(write.patch))
    .find((error) => error !== null);
  if (refused) return writes.map(() => ({ error: refused }));
  return withLabelOp("Edit shot", () => editLabelShots(writes));
}

/**
 * Autosave one edit to a label point — `winner`, `ending`, `ended_by`,
 * `serve_side` or `note`, and nothing else.
 */
export async function updateLabelPoint(
  pointId: string,
  patch: Record<string, unknown>,
): Promise<LabelPointEditResult> {
  return withLabelOp("Edit point", () => editLabelPoint(pointId, patch));
}

/**
 * The console's held saves (held-writes.ts): the edits of the last minutes
 * in one request, each its own undo step, in the order they were made.
 * An admin's fields are refused here as they are one at a time.
 */
export async function saveHeldLabelWritesAction(
  writes: HeldWrite[],
  sessionId: string,
  whole = false,
): Promise<HeldWritesAnswer> {
  return saveHeldLabelWrites(writes, { labeller: true, sessionId, whole });
}

/**
 * Delete a label shot: a tombstone with `reason` (one of the migration's
 * `delete_reason` values), never a removed row. Undo is `restoreLabelShotAction`.
 */
export async function deleteLabelShotAction(
  shotId: string,
  reason: string,
): Promise<LabelShotStatusResult> {
  return withLabelOp("Delete shot", () => deleteLabelShot(shotId, reason));
}

/** Undo a shot's delete: the status it had before comes back. */
export async function restoreLabelShotAction(
  shotId: string,
): Promise<LabelShotStatusResult> {
  return withLabelOp("Restore shot", () => restoreLabelShot(shotId));
}

/**
 * Remove every live shot after `shotId` in its point as hit after the point
 * ended (`dead_ball_after_point`): one tombstone each, never a removed row,
 * and the point's ending settled in the same call. Undo is
 * `restoreLabelShotsAction` with the ids it answers.
 */
export async function removeLabelShotsAfterAction(
  shotId: string,
): Promise<LabelShotsRemoveResult> {
  return withLabelOp("Remove shots", () => removeLabelShotsAfter(shotId));
}

/** Undo a batched removal: each tombstone's status before it comes back. */
export async function restoreLabelShotsAction(
  shotIds: string[],
): Promise<LabelShotsRestoreResult> {
  return withLabelOp("Restore shots", () => restoreLabelShots(shotIds));
}

/**
 * Add a stroke the vendor missed, after `afterShotId` (null: at the end of
 * the rally; `ADD_SHOT_AT_START`: first, timed at `filmTime` when the rally
 * has no time of its own). `shotId` is the id the console gave the row it
 * drew. Returns the new row.
 */
export async function addLabelShotAction(
  pointId: string,
  afterShotId: string | null,
  filmTime: number | null = null,
  shotId: string | null = null,
): Promise<LabelAddShotResult> {
  return withLabelOp("Add shot", () =>
    addLabelShot(pointId, afterShotId, filmTime, shotId),
  );
}

/** Delete a label point: a tombstone, never a removed row. */
export async function deleteLabelPointAction(
  pointId: string,
): Promise<LabelPointStatusResult> {
  return withLabelOp("Delete point", () => deleteLabelPoint(pointId));
}

/** Undo a point's delete. */
export async function restoreLabelPointAction(
  pointId: string,
): Promise<LabelPointStatusResult> {
  return withLabelOp("Restore point", () => restoreLabelPoint(pointId));
}

/**
 * Move a point into another game. Refused when someone else serves that game
 * unless `switchServer` — the console's confirmed "switch players?".
 */
export async function moveLabelPointAction(
  pointId: string,
  to: LabelGame,
  switchServer: boolean,
): Promise<LabelMovePointResult> {
  return withLabelOp("Move point", () =>
    moveLabelPoint(pointId, to, switchServer),
  );
}

/**
 * The points a dragged game header passed, into the game beside it, in one
 * write (`moveLabelPoints`); one undo step.
 */
export async function moveLabelPointsAction(
  pointIds: string[],
  to: LabelGame,
  switchServer: boolean,
  lock?: GameBoundaryLock,
): Promise<LabelMovePointsResult> {
  return withLabelOp("Move game boundary", () =>
    moveLabelPoints(pointIds, to, switchServer, lock),
  );
}

/**
 * Set who serves game `game` of the session: every live point of the game
 * gets `server` — in a tiebreak, `server` serves point 1 and the rest follow
 * the 1-2-2 rotation. Returns each point as it now stands.
 */
export async function setLabelGameServerAction(
  sessionId: string,
  game: LabelGame,
  server: LabelSide,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelGameWriteResult> {
  return withLabelOp(
    "Set server",
    () => setLabelGameServer(sessionId, game, server),
    await newestLabelOp(joins, { sessionId: targetId(sessionId) }),
  );
}

/**
 * The console's own fix (game-end-fix.ts): each named game given its server,
 * the players switched where a serve contradicts it, as one Undo step.
 */
export async function setLabelGameServersAction(
  sessionId: string,
  games: { game: LabelGame; server: LabelSide }[],
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelGameServersResult> {
  return withLabelOp(
    "Put players right",
    () => setLabelGameServers(sessionId, games),
    await newestLabelOp(joins, { sessionId: targetId(sessionId) }),
  );
}

/**
 * Make game `game` of the session a `type` (game, tiebreak or match
 * tiebreak), re-rotating its servers from the game's current first server.
 * Returns each point as it now stands.
 */
export async function setLabelGameTypeAction(
  sessionId: string,
  game: LabelGame,
  type: LabelGameType,
): Promise<LabelGameWriteResult> {
  return withLabelOp("Set game type", () =>
    setLabelGameType(sessionId, game, type),
  );
}

/** Mark a point checked (`checked_at` = now) or, with `checked` false, clear it. */
export async function setLabelPointCheckedAction(
  pointId: string,
  checked: boolean,
): Promise<LabelCheckedResult> {
  return checked
    ? withLabelOp("Check point", () => markLabelPointChecked(pointId))
    : withLabelOp("Uncheck point", () => unmarkLabelPointChecked(pointId));
}

/**
 * Reset an edited shot to the values it was seeded with (status back to
 * `kept`). Refused for an added or deleted shot, or one with no stored seed.
 * Its unclear marks stay as they are.
 */
export async function resetLabelShotAction(
  shotId: string,
): Promise<LabelShotStatusResult> {
  return withLabelOp("Reset shot", () => resetLabelShot(shotId));
}

/**
 * Reset the whole point to what the vendor gave (reset.ts `pointResetScope`):
 * its own fields — set, game, server, serve side, won by, ending, ended by —
 * every edited shot, the shots the labeller deleted brought back and the ones
 * they added deleted again, as one Undo step. Its note and checked mark stay
 * as they are. Answers the point read back whole, refused part-way or not.
 */
export async function resetLabelPointAction(
  pointId: string,
  sessionId: string,
): Promise<LabelPointWholeResetResult> {
  return withLabelOp("Reset point", () =>
    resetLabelPointWhole(pointId, sessionId),
  );
}

/**
 * Put a stroke the SITE removed (`site_removal`, board 08m's ghost) back into
 * the rally: `site_removal_restored_at` = now, and nothing else. Refused on a
 * complete session, on one labelled without marks, and on anything that is
 * not an unrestored ghost.
 */
export async function restoreLabelSiteRemovalAction(
  shotId: string,
): Promise<LabelSiteRemovalRestoreResult> {
  return withLabelOp("Restore removed shot", () =>
    restoreLabelSiteRemoval(shotId),
  );
}

/**
 * Dismiss a suggestion the marks made on a point — a stroke probably missing
 * (`missing_shot:<vendor stroke id>`) or a point (`missing_point`): the key
 * is appended to `label_points.dismissed`, and nothing else is written.
 * Refused on a complete session, on one labelled without marks, on a key of
 * any other shape and on one already dismissed.
 */
export async function dismissLabelSuggestionAction(
  pointId: string,
  key: string,
): Promise<LabelDismissSuggestionResult> {
  return withLabelOp("Dismiss suggestion", () =>
    dismissLabelSuggestion(pointId, key),
  );
}

/**
 * Add a point the vendor never saw beside `anchorPointId`: BEFORE it (the
 * default — the suggestion's slot on the second of two points served from
 * one side, and the menu's "Add point above") or AFTER it ("Add point
 * below"). The later points move up one `point_index` and the new row takes
 * the slot in the anchor's set, game and service, with no winner, no ending
 * and no shots. Writes `label_points` only. Refused on a session that is not
 * labelling and beside a deleted point; a session labelled without marks is
 * fine — this is a manual edit, not an answer to a mark.
 */
export async function insertLabelPointAction(
  sessionId: string,
  anchorPointId: string,
  position: InsertPosition = "before",
  newId?: string,
): Promise<LabelInsertPointResult> {
  return withLabelOp("Add point", () =>
    insertLabelPoint(sessionId, anchorPointId, position, undefined, newId),
  );
}

/**
 * Move the points left over past a game's end into the next game: from the
 * game that holds `fromPointId` (one of its leftovers — the rows after the
 * one that decided it, which read "Game–30"), its leftovers take the next
 * game's set, game, server and type, and if that game then runs over, its
 * leftovers move on, down the match. With no game after, they open a new
 * one. `label_points` only, one update per moved point; no index moves.
 * Refused on a session that is not labelling and on a point inside its
 * game; a session labelled without marks is fine — the leftovers are read
 * off the labeller's own rows.
 */
export async function shiftLabelGameOverflowAction(
  sessionId: string,
  fromPointId: string,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelGameShiftResult> {
  return withLabelOp(
    "Move points to next game",
    () => shiftLabelGameOverflow(sessionId, fromPointId),
    await newestLabelOp(joins, { sessionId: targetId(sessionId) }),
  );
}

/**
 * Start a new game at a point: it and the rest of its game become a new game,
 * served by the other player. `label_points` (and flipped strokes) only; no
 * other game is renumbered. Refused at a game's first point and in a
 * tiebreak.
 */
export async function splitLabelGameAction(
  sessionId: string,
  atPointId: string,
): Promise<LabelGameShiftResult> {
  return withLabelOp("Start a new game", () =>
    splitLabelGame(sessionId, atPointId),
  );
}

/**
 * The mirror of the shift: pull the next game's first rows into the game
 * `gameKey` (`"set·game"`) until it is decided, and on down the match. Same
 * writes, same refusals; a game more likely missing a point is refused.
 */
export async function pullLabelGamePointsAction(
  sessionId: string,
  gameKey: string,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelGameShiftResult> {
  return withLabelOp(
    "Pull points into game",
    () => pullLabelGamePoints(sessionId, gameKey),
    await newestLabelOp(joins, { sessionId: targetId(sessionId) }),
  );
}

/**
 * Combine the game `gameKey` (`"set·game"`) with the game above or below it:
 * the lower game's points all join the upper (game-shift.ts
 * `planGameCombine`). The band's menu asks for it.
 */
export async function combineLabelGamesAction(
  sessionId: string,
  gameKey: string,
  direction: "above" | "below",
): Promise<LabelGameShiftResult> {
  return withLabelOp("Combine games", () =>
    combineLabelGames(sessionId, gameKey, direction),
  );
}

/**
 * A set that reached its entered score with games still filed under it: move
 * those games into the next set (set-cut.ts). The console calls it by itself.
 */
export async function cutLabelSetAction(
  sessionId: string,
  setNumber: number,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelGameShiftResult> {
  return withLabelOp(
    "Start next set",
    () => cutLabelSet(sessionId, setNumber),
    await newestLabelOp(joins, { sessionId: targetId(sessionId) }),
  );
}

/**
 * The tiebreak at 6–6: make set `setNumber`'s next game a tiebreak, fold the
 * vendor's split games into it and set its 1-2-2 serve order.
 */
export async function foldLabelTiebreakAction(
  sessionId: string,
  setNumber: number,
): Promise<LabelGameShiftResult> {
  return withLabelOp("Fold tiebreak", () =>
    foldLabelTiebreak(sessionId, setNumber),
  );
}

/**
 * Split a point at `shotId`: that shot and every shot after it (in video
 * order, tombstones included) move to a new point right below `pointId`,
 * which takes the anchor's set, game, server and game type and the rallies
 * of the moved vendor shots; the later points move up one index and the
 * anchor becomes `edited`. `label_points` and `label_shots` only, never a
 * delete. Refused on a session that is not labelling, on a deleted point or
 * shot, and at the point's first live shot; a session labelled without
 * marks is fine — this is a manual edit.
 */
export async function splitLabelPointAction(
  pointId: string,
  shotId: string,
  newId?: string,
): Promise<LabelSplitPointResult> {
  return withLabelOp("Split point", () =>
    splitLabelPoint(pointId, shotId, undefined, newId),
  );
}

/**
 * Combine `pointId` with its live neighbour `direction` in the same game:
 * the EARLIER point keeps both rows' shots and takes the later one's winner,
 * ending and ended by plus the union of their rallies; the later point
 * becomes a tombstone with no shots, which Undo then refuses. `label_points`
 * and `label_shots` only, never a delete. Refused on a session that is not
 * labelling and when there is no live neighbour that way in the game; a
 * session labelled without marks is fine.
 */
export async function combineLabelPointsAction(
  pointId: string,
  direction: CombineDirection,
  openingServe?: OpeningServeCall,
): Promise<LabelCombinePointsResult> {
  return withLabelOp("Combine points", () =>
    combineLabelPoints(pointId, direction, openingServe),
  );
}

/**
 * Switch a point's players by hand (`player-swap.ts`): every stroke's
 * hitter p1 ↔ p2, the winner and ended by flipped, statuses by the edit
 * rule — `server`, set and game untouched. `label_points` and `label_shots`
 * only, never a delete. Refused on a session that is not labelling, on a
 * tombstone and on a point with no stroke that names a hitter.
 */
export async function switchLabelPointPlayersAction(
  pointId: string,
): Promise<LabelPlayerSwitchResult> {
  return withLabelOp("Switch players", () => switchLabelPointPlayers(pointId));
}

/**
 * "Switch N points" (court-end.ts): the players switched on each named point,
 * as "Switch players" does one, in one action — one ⌘Z. `label_points` and
 * `label_shots` only, never a delete.
 */
export async function switchLabelPointsPlayersAction(
  pointIds: string[],
  /** The console's own fix: skip a point already switched elsewhere. */
  onlyIfContradicts = false,
  /** The console's own fix: the session whose newest step it joins. */
  joins?: string,
): Promise<LabelPlayersSwitchResult> {
  return withLabelOp(
    "Switch players by court end",
    () =>
      switchLabelPointsPlayers(pointIds, undefined, onlyIfContradicts === true),
    await newestLabelOp(joins, { pointIds: targetIds(pointIds) }),
  );
}

/**
 * The match dialog's whole-match switch: every point's server, winner and
 * strokes, in one database call, with the undo journal emptied
 * (upload-edits-session.ts). `to` is the state asked for, so a second click
 * changes nothing. The page is read again for the flipped rows and marks.
 */
export async function switchLabelSessionPlayersAction(
  sessionId: string,
  to: boolean,
): Promise<LabelUploadWriteResult> {
  const result = await switchLabelSessionPlayers(sessionId, to);
  if ("ok" in result) revalidatePath(`/label/${sessionId}`);
  return result;
}

/** Whether a console open since before a switch is out of date. */
export async function readLabelPlayersSwitchedAction(
  sessionId: string,
): Promise<boolean | null> {
  return readLabelPlayersSwitched(sessionId);
}

/** The card's corrections kept with the session (upload-edits.ts). */
export async function saveLabelUploadEditsAction(
  sessionId: string,
  patch: Record<string, unknown>,
): Promise<LabelUploadWriteResult> {
  const result = await saveLabelUploadEdits(sessionId, patch);
  if ("ok" in result) revalidatePath(`/label/${sessionId}`);
  return result;
}

/**
 * The "Score doesn't add up" banner's answers (board 08m): `final_score`
 * (the match's score as the labeller reads it, `[p1, p2]` games per set) and
 * `video_ends_early`, on `label_sessions` and nothing else — `matches` is
 * never written. Refused on a complete session, on one labelled without
 * marks, and for any other key.
 */
export async function updateLabelSessionFieldsAction(
  sessionId: string,
  patch: LabelSessionFieldsPatch,
): Promise<LabelSessionFieldsResult> {
  return updateLabelSessionFields(sessionId, patch);
}

/**
 * The console header's submit (submit-session.ts): the one status write a
 * labeller may make. A snapshot of the session's rows goes to
 * `label_submissions`, then the session is published and closed as Mark
 * complete does it, answering `complete`; a practice copy is only marked
 * `submitted`. Refused on a session that is not labelling. Outside
 * `withLabelOp`, like Mark complete: a status move is not a step to undo.
 */
export async function submitLabelSessionAction(
  sessionId: string,
): Promise<LabelSessionStatusResult> {
  return submitLabelSession(sessionId);
}

/**
 * The console's Undo: rewind the session's newest journaled action, whatever
 * it was — an edit, a delete, a split, a combine, a reset — and answer the
 * rows it touched as a diff (undo-diff.ts). Every action above runs inside
 * `withLabelOp`, which is what files its writes as one step; this one does
 * not, so an undo is never itself a step to undo.
 */
export async function undoLabelOpAction(
  sessionId: string,
): Promise<LabelUndoResult> {
  return undoLabelOp(sessionId);
}

/**
 * Redo (⌘⇧Z): put back the newest action an undo took back
 * (undo-session.ts `redoLabelOp`). Unlike undo it runs inside an op, so its
 * writes are journaled — filed under the redone action's own name — and ⌘Z
 * takes the redo back again.
 */
export async function redoLabelOpAction(
  sessionId: string,
): Promise<LabelRedoResult> {
  return withLabelOp("Redo", () => redoLabelOp(sessionId));
}

/**
 * "Can't see this point" / "Can't see this game" (unseen-session.ts), or the
 * same taken off again: the shots leave the match, the winners stay, one ⌘Z.
 */
export async function setLabelPointsUnseenAction(
  sessionId: string,
  pointIds: string[],
  unseen: boolean,
): Promise<LabelUnseenResult> {
  return withLabelOp(unseen ? "Can't see" : "Bring shots back", () =>
    setLabelPointsUnseen(sessionId, pointIds, unseen),
  );
}

/**
 * "Add all missing shots": every open "Missing shot?" slot answered with "Add
 * shot", as one Undo step, and the session's rows answered whole.
 */
export async function addMissingShotsAction(
  sessionId: string,
  adds: MissingShotAdd[],
): Promise<LabelAddMissingShotsResult> {
  return withLabelOp("Add missing shots", () =>
    addMissingShots(sessionId, adds),
  );
}

/**
 * The console's open amber and grey counts, saved on the session for the
 * Labels list. Not a step to undo: outside `withLabelOp`.
 */
export async function recordLabelOpenCountsAction(
  sessionId: string,
  counts: LabelOpenCounts,
): Promise<LabelOpenCountsResult> {
  return recordLabelOpenCounts(sessionId, counts);
}

/**
 * The console's active-time heartbeat (use-work-beat.ts): one row in
 * `label_work_beats` for the caller, this session and the current minute —
 * the server's minute, never the client's. A second beat in the same minute
 * is ignored. The same request carries the open counts when they changed
 * and answers which way round the players are (console-beat-session.ts).
 * Not a step to undo: outside `withLabelOp`.
 */
export async function recordLabelWorkBeatAction(
  sessionId: string,
  counts?: LabelOpenCounts | null,
): Promise<LabelConsoleBeatResult> {
  return recordLabelConsoleBeat(sessionId, counts);
}

/**
 * The board's "Claim" (claim-session.ts): take job `jobId` for the caller and
 * answer the session to open. The caller is read from the server-side
 * session, never sent; the job must be one of the next three due and the
 * caller must hold no other match. Seeds the job's session when it has none,
 * so the first claim of a match is slow. Not a step to undo: outside
 * `withLabelOp`.
 */
export async function claimLabelMatchAction(
  jobId: string,
): Promise<ClaimLabelMatchResult> {
  return claimLabelMatch(jobId);
}
