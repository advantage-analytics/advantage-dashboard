"use client";

import { memo } from "react";
import { CornerUpLeft } from "lucide-react";
import {
  gameUnderflow,
  planGamePullFrom,
  shortGameTitle,
  type GameUnderflow,
  type PlannedGamePull,
} from "@/lib/services/labels/game-shift";
import { gameKey } from "@/lib/services/labels/score";
import type {
  LabelPoint,
  LabelStartScore,
} from "@/lib/services/labels/session";
import {
  AcceptKeyChip,
  BlackTextAction,
  endsEarlyAnswer,
  gameSlot,
  playersSwitchDetail,
} from "./label-black-parts";

/**
 * A game that ends short (`game-shift.ts` `gameUnderflow`): 30–40, and then
 * the next game's rows. The same yellow row as the one a game that runs
 * over gets (`BlackGameOverflow`, label-black-point-row.tsx), drawn AFTER the
 * short game's last row rather than before a leftover, with one answer:
 * "Move here" pulls the next game's leading points in (`onPull`), or, when
 * the rule says the game is more likely missing a point than holding the next
 * game's (`add_point`), "Add point" inserts one after the last row
 * (`onAddPoint`, the console's insert). The session's last game also takes
 * "Video ends early" (`onVideoEndsEarly`): its set adds up, so no other row
 * offers it. No Dismiss: the band keeps reading "Unfinished" until the rows
 * change. Drawn with marks on or off.
 */

export interface UnderflowSlot {
  underflow: GameUnderflow;
  /** `planGamePullFrom` for the game, planned once here, not per render. */
  plan: PlannedGamePull;
}

/**
 * Each short game, keyed by its last live row — the row the slot goes after
 * — with its pull planned. Mirrors the rail's `overflowBeforePoints`.
 */
export function underflowAfterPoints(
  points: readonly LabelPoint[],
  adScoring: boolean,
  matchTiebreakSet: number | null = null,
  /** Where the video starts in the match; null: at the beginning. */
  start: LabelStartScore | null = null,
  /** `lastGameOwed`: the last game, when the entered score counts it as won. */
  owed: string | null = null,
): ReadonlyMap<string, UnderflowSlot> {
  const after = new Map<string, UnderflowSlot>();
  for (const underflow of gameUnderflow(
    points,
    adScoring,
    matchTiebreakSet,
    start,
    owed,
  )) {
    after.set(underflow.lastPointId, {
      underflow,
      plan: planGamePullFrom(points, underflow, adScoring, start),
    });
  }
  return after;
}

/** The slot's words: its title, its reason and the one answer's label. */
function underflowWords(slot: UnderflowSlot): {
  title: string;
  reason: string;
  answer: "pull" | "add";
  action: string;
} {
  const { underflow, plan } = slot;
  const title = shortGameTitle(underflow);
  if ("ok" in plan) {
    // The rows this game takes, not the cascade's total: the labeller counts
    // what lands in the game the slot sits under.
    const n = plan.summary.first;
    return {
      title,
      reason: `Pull ${n} ${n === 1 ? "point" : "points"} from game ${plan.summary.fromGame.gameInSet}`,
      answer: "pull",
      action: "Move here",
    };
  }
  return {
    title,
    reason: "A point may be missing",
    answer: "add",
    action: "Add point",
  };
}

export const BlackGameUnderflow = memo(function BlackGameUnderflow({
  slot,
  onPull,
  onAddPoint,
  onVideoEndsEarly,
  acceptKey = false,
}: {
  /** The row the accept key (Y) answers: its answer wears the key. */
  acceptKey?: boolean;
  slot: UnderflowSlot;
  /** Pull the next game's leading points into the game named by its key. */
  onPull?: (gameKey: string) => void;
  /** Insert a point after the short game's last row. */
  onAddPoint?: (afterPointId: string) => void;
  /** The last game's other answer: the recording stops before its end. */
  onVideoEndsEarly?: () => void;
}) {
  const { underflow, plan } = slot;
  const words = underflowWords(slot);
  const key = gameKey(underflow);
  // What the button's tooltip warns of: a pull that reads from two games,
  // and any pulled point whose players switch with its server.
  const details: string[] = [];
  if ("ok" in plan && plan.summary.games > 1) {
    const onward = plan.summary.points - plan.summary.first;
    details.push(
      `Game ${plan.summary.fromGame.gameInSet} is then short and takes ${onward} from the game after it`,
    );
  }
  if ("ok" in plan && plan.summary.swapped > 0) {
    details.push(playersSwitchDetail(plan.summary.swapped));
  }
  const handler = words.answer === "pull" ? onPull : onAddPoint;
  const button = handler ? (
    <BlackTextAction
      answer
      ink="amber"
      data-game-underflow-action={words.answer}
      aria-label={`${words.action}: ${words.reason}`}
      onClick={(event) => {
        event.stopPropagation();
        if (words.answer === "pull") onPull?.(key);
        else onAddPoint?.(underflow.lastPointId);
      }}
    >
      {words.action}
      {acceptKey ? <AcceptKeyChip /> : null}
    </BlackTextAction>
  ) : null;
  return gameSlot({
    icon: CornerUpLeft,
    row: "game-underflow",
    anchor: underflow.lastPointId,
    rootData: { "data-game-key": key },
    title: words.title,
    reason: words.reason,
    action: onVideoEndsEarly ? (
      <span className="flex items-center gap-1">
        {button}
        {endsEarlyAnswer(onVideoEndsEarly, "quiet")}
      </span>
    ) : (
      button
    ),
    actionLabel: words.action,
    details,
  });
});
