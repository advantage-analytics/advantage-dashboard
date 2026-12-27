import type {
  LabelPoint,
  LabelSide,
  LabelStartScore,
} from "@/lib/services/labels/session";
import type { LabelGame } from "@/lib/services/labels/operations";
import type { InsertPosition } from "@/lib/services/labels/point-insert";
import type {
  CombineDirection,
  OpeningServeCall,
} from "@/lib/services/labels/point-combine";
import type {
  LabelPointPatch,
  LabelShotPatch,
} from "@/lib/services/labels/edit";
import type { LabelPointScore } from "@/lib/services/labels/score";
import type { SideHands, SideNames } from "./label-format";
import type { RailTone } from "./label-rail-tone";

/**
 * What the rail's rows share: the context every row draws and saves from,
 * the requests a row can make of the console, and the two sides' names. It
 * imports neither kind of row, so both can import it without a cycle.
 */

/**
 * Everything the rail lets a person change, one name each. The label console
 * passes none and so allows all of them; the film room's review allows a
 * preset. A value field not allowed draws as plain text; an action not
 * allowed is not offered at all (no greyed item).
 */
export type RailAction =
  // A shot's values.
  | "time"
  | "hitter"
  | "stroke"
  | "spin"
  | "positions"
  | "result"
  // A point's forced / unforced, on its error.
  | "errorKind"
  // The shot tray.
  | "addShot"
  | "splitPoint"
  | "resetShot"
  | "deleteShot"
  // The point menu.
  | "insertPoint"
  | "combinePoints"
  | "movePoint"
  | "deletePoint"
  | "letOrNotAPoint"
  | "switchPlayers"
  | "resetPoint"
  // Games.
  | "gameBoundary"
  | "tiebreakFold";

/**
 * A player or coach reviewing an analysed match (Match Cleaning canvas,
 * "Final screens"; widened 2026-12-14): the shot's hitter, stroke, spin,
 * call and court positions, a point's players, splitting a point, combining two, deleting a shot the analysis found that was never
 * hit, calling a point a let or not a point (how a reviewer takes out an
 * extra one), moving a game's end, and resets. Adding a shot the analysis missed too
 * (2026-12-18, asked for beside Delete and Split: it takes its time from its
 * neighbours and is placed on the court). No deleting or inserting points,
 * or retiming. No forced / unforced either: it is to be its
 * own step, offered once the match is clean (2026-12-17).
 */
export const USER_REVIEW_ACTIONS: ReadonlySet<RailAction> = new Set([
  "hitter",
  "stroke",
  "spin",
  "positions",
  "switchPlayers",
  "combinePoints",
  "letOrNotAPoint",
  "result",
  "splitPoint",
  "addShot",
  "deleteShot",
  "resetShot",
  "resetPoint",
  "gameBoundary",
]);

/** Whether the rail lets this person do `action`. No set: everything. */
export function allows(
  edit: Pick<EditContext, "permissions">,
  action: RailAction,
): boolean {
  return edit.permissions === undefined || edit.permissions.has(action);
}

/** What a row can ask of the console, which decides and does the write. */
export interface LabelRowOperations {
  onAskDeleteShot: (
    shotId: string,
    shotNumber: number,
    pointNumber: number,
  ) => void;
  onAskDeletePoint: (pointId: string) => void;
  onRestoreShot: (shotId: string) => void;
  onRestorePoint: (pointId: string) => void;
  onMovePoint: (pointId: string, to: LabelGame) => void;
  onSetChecked: (pointId: string, checked: boolean) => void;
  /** After `afterShotId`, or at the end of the rally when null. */
  onAddShot: (pointId: string, afterShotId: string | null) => void;
  onAskResetShot: (
    shotId: string,
    shotNumber: number,
    pointNumber: number,
  ) => void;
  onAskResetPoint: (pointId: string) => void;
  /** Put a stroke the site removed (a ghost) back into the rally. */
  onRestoreSiteRemoval: (shotId: string) => void;
  /** Dismiss a suggestion on a point, by its own `key`. */
  onDismissSuggestion: (pointId: string, key: string) => void;
  /** Add a point beside `anchorPointId`: before it (the default) or after. */
  onInsertPoint: (anchorPointId: string, position?: InsertPosition) => void;
  /** Move a game's leftover points into the next game (`game-shift.ts`). */
  onShiftGameOverflow: (fromPointId: string) => void;
  /** Start a new game at a point (`planGameSplit`); absent: not offered. */
  onStartGame?: (atPointId: string) => void;
  /** Make set `setNumber`'s game after 6–6 a tiebreak (`tiebreak-fold.ts`). */
  onFoldTiebreak?: (setNumber: number) => void;
  /** Split a point at one of its shots (`point-split.ts`). */
  onSplitPoint: (pointId: string, shotId: string) => void;
  /**
   * Combine a point with a live neighbour in its game (`point-combine.ts`),
   * calling the earlier one's serve with it where that was the question.
   */
  onCombinePoints: (
    pointId: string,
    direction: CombineDirection,
    openingServe?: OpeningServeCall,
  ) => void;
  /** Switch a point's players by hand (`player-swap.ts`). */
  onSwitchPlayers: (pointId: string) => void;
  /**
   * "Can't see" on these points, or taken off again (unseen.ts); absent: not
   * offered.
   */
  onSetUnseen?: (pointIds: readonly string[], unseen: boolean) => void;
}

