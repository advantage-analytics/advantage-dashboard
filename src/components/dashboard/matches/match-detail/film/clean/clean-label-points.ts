/**
 * Clean match (prototype): the match's points as the label console's rows,
 * and back.
 *
 * The cleaning drawer is the label console's own rail (`LabelBlackRail`), so
 * it reads `LabelPoint`s, and its checks, scores and derivations are the
 * console's. The film around it — stops, scoreboard, court — reads
 * `MatchPoint`s. `toLabelPoints` seeds the one from the other once per visit,
 * and `toMatchPoints` reads the edited rows back for the film, returning the
 * original objects for every point and shot nobody touched so nothing
 * downstream re-renders for nothing.
 *
 * Pure, no I/O. `MatchPoint` is imported as a type only: its module is the
 * server loader.
 */

import { readFormatAdScoring } from "@/lib/services/labels/ad-scoring";
import { playedOffVideo, settledEnding } from "./clean-checks";
import { isUnseen } from "./clean-unseen";
import { NOT_A_POINT } from "./not-a-point";
import { winnerSettledByHand } from "@/lib/services/labels/ending-derived";
import {
  countedServeIndex,
  splitPointStrokes,
} from "@/lib/services/labels/apply";
import type { LabelScores } from "@/lib/services/labels/score";
import { labelShotValues } from "@/lib/services/labels/edit";
import { POINT_TAIL_SECONDS } from "@/lib/services/labels/playback";
import { shotPlacement } from "@/lib/services/labels/shot-derived";
import { GAME_RIGHT_KEY } from "@/lib/services/labels/suggestions";
import { filledLanding } from "@/lib/services/labels/volley-link";
import {
  isNonPointEnding,
  isServeStroke,
  liveShotsInOrder,
} from "@/lib/services/labels/session";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import {
  labelEnding,
  labelShotResult,
  labelSpin,
  labelStroke,
} from "@/lib/services/labels/seed";
import type {
  LabelEnding,
  LabelPoint,
  LabelServeSide,
  LabelShot,
  LabelShotResult,
  LabelSide,
  LabelStroke,
} from "@/lib/services/labels/session";
import {
  BASELINE_M,
  serveCourtSide,
} from "@/lib/services/splitstep/derivation/court";
import { SIDE_DEAD_ZONE_M } from "@/lib/services/splitstep/derivation/flags";

const sideOf = (isPlayer1: boolean): LabelSide => (isPlayer1 ? "p1" : "p2");

/** "in" / "IN" / "In" → "In": the vendor's casing varies. */
function titleCase(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  return v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() : null;
}

function strokeOf(shot: MatchShot): LabelStroke | null {
  // The film's rows say "Volley" with no side; the console needs one. Read
  // it as a forehand volley, which the cleaner can change.
  if (shot.shotType === "Volley") return "forehand_volley";
  return labelStroke(shot.shotType, null);
}

function toLabelShot(shot: MatchShot, pointId: string): LabelShot {
  const values = {
    hitter: sideOf(shot.isPlayer1),
    stroke: strokeOf(shot),
    result: labelShotResult(titleCase(shot.result)) as LabelShotResult | null,
    spin: labelSpin(shot.spinType),
    contact_x: shot.contactX,
    contact_y: shot.contactY,
    landing_x: shot.landingX,
    landing_y: shot.landingY,
    video_time: shot.videoTime,
  };
  return {
    id: shot.id,
    labelPointId: pointId,
    eventId: shot.shotNumber,
    afterEventId: null,
    status: "kept",
    statusBeforeDelete: null,
    deleteReason: null,
    hitter: values.hitter,
    stroke: values.stroke,
    result: values.result,
    resultCalled: false,
    spin: values.spin,
    contactX: shot.contactX,
    contactY: shot.contactY,
    landingX: shot.landingX,
    landingY: shot.landingY,
    videoTime: shot.videoTime,
    unclear: [],
    tags: [],
    siteRemoval: null,
    siteRemovalRestoredAt: null,
    seed: values,
  };
}

/** The side whose ball ended the rally: the last shot with a result. */
function endedByOf(shots: readonly LabelShot[]): LabelSide | null {
  for (let i = shots.length - 1; i >= 0; i -= 1) {
    if (shots[i].result !== null) return shots[i].hitter;
  }
  return null;
}

