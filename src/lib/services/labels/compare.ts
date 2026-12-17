/**
 * Clean match, compare mode (prototype): clean a match an analyst already
 * labelled, starting from the analysis as it was, and score the result
 * against the analyst's final labels.
 *
 * `analysisRows` rebuilds the analysis from an analyst session's own rows:
 * every point and shot the vendor gave (`seed` not null) put back to its
 * seeded values, the analyst's additions dropped. A split the analyst made
 * moved vendor shots onto an added point; those go back to the point before
 * it, which is where the split took them from. A combine emptied the point it
 * removed; its strokes go back to it by the vendor rally each was cut from
 * (`rallyOf`), and where that can't be told the empty point is left out and
 * the strokes stay joined: a point with no strokes has no place on the film.
 *
 * `agreement` lines the two up by shot: a vendor shot keeps its row id from
 * seed to publish, so the analyst's point and the cleaner's point that hold
 * the same opening vendor shot are the same rally.
 *
 * Pure, no I/O.
 */

import type { LabelPoint, LabelShot } from "./session";

const live = <T extends { status: string }>(rows: readonly T[]) =>
  rows.filter((r) => r.status !== "deleted");

function seededShot(shot: LabelShot, pointId: string): LabelShot | null {
  if (shot.status === "added") return null;
  const s = shot.seed;
  // A vendor shot seeded before the seed column was backfilled: its values
  // as they stand are the best reading left of the analysis.
  if (s === null) return { ...shot, labelPointId: pointId, status: "kept" };
  return {
    ...shot,
    labelPointId: pointId,
    status: "kept",
    statusBeforeDelete: null,
    deleteReason: null,
    hitter: s.hitter,
    stroke: s.stroke,
    result: s.result,
    resultCalled: false,
    spin: s.spin,
    contactX: s.contact_x,
    contactY: s.contact_y,
    landingX: s.landing_x,
    landingY: s.landing_y,
    videoTime: s.video_time,
    unclear: [],
    tags: [],
  };
}

/**
 * The analysis an analyst session started from, as fresh label rows.
 * `rallyOf`: the vendor rally each stroke was cut from, by stroke id.
 */
export function analysisRows(
  rows: readonly LabelPoint[],
  rallyOf: ReadonlyMap<string, number> = new Map(),
): LabelPoint[] {
  const ordered = [...rows].sort((a, b) => a.pointIndex - b.pointIndex);
  const out: LabelPoint[] = [];
  // Points a combine emptied: removed, and nothing of theirs left on them.
  const emptied = new Set<string>();
  for (const point of ordered) {
    if (point.status === "deleted" && point.shots.length === 0) {
      emptied.add(point.id);
    }
    const seed = point.seed;
    if (point.status === "added" || seed === null) {
      // The analyst's own point: its vendor shots go back to the point it
      // was split from.
      const host = out.at(-1);
      if (!host) continue;
      const back = point.shots
        .map((s) => seededShot(s, host.id))
        .filter((s): s is LabelShot => s !== null);
      host.shots = [...host.shots, ...back].sort(byTime);
      continue;
    }
    out.push({
      ...point,
      pointIndex: out.length,
      setNumber: seed.set_number,
      gameNumber: seed.game_number,
      server: seed.server,
      serveSide: seed.serve_side,
      winner: seed.winner,
      ending: seed.ending,
      endedBy: seed.ended_by,
      errorKind: null,
      gameType: seed.game_type ?? "game",
      status: "unchanged",
      statusBeforeDelete: null,
      checkedAt: null,
      note: null,
      dismissed: [],
      gameStartLocked: false,
      shots: point.shots
        .map((s) => seededShot(s, point.id))
        .filter((s): s is LabelShot => s !== null)
        .sort(byTime),
    });
  }
  for (const point of out) {
    if (emptied.has(point.id)) uncombine(point, out, rallyOf);
  }
  return out
    .filter((p) => !emptied.has(p.id) || p.shots.length > 0)
    .map((p, pointIndex) => ({ ...p, pointIndex }));
}

