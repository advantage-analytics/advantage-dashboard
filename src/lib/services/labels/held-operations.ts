/**
 * The row operations the console may keep and send later (held-writes.ts), by
 * the name the console calls them. Pure: held-operations-session.ts runs them.
 *
 * Only what is drawn in full before it is saved is here. Undo and Redo of a
 * saved step, "Add all missing shots", Publish and Reopen read the server's
 * answer, so they go at once, after everything kept.
 */
export const HELD_OPERATIONS = [
  "deleteShot",
  "restoreShot",
  "removeShotsAfter",
  "restoreShots",
  "addShot",
  "deletePoint",
  "restorePoint",
  "movePoint",
  "movePoints",
  "resetShot",
  "resetPoint",
  "setGameServer",
  "setGameServers",
  "setGameType",
  "restoreSiteRemoval",
  "dismissSuggestion",
  "insertPoint",
  "splitPoint",
  "combinePoints",
  "switchPlayers",
  "switchPlayersByEnd",
  "setPointsUnseen",
  "shiftGameOverflow",
  "splitGame",
  "pullGamePoints",
  "combineGames",
  "foldTiebreak",
  "cutSet",
  "updateSessionFields",
] as const;

export type HeldOperationName = (typeof HELD_OPERATIONS)[number];

const NAMES = new Set<string>(HELD_OPERATIONS);

export const isHeldOperation = (name: unknown): name is HeldOperationName =>
  typeof name === "string" && NAMES.has(name);

/**
 * Writes `label_sessions`, which the Undo journal never sees: no step of its
 * own, here or on the server.
 */
export const isStep = (name: HeldOperationName): boolean =>
  name !== "updateSessionFields";