/** The point ended on its return, struck by the receiver and missed. */
function missedReturn(
  point: Pick<MatchPoint, "serverIsPlayer1">,
  shots: readonly LabelShot[],
): boolean {
  const last = shots.at(-1);
  const serve = shots.at(-2);
  return (
    (last?.result === "out" || last?.result === "net") &&
    !isServeStroke(last.stroke) &&
    isServeStroke(serve?.stroke) &&
    last.hitter !== sideOf(point.serverIsPlayer1)
  );
}

function endingOf(
  point: MatchPoint,
  shots: readonly LabelShot[],
): LabelEnding | null {
  // "Let" with no flag: saved here before the save wrote one (2026-12-23).
  if (point.letReplayed || point.resultType === "Let") return "let_replayed";
  const ending = labelEnding(point.resultType || null);
  // A serve touched and missed is the server's service winner. A match
  // analysed before 0.8.5 of the derivation (2026-10-18) still stores it as
  // the returner's error.
  if (ending === "error" && missedReturn(point, shots)) return "service_winner";
  if (ending !== "service_winner") return ending;
  // An unreturned serve is an ace, as the seed reads it (`seedEnding`).
  const last = shots.at(-1);
  const unreturned =
    last !== undefined &&
    (last.stroke === "first_serve" || last.stroke === "second_serve") &&
    last.result === "in";
  return unreturned ? "ace" : ending;
}

/**
 * The match's tiebreak games, by "set-game". A set's thirteenth game is one;
 * so is any game with a point played at a score no ordinary game has (3–2,
 * 5–5: a tiebreak counts points), which is how a tiebreak a cleaning made
 * reads once it is saved. That game is a match tiebreak when it is its set's
 * first: a deciding set played as one.
 */
function tiebreakGamesOf(
  points: readonly MatchPoint[],
): Map<string, "tiebreak" | "match_tiebreak"> {
  const ordinary = new Set(["0", "15", "30", "40", "AD"]);
  const games = new Map<string, "tiebreak" | "match_tiebreak">();
  for (const point of points) {
    const key = `${point.setNumber}-${point.gameNumber}`;
    if (games.has(key)) continue;
    const score = (point.pointScoreRaw ?? point.pointScore ?? "").toUpperCase();
    const counted = score
      .split("-")
      .some((part) => /^\d+$/.test(part) && !ordinary.has(part));
    if (point.gameNumber === 13 || counted) {
      games.set(key, point.gameNumber === 1 ? "match_tiebreak" : "tiebreak");
    }
  }
  return games;
}

/** A check an earlier cleaning saved: when is not kept, only that it was. */
const SAVED_CHECK = "1970-01-01T00:00:00.000Z";

/**
 * A point checked before a check's ending was saved: it is stored as checked
 * with no ending. Its strokes say how it ended wherever they agree with the
 * winner it was saved with; anywhere else it is to check again.
 */
export function withCheckedEnding(row: LabelPoint): LabelPoint {
  if (row.checkedAt === null || row.ending !== null) return row;
  if (playedOffVideo(row)) return row;
  const now = settledEnding(row);
  if (!now || now.winner !== row.winner) return { ...row, checkedAt: null };
  const { ending, endedBy } = now;
  return {
    ...row,
    ending,
    endedBy,
    seed: row.seed && { ...row.seed, ending, ended_by: endedBy },
  };
}

/**
 * The checked points whose store does not say how they ended as the rows do,
 * in order: ones `withCheckedEnding` filled in, and aces an earlier save left
 * stored as the analysis's service winner. The next save writes them
 * (`planCleanSave`).
 */
export function filledEndings(
  seeded: readonly LabelPoint[],
  source: readonly Pick<MatchPoint, "id" | "resultType">[],
): string[] {
  const stored = new Map(source.map((p) => [p.id, p.resultType]));
  return seeded
    .filter(
      (row) =>
        row.checkedAt !== null &&
        row.ending !== null &&
        !isNonPointEnding(row.ending) &&
        stored.has(row.id) &&
        (!stored.get(row.id) ||
          (row.ending === "ace" && stored.get(row.id) === "Service Winner")),
    )
    .map((row) => row.id);
}