/** Gives a combined point its own strokes back, out of the point that took them. */
function uncombine(
  point: LabelPoint,
  points: readonly LabelPoint[],
  rallyOf: ReadonlyMap<string, number>,
): void {
  const own = new Set(point.vendorRallyIds);
  const isOwn = (s: LabelShot) => {
    const rally = rallyOf.get(s.id);
    return rally !== undefined && own.has(rally);
  };
  for (const host of points) {
    if (host.id === point.id) continue;
    const back = host.shots.filter(isOwn);
    // All of it: the two were cut from one rally, which says nothing of where.
    if (back.length === 0 || back.length === host.shots.length) continue;
    host.shots = host.shots.filter((s) => !isOwn(s));
    point.shots = [
      ...point.shots,
      ...back.map((s) => ({ ...s, labelPointId: point.id })),
    ].sort(byTime);
  }
}

function byTime(a: LabelShot, b: LabelShot): number {
  return (a.videoTime ?? Infinity) - (b.videoTime ?? Infinity);
}

/** Each live point's game as the bands name it: "set·game-in-set". */
function gamesInSet(points: readonly LabelPoint[]): Map<string, string> {
  const order = new Map<number, number[]>();
  const out = new Map<string, string>();
  for (const p of live(points)) {
    if (p.setNumber === null || p.gameNumber === null) continue;
    const seen = order.get(p.setNumber) ?? [];
    if (!seen.includes(p.gameNumber)) seen.push(p.gameNumber);
    order.set(p.setNumber, seen);
    out.set(p.id, `${p.setNumber}·${seen.indexOf(p.gameNumber) + 1}`);
  }
  return out;
}

export interface Tally {
  agree: number;
  of: number;
}

export interface Agreement {
  /** Live points: the cleaner's, and the analyst's. */
  points: { yours: number; analyst: number };
  /** Analyst points the cleaner has as one point of their own. */
  rallies: Tally;
  winners: Tally;
  endings: Tally;
  games: Tally;
  /** The cleaner's points where something differs, in row order. */
  differences: { pointId: string; what: ("winner" | "ending" | "game")[] }[];
  /** Analyst points the cleaner has no point for (or merged into another). */
  missed: number;
}

/** How far `mine` agrees with `truth`, the analyst's final rows. */
export function agreement(
  mine: readonly LabelPoint[],
  truth: readonly LabelPoint[],
): Agreement {
  const myLive = live(mine);
  const truthLive = live(truth);
  const holder = new Map<string, LabelPoint>();
  for (const p of myLive) {
    for (const s of live(p.shots)) holder.set(s.id, p);
  }
  const myGames = gamesInSet(mine);
  const truthGames = gamesInSet(truth);
  const claimed = new Set<string>();
  const tally = () => ({ agree: 0, of: 0 });
  const rallies = tally();
  const winners = tally();
  const endings = tally();
  const games = tally();
  const diffs = new Map<string, Set<"winner" | "ending" | "game">>();
  let missed = 0;
  for (const t of truthLive) {
    rallies.of += 1;
    winners.of += 1;
    endings.of += 1;
    games.of += 1;
    const opening = live(t.shots).find((s) => s.status !== "added");
    const mineP = opening ? holder.get(opening.id) : undefined;
    if (!mineP || claimed.has(mineP.id)) {
      missed += 1;
      continue;
    }
    claimed.add(mineP.id);
    rallies.agree += 1;
    const what = diffs.get(mineP.id) ?? new Set();
    if (mineP.winner === t.winner) winners.agree += 1;
    else what.add("winner");
    if (mineP.ending === t.ending) endings.agree += 1;
    else what.add("ending");
    if (myGames.get(mineP.id) === truthGames.get(t.id)) games.agree += 1;
    else what.add("game");
    if (what.size > 0) diffs.set(mineP.id, what);
  }
  return {
    points: { yours: myLive.length, analyst: truthLive.length },
    rallies,
    winners,
    endings,
    games,
    differences: myLive
      .filter((p) => diffs.has(p.id))
      .map((p) => ({ pointId: p.id, what: [...(diffs.get(p.id) ?? [])] })),
    missed,
  };
}
