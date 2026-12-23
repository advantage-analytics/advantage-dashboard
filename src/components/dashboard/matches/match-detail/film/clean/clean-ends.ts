/**
 * Check match: which end of the court each player is at, in the order the
 * match was played.
 *
 * The two players stand across the net, and stay at their ends for a whole
 * game (a tiebreak changes ends every six points). So a hit placed on the
 * court says where both players are from that shot on: every later shot of
 * the point, and every later point of the game, is held to it. One standing
 * at the wrong end is turned about the middle of the court, which keeps how
 * deep it was, its direction, the side it was served from and its call.
 * Nothing before the placed shot moves, and nothing past the game.
 *
 * The same order answers for a shot nobody has placed: its hitter is where
 * the last shot before it left them.
 *
 * Positions are the database's: metres, the net at `BASELINE_M`, "far" past
 * it. Pure, no I/O, safe on the client.
 */

import { applyLabelShotPatch } from "@/lib/services/labels/edit";
import type { LabelShotPatch } from "@/lib/services/labels/edit";
import { NET_DEAD_ZONE_M } from "@/lib/services/labels/court-end";
import {
  isNonPointEnding,
  orderLabelShots,
  type LabelPoint,
  type LabelShot,
  type LabelStartScore,
} from "@/lib/services/labels/session";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";

const NET_M = BASELINE_M;
const LENGTH_M = BASELINE_M * 2;
/** Points of a tiebreak between changes of end. */
const TIEBREAK_CHANGE_EVERY = 6;

const round = (n: number) => Math.round(n * 100) / 100 || 0;

/** Past the net, or before it; null with no position, or one at the net. */
export function farSide(y: number | null): boolean | null {
  if (y === null || Math.abs(y - NET_M) <= NET_DEAD_ZONE_M) return null;
  return y > NET_M;
}

/** The same place seen from the other end: turned about the court's middle. */
function turned(x: number | null, y: number) {
  return { x: x === null ? null : round(-x), y: round(LENGTH_M - y) };
}

/** Whether p1 is at the far end, as one shot says it. */
function p1FarFrom(shot: LabelShot): boolean | null {
  if (shot.hitter === null) return null;
  const hit = farSide(shot.contactY);
  // A ball that crossed came down across the net from its hitter. One in the
  // net did not cross, so its landing says nothing.
  const landed = shot.result === "net" ? null : farSide(shot.landingY);
  const hitterFar = hit ?? (landed === null ? null : !landed);
  return hitterFar === null ? null : hitterFar === (shot.hitter === "p1");
}

/**
 * The live points of the point's game, in order, each with whether an odd
 * number of a tiebreak's changes of end came before it.
 */
function gameOf(
  rows: readonly LabelPoint[],
  point: LabelPoint,
  startScore: LabelStartScore | null,
): { point: LabelPoint; swapped: boolean }[] {
  if (point.setNumber === null || point.gameNumber === null) {
    return [{ point, swapped: false }];
  }
  const live = rows
    .filter((p) => p.status !== "deleted")
    .sort((a, b) => a.pointIndex - b.pointIndex);
  const game = live.filter(
    (p) => p.setNumber === point.setNumber && p.gameNumber === point.gameNumber,
  );
  const tiebreak = game[0]?.gameType !== "game";
  // A video that starts inside this tiebreak starts part-way to a change.
  let played =
    tiebreak && startScore && live[0]?.id === game[0]?.id
      ? startScore.points[0] + startScore.points[1]
      : 0;
  return game.map((p) => {
    const swapped =
      tiebreak && Math.floor(played / TIEBREAK_CHANGE_EVERY) % 2 === 1;
    if (!isNonPointEnding(p.ending)) played += 1;
    return { point: p, swapped };
  });
}

const liveShots = (point: LabelPoint) =>
  orderLabelShots(point.shots).filter((s) => s.status !== "deleted");

/** The first of `list` that answers. */
function firstSaid<T>(
  list: readonly T[],
  say: (item: T) => boolean | null,
): boolean | null {
  for (const item of list) {
    const said = say(item);
    if (said !== null) return said;
  }
  return null;
}

/**
 * Whether the shot's hitter is at the far end: read off where it was hit,
 * else off the last shot before it, in its point and then in the points
 * before it in the game. With nothing before it, off what comes after. Null
 * when the game places nobody.
 */