/** The match's points as label rows, seeded: every status unchanged. */
export function toLabelPoints(points: readonly MatchPoint[]): LabelPoint[] {
  const tiebreaks = tiebreakGamesOf(points);
  return points.map((point, index) => {
    const shots = [...(point.shots ?? [])]
      .sort((a, b) => a.shotNumber - b.shotNumber)
      .map((shot) => toLabelShot(shot, point.id));
    const server = sideOf(point.serverIsPlayer1);
    const winner =
      point.wonByPlayer1 === null ? null : sideOf(point.wonByPlayer1);
    const ending = endingOf(point, shots);
    const endedBy = endedByOf(shots);
    const result = point.resultType ?? "";
    const row: LabelPoint = {
      id: point.id,
      pointIndex: index,
      vendorRallyIds: [],
      setNumber: point.setNumber,
      gameNumber: point.gameNumber,
      server,
      serveSide: null,
      winner,
      ending,
      endedBy,
      errorKind: /unforced/i.test(result)
        ? "unforced"
        : /forced/i.test(result)
          ? "forced"
          : null,
      gameType:
        tiebreaks.get(`${point.setNumber}-${point.gameNumber}`) ?? "game",
      status: "unchanged",
      statusBeforeDelete: null,
      checkedAt: point.cleaned ? SAVED_CHECK : null,
      note: null,
      dismissed: point.gameSettled ? [GAME_RIGHT_KEY] : [],
      gameStartLocked: false,
      seed: {
        set_number: point.setNumber,
        game_number: point.gameNumber,
        server,
        serve_side: null,
        winner,
        ending,
        ended_by: endedBy,
      },
      shots,
    };
    return result ? row : withCheckedEnding(row);
  });
}

const STROKE_NAME: Record<LabelStroke, string> = {
  first_serve: "First Serve",
  second_serve: "Second Serve",
  forehand: "Forehand",
  backhand: "Backhand",
  forehand_volley: "Volley",
  backhand_volley: "Volley",
  overhead: "Overhead",
};

function resultTypeOf(point: LabelPoint, fallback: string): string {
  const live = point.shots.filter((s) => s.status !== "deleted");
  const lastBy = [...live]
    .reverse()
    .find((s) => s.result !== null && s.hitter === point.endedBy);
  const stroke = lastBy?.stroke ? STROKE_NAME[lastBy.stroke] : null;
  switch (point.ending) {
    case "ace":
      return "Ace";
    case "service_winner":
      return "Service Winner";
    case "double_fault":
      return "Double Fault";
    case "winner":
      return stroke ? `${stroke} Winner` : "Winner";
    case "error": {
      // Forced or unforced is its own step: where nobody has said, nor do we.
      const kind =
        point.errorKind === "forced"
          ? "Forced Error"
          : point.errorKind === "unforced"
            ? "Unforced Error"
            : "Error";
      return stroke ? `${stroke} ${kind}` : kind;
    }
    case "not_a_point":
      return NOT_A_POINT;
    default:
      // Nothing of it was seen, so not what the analysis called it either.
      return playedOffVideo(point) ? "" : fallback;
  }
}

/**
 * The scores an edit moved, written onto the film's points so the list and
 * the board call them as they now stand. Only where the rows' own count moved
 * (`now` against `was`): elsewhere the analysis's score stands, as read.
 * With no `was` the rows are not the match's own (compare mode) and the film
 * has no score for any of them, so every one is written, the sets' too.
 * `recount` writes the games before each point everywhere: a match an
 * earlier check edited holds that check's count, not the analysis's reading.
 */
