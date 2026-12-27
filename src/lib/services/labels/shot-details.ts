import { approachPlacementMissing, placementMissing } from "./marks-state";
import { placementKey } from "./suggestions";
import {
  isLetServe,
  knownSpin,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
} from "./session";

/**
 * The strokes whose missing hit or landing is asked for and not yet given.
 * Each rule names its first gap only, so the ones found are set aside until
 * there are none.
 */
function placementGaps(
  point: Pick<LabelPoint, "shots" | "ending" | "dismissed">,
  ghosts: boolean,
): Set<string> {
  const gaps = new Set<string>();
  for (const missing of [placementMissing, approachPlacementMissing]) {
    let dismissed = point.dismissed;
    for (let i = 0; i < point.shots.length; i++) {
      const shotId = missing({ ...point, dismissed }, ghosts)?.params.shotId;
      if (!shotId || gaps.has(shotId)) break;
      gaps.add(shotId);
      dismissed = [...dismissed, placementKey(shotId)];
    }
  }
  return gaps;
}

/** A detail every stroke has: its hitter, stroke, call and spin. */
const lacksDetail = (shot: LabelShot) =>
  !isLetServe(shot) &&
  (shot.hitter === null ||
    shot.stroke === null ||
    shot.result === null ||
    (knownSpin(shot) === null && !shot.unclear.includes("spin")));

/**
 * Where the labeller goes from `shotId`, by spin or by landing. `filled`: it
 * has everything. `next`: the next stroke in its point still lacking a detail,
 * null when none after it does. A hit or landing counts only where it is asked
 * for, the first four strokes, the last two and every approach
 * (`placementAskedShots`).
 */
export function shotProgress(
  point: Pick<LabelPoint, "shots" | "ending" | "dismissed">,
  shotId: string,
  ghosts: boolean,
): { filled: boolean; next: string | null } {
  const live = liveShotsInOrder(point, ghosts);
  const at = live.findIndex((shot) => shot.id === shotId);
  if (at === -1) return { filled: false, next: null };
  const gaps = placementGaps(point, ghosts);
  const lacks = (shot: LabelShot) => gaps.has(shot.id) || lacksDetail(shot);
  return {
    filled: !lacks(live[at]),
    next: live.slice(at + 1).find(lacks)?.id ?? null,
  };
}

/** The stroke a spin goes on to; null while `shotId` lacks something, or none is left. */
export function nextShotToFill(
  point: Pick<LabelPoint, "shots" | "ending" | "dismissed">,
  shotId: string,
  ghosts: boolean,
): string | null {
  const { filled, next } = shotProgress(point, shotId, ghosts);
  return filled ? next : null;
}
