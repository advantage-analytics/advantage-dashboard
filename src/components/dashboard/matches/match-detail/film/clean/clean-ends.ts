/**
 * Check match: which end of the court each player is at, in the order the
 * match was played.
 *
 * The two players stand across the net, and stay at their ends for a whole
 * game (a tiebreak changes ends every six points). So a hit placed on the
 * court says where both players are from that shot on: every later shot of
 * the point, and every later point of the game, is held to it. One standing
 * at the wrong end is turned about the middle of the court, which keeps how
 * deep it was, its direction, the side it was served from and its call (where
 * its landing was right all along, only its hit turns, and its direction is
 * then the two together). Nothing before the placed shot moves, and nothing
 * past the game.
 *
 * This is worked out again after every edit (`settleEnds`), from the hits the
 * cleaner placed and the positions the analysis measured, never from what an
 * earlier pass turned. So a hitter put right, players switched or a game's
 * start moved puts back what no longer follows: a measured position is only
 * ever where it was, or exactly across from there.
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
  liveShotsInOrder,
  orderLabelShots,
  type LabelPoint,
  type LabelShot,
  type LabelStartScore,
} from "@/lib/services/labels/session";
import { tiebreakEndsSwapped } from "@/lib/services/labels/tiebreak-fold";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";

const NET_M = BASELINE_M;
const LENGTH_M = BASELINE_M * 2;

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
    const swapped = tiebreak && tiebreakEndsSwapped(played);
    if (!isNonPointEnding(p.ending)) played += 1;
    return { point: p, swapped };
  });
}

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

  const shots = liveShotsInOrder(point, false);
  const at = shots.findIndex((s) => s.id === shotId);
  const game = gameOf(rows, point, startScore);
  const here = game.findIndex((g) => g.point.id === point.id);
  const fromPoint = (g: (typeof game)[number], last: boolean) => {
    const list = liveShotsInOrder(g.point, false);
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

type End = "contact" | "landing";
const at = (shot: LabelShot, end: End) =>
  end === "contact"
    ? { x: shot.contactX, y: shot.contactY }
    : { x: shot.landingX, y: shot.landingY };
/** Where the analysis measured it; null where it never did. */
function measured(shot: LabelShot, end: End) {
  if (shot.seed === null) return null;
  const x = end === "contact" ? shot.seed.contact_x : shot.seed.landing_x;
  const y = end === "contact" ? shot.seed.contact_y : shot.seed.landing_y;
  return y === null ? null : { x, y };
}

/** The end's place is the measured one, turned to the other end by this file. */
function isTurned(shot: LabelShot, end: End): boolean {
  const from = measured(shot, end);
  if (from === null) return false;
  const now = at(shot, end);
  const across = turned(from.x, from.y);
  return now.x === across.x && now.y === across.y;
}

/**
 * A stroke as the room holds it: `hitPlaced` once its hit was put down on the
 * court by hand. Only that says where anyone stands. A hit worked out for a
 * direction picked in the list, or carried to a volley from the landing
 * before it, is the room's own guess, and moves nobody else's. In the same
 * way `landingPlaced`: only a landing put down by hand says the ball was in.
 */
type RoomShot = LabelShot & { hitPlaced?: true; landingPlaced?: true };

/** The rows with `shotId`'s hit or landing marked as placed by hand. */
export function withPlaced(
  rows: readonly LabelPoint[],
  shotId: string,
  end: End,
): LabelPoint[] {
  const mark =
    end === "contact"
      ? { hitPlaced: true as const }
      : { landingPlaced: true as const };
  return rows.map((p) =>
    p.shots.some((s) => s.id === shotId)
      ? {
          ...p,
          shots: p.shots.map((s): RoomShot =>
            s.id === shotId ? { ...s, ...mark } : s,
          ),
        }
      : p,
  );
}

const isPlaced = (shot: RoomShot): boolean => shot.hitPlaced === true;

/** Whether the shot's landing was put down on the court by hand. */
export const isLandingPlaced = (shot: RoomShot): boolean =>
  shot.landingPlaced === true;