export function withMovedScores(
  points: readonly MatchPoint[],
  was: LabelScores | null,
  now: LabelScores,
  recount = false,
): MatchPoint[] {
  const games = (scores: LabelScores) =>
    new Map(scores.games.map((g) => [`${g.setNumber}-${g.gameNumber}`, g]));
  const wasGames = was ? games(was) : null;
  const nowGames = games(now);
  const setsBefore = was ? null : setsBeforeOf(now);
  return points.map((point) => {
    const before = was?.points.get(point.id)?.scoreBefore ?? null;
    const after = now.points.get(point.id)?.scoreBefore ?? null;
    const key = `${point.setNumber}-${point.gameNumber}`;
    const gameBefore = wasGames?.get(key)?.gamesBefore;
    const gameAfter = nowGames.get(key)?.gamesBefore;
    // Counted from 1 in each set, as the match's own points are and as the
    // checks name a game: the rows keep the numbers they were cut with.
    const inSet = nowGames.get(key)?.gameInSet;
    let next =
      inSet !== undefined && inSet !== point.gameNumber
        ? { ...point, gameNumber: inSet }
        : point;
    // Where the count moved, and where the analysis read no score at all (a
    // point played before its score stream began): the count is all there is.
    if (after !== null && (after !== before || point.pointScoreRaw === null)) {
      const raw = after.replace("–", "-").replace(/\bAd\b/, "AD");
      next = { ...next, pointScore: raw, pointScoreRaw: raw };
    }
    if (
      gameAfter &&
      (recount || gameAfter !== gameBefore || point.gameScoreRaw === null)
    ) {
      // The rows count player 1 first; the film's points, the server.
      const pair = gameAfter.split("–");
      const raw = (point.serverIsPlayer1 ? pair : pair.reverse()).join("-");
      next = { ...next, gameScore: raw, gameScoreRaw: raw };
    }
    const sets = setsBefore?.get(point.setNumber);
    if (sets) {
      const pair = point.serverIsPlayer1 ? sets : [sets[1], sets[0]];
      next = { ...next, setScore: pair.join("-") };
    }
    return next;
  });
}

/** Sets won before each set, player 1 first, by who leads its last game's count. */
function setsBeforeOf(scores: LabelScores): Map<number, [number, number]> {
  const last = new Map(scores.games.map((g) => [g.setNumber, g]));
  const out = new Map<number, [number, number]>();
  const won: [number, number] = [0, 0];
  for (const [set, game] of [...last].sort(([a], [b]) => a - b)) {
    out.set(set, [...won]);
    const [p1, p2] = game.gamesBefore.split("–").map(Number);
    const lead =
      p1 + (game.winner === "p1" ? 1 : 0) - p2 - (game.winner === "p2" ? 1 : 0);
    if (lead !== 0) won[lead > 0 ? 0 : 1] += 1;
  }
  return out;
}

function toMatchShot(shot: LabelShot, original: MatchShot): MatchShot {
  const moved =
    shot.contactX !== original.contactX ||
    shot.contactY !== original.contactY ||
    shot.landingX !== original.landingX ||
    shot.landingY !== original.landingY;
  return {
    ...original,
    isPlayer1: shot.hitter === null ? original.isPlayer1 : shot.hitter === "p1",
    shotType: shot.stroke ? STROKE_NAME[shot.stroke] : original.shotType,
    spinType: shot.spin ? titleCase(shot.spin) : original.spinType,
    // A ball that was moved went somewhere else: read where, as the list does.
    zone: moved
      ? (shotPlacement(labelShotValues(shot)) ?? original.zone)
      : original.zone,
    result: shot.result ? titleCase(shot.result) : original.result,
    contactX: shot.contactX,
    contactY: shot.contactY,
    landingX: shot.landingX,
    landingY: shot.landingY,
  };
}

/**
 * A shot as Check match shows it, `next` being the live stroke after it: one
 * taken out of the air with no landing of its own landed where the volley or
 * overhead met it (`filledLanding`), as the console draws it, so its direction
 * reads and its dot is there to move. Only drawn: nothing is stored, and the
 * film being watched never shows a bounce that did not happen.
 */
export function withAirLanding(
  film: MatchShot,
  shot: LabelShot,
  next: LabelShot | null,
): MatchShot {
  const at = filledLanding(shot, next);
  if (!at) return film;
  const values = { ...labelShotValues(shot), landing_x: at.x, landing_y: at.y };
  return {
    ...film,
    landingX: at.x,
    landingY: at.y,
    zone: shotPlacement(values) ?? film.zone,
  };
}

/** A stroke the film has none for (added in the room; compare mode), from its row. */
function addedMatchShot(shot: LabelShot, number: number): MatchShot {
  return {
    id: shot.id,
    shotNumber: number,
    isPlayer1: shot.hitter !== "p2",
    shotType: shot.stroke ? STROKE_NAME[shot.stroke] : null,
    spinType: shot.spin ? titleCase(shot.spin) : null,
    // Where it went, where its positions say: in compare mode every shot.
    zone: shotPlacement(labelShotValues(shot)),
    result: shot.result ? titleCase(shot.result) : null,
    videoTime: shot.videoTime,
    bounceVideoTime: null,
    contactX: shot.contactX,
    contactY: shot.contactY,
    landingX: shot.landingX,
    landingY: shot.landingY,
  };
}