export function hitterFarAt(
  rows: readonly LabelPoint[],
  shotId: string,
  startScore: LabelStartScore | null = null,
): boolean | null {
  const point = rows.find((p) => p.shots.some((s) => s.id === shotId));
  const shot = point?.shots.find((s) => s.id === shotId);
  if (!point || !shot || shot.hitter === null) return null;
  const own = farSide(shot.contactY);
  if (own !== null) return own;

  const shots = liveShots(point);
  const at = shots.findIndex((s) => s.id === shotId);
  const game = gameOf(rows, point, startScore);
  const here = game.findIndex((g) => g.point.id === point.id);
  const fromPoint = (g: (typeof game)[number], last: boolean) => {
    const list = liveShots(g.point);
    const said = firstSaid(last ? list.reverse() : list, p1FarFrom);
    return said === null ? null : said !== (g.swapped !== game[here].swapped);
  };
  const p1Far =
    firstSaid(shots.slice(0, Math.max(at, 0)).reverse(), p1FarFrom) ??
    // Its own landing, before what came after it.
    firstSaid(shots.slice(Math.max(at, 0)), p1FarFrom) ??
    firstSaid(game.slice(0, here).reverse(), (g) => fromPoint(g, true)) ??
    firstSaid(game.slice(here + 1), (g) => fromPoint(g, false));
  return p1Far === null ? null : p1Far === (shot.hitter === "p1");
}

/**
 * The write that puts a shot's ends where its hitter stands; null when they
 * already are. The hit turns when it is at the wrong end. The landing turns
 * with it unless it was across the net all along; a ball in the net, which
 * comes down on its hitter's side, always goes with its hit.
 */
function turnPatch(shot: LabelShot, hitterFar: boolean): LabelShotPatch | null {
  const hit = farSide(shot.contactY);
  if (hit === hitterFar) return null;
  const patch: LabelShotPatch = {};
  if (hit !== null) {
    const to = turned(shot.contactX, shot.contactY!);
    patch.contact_x = to.x;
    patch.contact_y = to.y;
  }
  const landed = farSide(shot.landingY);
  const wrong =
    shot.result === "net"
      ? hit !== null && landed !== null && landed !== hitterFar
      : landed === hitterFar;
  if (wrong) {
    const to = turned(shot.landingX, shot.landingY!);
    patch.landing_x = to.x;
    patch.landing_y = to.y;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * The landing of a shot whose hit was just placed at `contactY`, where the
 * hit changed ends and the landing is now on the wrong side of the net: the
 * ball still went over, or still did not. Null when it stands.
 */
export function landingAcross(
  shot: LabelShot,
  contactY: number,
): { landing_x: number | null; landing_y: number } | null {
  const now = farSide(contactY);
  const landed = farSide(shot.landingY);
  if (now === null || landed === null || farSide(shot.contactY) === now) {
    return null;
  }
  const net = shot.result === "net";
  // A net ball with no hit before it was on the side it was placed.
  if (net && farSide(shot.contactY) === null) return null;
  if ((landed === now) === net) return null;
  const to = turned(shot.landingX, shot.landingY!);
  return { landing_x: to.x, landing_y: to.y };
}

/**
 * Every shot after `shotId`, to the end of its game, held to the ends its hit
 * says the players are at. The rows come back as they were when the hit names
 * no end (none placed, or one at the net), or when all of them already agree.
 */
export function carryEnds(
  rows: readonly LabelPoint[],
  shotId: string,
  startScore: LabelStartScore | null = null,
): LabelPoint[] {
  const point = rows.find((p) => p.shots.some((s) => s.id === shotId));
  const shot = point?.shots.find((s) => s.id === shotId);
  const far = shot ? farSide(shot.contactY) : null;
  if (!point || !shot || far === null || shot.hitter === null) return [...rows];
  const p1Far = far === (shot.hitter === "p1");

  const game = gameOf(rows, point, startScore);
  const here = game.findIndex((g) => g.point.id === point.id);
  if (here === -1) return [...rows];
  const next = new Map<string, LabelPoint>();
  for (const g of game.slice(here)) {
    const p1FarHere = p1Far !== (g.swapped !== game[here].swapped);
    const ordered = orderLabelShots(g.point.shots);
    const after = new Set(
      (g.point.id === point.id
        ? ordered.slice(ordered.findIndex((s) => s.id === shotId) + 1)
        : ordered
      ).map((s) => s.id),
    );
    let moved = false;
    const shots = g.point.shots.map((s) => {
      if (!after.has(s.id) || s.hitter === null) return s;
      const patch = turnPatch(s, p1FarHere === (s.hitter === "p1"));
      if (!patch) return s;
      moved = true;
      const put = applyLabelShotPatch(s, patch);
      // A stroke taken off by a miss turns too, so it is right if it is given
      // back, but moving it does not give it back.
      return s.status === "deleted" ? { ...put, status: s.status } : put;
    });
    if (moved) next.set(g.point.id, { ...g.point, shots });
  }
  return rows.map((p) => next.get(p.id) ?? p);
}