/**
 * What every row needs to draw and save its editors. The rail builds ONE of
 * these per change of its inputs and hands the same object to every row, so
 * a memoised row re-renders only when something in here moves. Nothing that
 * moves with the film belongs in it: what is playing goes to the rows it
 * touches as their own props.
 */
export interface EditContext {
  editable: boolean;
  /**
   * What the rail may change (`RailAction`). Absent: everything — the label
   * console. The film room's review passes a preset (`USER_REVIEW_ACTIONS`);
   * read it through `allows`, never directly.
   */
  permissions?: ReadonlySet<RailAction>;
  names: SideNames;
  selectedShotId: string | null;
  /**
   * The "Missing shot?" slot a flag jump landed on (the stroke it follows):
   * its row is drawn armed, the one "Add shot" the court panel is asking for.
   */
  armedSlotAfterShotId?: string | null;
  /**
   * `target` opens the court on that end: a position cell was clicked.
   * `seek: false` selects without moving the film: the keyboard focused a
   * cell of the row. A click leaves it out and the film goes to the stroke.
   */
  onSelectShot?: (
    shotId: string,
    target?: "contact" | "landing",
    options?: { seek?: boolean },
  ) => void;
  /**
   * The labeller clicked into the row a flag jump selected: their own
   * selection now, so the console leaves review mode (nothing moves on).
   */
  onExitReview?: () => void;
  onPatchPoint?: (pointId: string, patch: LabelPointPatch) => void;
  /**
   * The stroke the rail is asking forced or unforced about
   * (`LabelErrorQuestion`): its answers stand in its tray's place.
   */
  errorAskedShotId?: string | null;
  /**
   * The errors are being stepped through, so all but the two strokes in
   * question step back. Not when a labeller came back to one by hand.
   */
  errorWalking?: boolean;
  onPatchShot?: (shotId: string, patch: LabelShotPatch) => void;
  operations?: LabelRowOperations;
  /**
   * The hint line's answers under a rally ball marked out: remove every live
   * stroke after `shotId` in its point as hit after the point ended, and put
   * a removal's tombstones back. Absent where the console cannot write.
   */
  onRemoveShotsAfter?: (pointId: string, shotId: string) => void;
  onRestoreShots?: (pointId: string, shotIds: string[]) => void;
  /**
   * A tick on a point with both answers its amber questions and leaves the
   * grey ones to a second (`tickAmberFirst`).
   */
  greyHeld?: boolean;
  /** A point is still amber, so no point row wears a grey chip. */
  amberLeft?: boolean;
  /** Ghosts folded open to their faint row. */
  openGhostIds?: ReadonlySet<string>;
  onToggleGhost?: (id: string) => void;
  /** Every row, for the move menu's neighbouring games. */
  points: readonly LabelPoint[];
  /**
   * Each player's hand (`labelHands`), for a placement's Inside Out / Inside
   * In. Absent, every placement reads as derived.
   */
  hands?: SideHands;
  /** `labelScores(points, adScoring).points`, computed once by the console. */
  scores: ReadonlyMap<string, LabelPointScore>;
  /** `session.adScoring`. Absent means ad scoring. */
  adScoring?: boolean;
  /**
   * The deciding set the entered score spells as a match tiebreak
   * (set-scores.ts `matchTiebreakSet`); null or absent for none. The fold's
   * set, so the menu offers no "move on" there.
   */
  matchTiebreakSet?: number | null;
  /**
   * `session.startScore`: where the video starts in the match, so the menu's
   * "move on" reads the first game from it. Null or absent: at 0–0.
   */
  startScore?: LabelStartScore | null;
  /** The ground the rail's rows are drawn on (`label-rail-tone.ts`); absent, dark. */
  tone?: RailTone;
  /**
   * `LabelVideo.startTimeSeconds`: every time a row prints or takes is on the
   * playing file's clock (`formatFileTime`). Absent, 0 — the analysis clock.
   */
  fileOffset?: number;
}

/** The playing point's span on the FILE clock, which `--film-t` carries. */
export interface PlayingWindow {
  start: number;
  end: number;
}

/** A side's chip letter: its cell label's first character. */
export function sideInitial(side: LabelSide, names: SideNames): string {
  return names[side].trim().charAt(0).toUpperCase();
}

/** The two players, in the order every menu of them lists them. */
export const SIDES: readonly LabelSide[] = ["p1", "p2"];

export function sideLabel(
  side: LabelSide | null,
  names: SideNames,
): string | null {
  return side ? names[side] : null;
}