/**
 * The edited rows read back for the film. `seeded` is what `toLabelPoints`
 * returned: a row (or shot) still the same object as there comes back as the
 * original `MatchPoint` (or `MatchShot`) — unless the rows' shape changed (a
 * split point), when every point is renumbered in row order.
 *
 * A shot keeps its original wherever it now sits (a split moves shots to a
 * new point); a shot added in the room is drawn from its row alone. A point
 * split off another borrows that point's fields for what the rows do not
 * hold (scores, flags), and its own shots' times.
 */
export function toMatchPoints(
  rows: readonly LabelPoint[],
  seeded: readonly LabelPoint[],
  source: readonly MatchPoint[],
): MatchPoint[] {
  const seededById = new Map(seeded.map((p) => [p.id, p]));
  const sourceById = new Map(source.map((p) => [p.id, p]));
  const seededShots = new Map(
    seeded.flatMap((p) => p.shots.map((s) => [s.id, s] as const)),
  );
  const shotById = new Map(
    source.flatMap((p) => (p.shots ?? []).map((s) => [s.id, s] as const)),
  );
  const reshaped = rows.some(
    (r) => !sourceById.has(r.id) || r.status === "deleted",
  );
  // The stretch of film each analysed stroke's own point ran for: a point
  // that took strokes in (combined) runs as long as the points they came from.
  const spanByShot = new Map<string, { start: number; end: number }>();
  for (const p of source) {
    if (p.videoTime === null || p.duration === null) continue;
    const span = { start: p.videoTime, end: p.videoTime + p.duration };
    for (const s of p.shots ?? []) spanByShot.set(s.id, span);
  }
  const out: MatchPoint[] = [];
  let previous: MatchPoint | null = null;
  // A point combined into its neighbour is a tombstone: the film skips it.
  const live = rows.filter((r) => r.status !== "deleted");
  for (const [index, row] of live.entries()) {
    const original = sourceById.get(row.id) ?? null;
    if (original && seededById.get(row.id) === row && !reshaped) {
      // An ending filled in as the rows were seeded (`withCheckedEnding`).
      const filled = !original.resultType && row.ending !== null;
      out.push(
        filled ? { ...original, resultType: resultTypeOf(row, "") } : original,
      );
      previous = original;
      continue;
    }
    const template = original ?? previous ?? source[0];
    if (!template) continue;
    const shots = orderedLive(row.shots).map((s, i) => {
      const was = shotById.get(s.id);
      if (!was) return addedMatchShot(s, i + 1);
      return seededShots.get(s.id) === s ? was : toMatchShot(s, was);
    });
    const first = shots.find((s) => s.videoTime !== null)?.videoTime ?? null;
    const spans = shots.flatMap((s) => spanByShot.get(s.id) ?? []);
    const own =
      original && template.videoTime !== null && template.duration !== null
        ? [
            {
              start: template.videoTime,
              end: template.videoTime + template.duration,
            },
          ]
        : [];
    const covered = [...own, ...spans];
    const starts = covered.map((span) => span.start);
    const videoTime = original
      ? starts.length > 0
        ? Math.min(...starts)
        : template.videoTime
      : // One with no shot at all is nowhere on the film.
        (first ?? (shots.length === 0 ? null : template.videoTime));
    const ends = covered.map((span) => span.end);
    // A stroke the cleaner deletes off the end takes its stretch of film
    // with it, as in the labelling console: the point then runs to its last
    // stroke left, plus the console's tail, and never past where it ran
    // before. Not one the site had already taken out: nothing changed there.
    const lastLeft = Math.max(
      ...shots.flatMap((s) => (s.videoTime === null ? [] : [s.videoTime])),
    );
    const cutOff =
      Number.isFinite(lastLeft) &&
      row.shots.some(
        (s) =>
          s.status === "deleted" &&
          seededShots.get(s.id)?.status !== "deleted" &&
          s.videoTime !== null &&
          s.videoTime > lastLeft,
      );
    const end =
      ends.length === 0
        ? null
        : cutOff
          ? Math.min(Math.max(...ends), lastLeft + POINT_TAIL_SECONDS)
          : Math.max(...ends);
    const duration =
      videoTime !== null && end !== null
        ? Math.max(0, end - videoTime)
        : template.duration;
    const serverIsPlayer1 =
      row.server === null ? template.serverIsPlayer1 : row.server === "p1";
    // The stored count holds only while the strokes it counted do: a point
    // that took one in (added, combined) kept a length of 1 and read "Ace".
    const sameRally =
      original !== null &&
      seededById.get(row.id)?.shots === row.shots &&
      original.serverIsPlayer1 === serverIsPlayer1;
    const point: MatchPoint = {
      ...template,
      id: row.id,
      pointNumber: reshaped ? index + 1 : template.pointNumber,
      setNumber: row.setNumber ?? template.setNumber,
      gameNumber: row.gameNumber ?? template.gameNumber,
      serverIsPlayer1,
      shots,
      offVideo: isUnseen(row),
      rallyLength: sameRally
        ? original.rallyLength
        : playedLength(row, sideOf(serverIsPlayer1)),
      videoTime,
      duration,
      saved: original ? template.saved : false,
      savedBy: original ? template.savedBy : [],
      wonByPlayer1:
        row.winner === null ? template.wonByPlayer1 : row.winner === "p1",
      resultType: resultTypeOf(row, original ? template.resultType : ""),
      letReplayed: row.ending === "let_replayed" || undefined,
      // Ticked, or settled by its last ball: a person's word, not an estimate.
      winnerGuessed:
        template.winnerGuessed &&
        row.checkedAt === null &&
        !winnerSettledByHand(row),
    };
    out.push(point);
    previous = point;
  }
  return out;
}