/** The end's place seen from the other end; back to the measured one exactly. */
function across(shot: LabelShot, end: End): LabelShotPatch {
  const now = at(shot, end);
  const to = isTurned(shot, end) ? measured(shot, end)! : turned(now.x, now.y!);
  return end === "contact"
    ? { contact_x: to.x, contact_y: to.y }
    : { landing_x: to.x, landing_y: to.y };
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
  const landed = farSide(shot.landingY);
  const wrong =
    shot.result === "net"
      ? hit !== null && landed !== null && landed !== hitterFar
      : landed === hitterFar;
  const patch = {
    ...(hit !== null ? across(shot, "contact") : {}),
    ...(wrong ? across(shot, "landing") : {}),
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The write that puts back what an earlier pass turned; null when none did. */
function measuredPatch(shot: LabelShot): LabelShotPatch | null {
  const patch = {
    ...(isTurned(shot, "contact") ? across(shot, "contact") : {}),
    ...(isTurned(shot, "landing") ? across(shot, "landing") : {}),
  };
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
 * Every shot held to the ends the last hit placed before it, in its game,
 * says the players are at; one with none before it is where it was measured.
 * The very rows given when nothing moves.
 */
export function settleEnds(
  rows: LabelPoint[],
  startScore: LabelStartScore | null = null,
): LabelPoint[] {
  const next = new Map<string, LabelPoint>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.status === "deleted" || seen.has(row.id)) continue;
    // Whether p1 is far with no changes of end counted, once a hit has said.
    let p1Far: boolean | null = null;
    for (const { point, swapped } of gameOf(rows, row, startScore)) {
      seen.add(point.id);
      const put = new Map<string, LabelShot>();
      for (const shot of orderLabelShots(point.shots)) {
        const far = isPlaced(shot) ? farSide(shot.contactY) : null;
        if (far !== null && shot.hitter && shot.status !== "deleted") {
          p1Far = (far === (shot.hitter === "p1")) !== swapped;
          continue;
        }
        if (shot.hitter === null) continue;
        const patch: LabelShotPatch | null =
          p1Far === null
            ? measuredPatch(shot)
            : turnPatch(shot, (p1Far !== swapped) === (shot.hitter === "p1"));
        if (patch) put.set(shot.id, applyLabelShotPatch(shot, patch));
      }
      if (put.size > 0) {
        next.set(point.id, {
          ...point,
          shots: point.shots.map((s) => put.get(s.id) ?? s),
        });
      }
    }
  }
  return next.size === 0 ? rows : rows.map((p) => next.get(p.id) ?? p);
}

/**
 * For the label console, which writes each shot on its own: what follows in
 * the game when `shotId`'s hit is moved across the net. `rows` hold the move.
 * The later shots at the wrong end, turned as `settleEnds` turns them, up to
 * the next hit the labeller placed, which speaks for the shots after it. A
 * checked point keeps its places.
 *
 * Only a move across the net: a hit nudged on its own side says nothing the
 * analysis had not measured, and where its game's shots disagree with it, it
 * is the names that are the wrong way round ("Players at the wrong end").
 */
export function turnedAfterPlacing(
  rows: readonly LabelPoint[],
  shotId: string,
  beforeY: number | null,
  startScore: LabelStartScore | null = null,
): { shotId: string; patch: LabelShotPatch }[] {
  const point = rows.find((p) => p.shots.some((s) => s.id === shotId));
  const placed = point?.shots.find((s) => s.id === shotId);
  if (!point || !placed || placed.hitter === null) return [];
  const [was, now] = [farSide(beforeY), farSide(placed.contactY)];
  if (was === null || now === null || was === now) return [];

  const game = gameOf(rows, point, startScore).map((g) => g.point);
  const from = game.findIndex((p) => p.id === point.id);
  const shots = orderLabelShots(point.shots);
  const later = [
    {
      ...point,
      shots: shots.slice(shots.findIndex((s) => s.id === shotId)),
    },
    ...game.slice(from + 1),
  ];
  const marked = new Map(
    later.map((p) => [
      p.id,
      {
        ...p,
        shots: p.shots.map((s): RoomShot =>
          s.id === shotId || placedByHand(s) ? { ...s, hitPlaced: true } : s,
        ),
      },
    ]),
  );
  // The start score counts only in the game the video opens on, which these
  // rows alone cannot say.
  const opensVideo = !rows.some(
    (p) => p.status !== "deleted" && p.pointIndex < game[0].pointIndex,
  );
  // The whole game, for a tiebreak's changes of end; its earlier points are
  // read and never moved.
  const settled = settleEnds(
    game.map((p) => marked.get(p.id) ?? { ...p, shots: [] }),
    opensVideo ? startScore : null,
  );
  return settled.flatMap((p) => {
    if (p.checkedAt !== null) return [];
    const before = new Map(marked.get(p.id)?.shots.map((s) => [s.id, s]));
    return p.shots.flatMap((s) => {
      const old = before.get(s.id);
      if (!old || old === s || s.status === "deleted") return [];
      return [
        {
          shotId: s.id,
          patch: {
            ...(old.contactY !== s.contactY || old.contactX !== s.contactX
              ? { contact_x: s.contactX, contact_y: s.contactY }
              : {}),
            ...(old.landingY !== s.landingY || old.landingX !== s.landingX
              ? { landing_x: s.landingX, landing_y: s.landingY }
              : {}),
          },
        },
      ];
    });
  });
}

/** A stored hit that is neither the measured one nor that one turned. */
function placedByHand(shot: LabelShot): boolean {
  if (shot.contactY === null) return false;
  const from = measured(shot, "contact");
  if (from === null) return shot.status === "added";
  return (
    (shot.contactX !== from.x || shot.contactY !== from.y) &&
    !isTurned(shot, "contact")
  );
}