/**
 * How many shots the rally ran, counted as a save counts them
 * (`buildAppliedRows`): from the serve that counted, so no fault and no let.
 */
function playedLength(row: LabelPoint, server: LabelSide): number {
  const { played } = splitPointStrokes(liveShotsInOrder(row, true), server);
  return played.length - Math.max(countedServeIndex(played, server), 0);
}

function orderedLive(shots: readonly LabelShot[]): LabelShot[] {
  return shots.filter((s) => s.status !== "deleted");
}

/**
 * The side each point's opening serve was hit from, read off where the
 * analysis placed the server: what the console's marks take from the vendor
 * file as `LabelMarks.serveSides`, so "Wrong side for the score" and "Same
 * side twice" fire in the room too. Label contacts sit `BASELINE_M` up the
 * length from the vendor's frame, and a contact inside the centre mark's dead
 * zone says nothing (`serveCourtSide`, as the console reads a placed serve).
 */
export function serveSidesOf(
  rows: readonly LabelPoint[],
): Record<string, LabelServeSide> {
  const out: Record<string, LabelServeSide> = {};
  for (const point of rows) {
    const serve = point.shots.find(
      (s) =>
        s.status !== "deleted" &&
        (s.stroke === "first_serve" || s.stroke === "second_serve"),
    );
    if (!serve || serve.contactX === null || serve.contactY === null) continue;
    if (Math.abs(serve.contactX) < SIDE_DEAD_ZONE_M) continue;
    const side = serveCourtSide(serve.contactX, serve.contactY - BASELINE_M);
    if (side) out[point.id] = side;
  }
  return out;
}

/**
 * Whether the match plays ad games, read off its points: a game of more than
 * seven points can only be an ad game. No-ad otherwise, the college default.
 * Only for a match whose record does not say (`Match.adScoring`).
 */
export function readsAsAdScoring(points: readonly MatchPoint[]): boolean {
  const lengths = new Map<string, number>();
  for (const p of points) {
    if (p.gameNumber === 13) continue;
    const key = `${p.setNumber}-${p.gameNumber}`;
    lengths.set(key, (lengths.get(key) ?? 0) + 1);
  }
  return [...lengths.values()].some((n) => n > 7);
}

/**
 * The scoring a match's stored points were counted with: its record's word,
 * else read off the points. A save's `sourceKey` is made with this on both
 * sides, so they cannot differ.
 */
export function countedAsAdScoring(
  format: unknown,
  points: readonly MatchPoint[],
): boolean {
  return readFormatAdScoring(format) ?? readsAsAdScoring(points);
}
