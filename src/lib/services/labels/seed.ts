/**
 * The seed for a hand-labelling session: a job's derived transcript turned into
 * `label_points` / `label_shots`-shaped rows, with every vendor stroke frozen
 * beside the label it seeds.
 *
 * Pure; the writes live in seed-session.ts. Every value is a prefill the
 * labeller overwrites, and the scoring script compares the two joined on the
 * vendor `event_id`. Every row also carries `seed`: its own value fields frozen
 * as written, so the console can reset an edited row and see an edit set back.
 * A row the labeller adds has none.
 *
 * Sides are 'p1'/'p2', p1 = matches.player1_id. Coordinates are copied from the
 * transcript unchanged (metres, near baseline at y = 0).
 */

import {
  metersToCourtFrame,
  parseStrokes,
  uniqueRawStrokes,
  type DerivedShot,
  type RawSplitStepStroke,
  type SplitStepStroke,
  type Transcript,
} from "@/lib/services/splitstep/derivation";
import { rotateServers, type GameServerPoint } from "./game-operations";
import { pullBackSeedServeLandings } from "./serve-autofix";
import { gameServeRepeats } from "./game-serve-order";
import { gameKey } from "./score";
import {
  compareNullsLast,
  isLabelSpin,
  isServeStroke,
  labelSideOf,
  type LabelGameType,
  type LabelSiteRemoval,
  type LabelSpin,
  type MatchScore,
} from "./session";
import { matchTiebreakSet } from "./set-scores";

export type LabelSide = "p1" | "p2";

/** `label_points.ending`, the full CHECK vocabulary. */
export type LabelEnding =
  | "ace"
  | "service_winner"
  | "double_fault"
  | "winner"
  | "error"
  | "let_replayed"
  | "not_a_point";

/** `label_shots.stroke`, the full CHECK vocabulary. */
export type LabelStroke =
  | "first_serve"
  | "second_serve"
  | "forehand"
  | "backhand"
  | "forehand_volley"
  | "backhand_volley"
  | "overhead";

/**
 * `label_shots.result`. `let` is a serve only — the ball clipped the net and
 * the serve is replayed — and is never derived from coordinates: the labeller
 * stores it (edit.ts `letResultError`), and a position edit leaves it alone
 * (shot-derived.ts `positionPatch`).
 */
export type LabelShotResult = "in" | "out" | "net" | "let";

/** `label_points.serve_side`. Never seeded — the labeller sets it. */
export type LabelServeSide = "deuce" | "ad";

/**
 * `label_shots.seed`: a shot's value fields exactly as the seed wrote them,
 * frozen, so the console can tell an edit set back from a real change and
 * reset an edited shot (supabase/migrations/20260928190425_label_rows_seed.sql).
 * `unclear` is not a value and is not in it.
 */
export interface LabelShotSeedValues {
  hitter: LabelSide | null;
  stroke: LabelStroke | null;
  result: LabelShotResult | null;
  /**
   * The vendor's `spin_type`, lower-cased ({@link labelSpin}). Added after
   * the other keys: a stored seed without it reads as null
   * (edit.ts `parseLabelShotSeed`), never as no seed.
   */
  spin: LabelSpin | null;
  contact_x: number | null;
  contact_y: number | null;
  landing_x: number | null;
  landing_y: number | null;
  video_time: number | null;
}

/** `label_points.seed`: the point's own labelled fields, as seeded. */
export interface LabelPointSeedValues {
  set_number: number | null;
  game_number: number | null;
  server: LabelSide | null;
  serve_side: LabelServeSide | null;
  winner: LabelSide | null;
  ending: LabelEnding | null;
  ended_by: LabelSide | null;
  /**
   * The game's type as seeded — `match_tiebreak` for the deciding set the
   * entered score spells as one (set-scores.ts `matchTiebreakSet`), `game`
   * otherwise. Added after the other keys, so a stored seed without it reads
   * as `game`. Read by the opening scorecard alone (scorecard.ts
   * `seededScorePoints`): it is not one of edit.ts's
   * `LABEL_POINT_SEED_FIELDS`, so it never makes a point `edited`, and Reset
   * leaves the row's type where the labeller put it.
   */
  game_type?: LabelGameType;
}

/** One `label_shots` row before it has a session or a point id. */
export interface LabelShotSeed {
  event_id: number;
  /** The raw vendor stroke with this event_id, verbatim. */
  vendor: RawSplitStepStroke;
  status: "kept";
  hitter: LabelSide;
  stroke: LabelStroke | null;
  result: LabelShotResult | null;
  spin: LabelSpin | null;
  contact_x: number | null;
  contact_y: number | null;
  landing_x: number | null;
  landing_y: number | null;
  video_time: number | null;
  unclear: string[];
  /**
   * `hit_after_fault` on a stroke the derivation removed before building the
   * transcript (`droppedShotsByRally`), null on every transcript shot. Not a
   * value field: it is not in `seed`, not measured for `kept`, and no edit
   * can reach it (edit.ts `LABEL_SHOT_EDIT_FIELDS`).
   */
  site_removal: LabelSiteRemoval | null;
  /** The nine value fields above, frozen — what Reset writes back. */
  seed: LabelShotSeedValues;
}

/** One `label_points` row before it has a session id, plus its strokes. */
export interface LabelPointSeed {
  point_index: number;
  vendor_rally_ids: number[];
  set_number: number;
  game_number: number;
  server: LabelSide;
  /** Null when the derivation could not settle who won the point. */
  winner: LabelSide | null;
  ending: LabelEnding | null;
  /** Who struck the last ball; null when no stroke carries a result. */
  ended_by: LabelSide | null;
  /**
   * An ordinary game, except in the set the entered score spells as a
   * 10-point match tiebreak (`matchTiebreakSet`): the vendor's data cannot
   * tell a tiebreak apart, so a 6–6 tiebreak is still the labeller's call,
   * but a deciding set entered as 1–0 is one by the wizard's own convention
   * and seeds as `match_tiebreak`. Carried in `seed` for the opening
   * scorecard; a game-level annotation the `unchanged` comparison and Reset
   * leave alone (edit.ts `LABEL_POINT_SEED_FIELDS`).
   */
  game_type: LabelGameType;
  status: "unchanged";
  /** The point's fields above (serve_side null), frozen for Reset. */
  seed: LabelPointSeedValues;
  /** In video order. Not a column — seed-session.ts attaches the point id. */
  shots: LabelShotSeed[];
}

export interface LabelSeed {
  points: LabelPointSeed[];
}

/**
 * `points.result_type` → `label_points.ending`.
 *
 * The derivation never emits `Ace` (an ace cannot be told from a service
 * winner in the payload — see result-type.ts); `seedEnding` turns the
 * unreturned ones back into aces. It also folds forced errors into
 * `Unforced Error`, which is why every error collapses to the one `error`
 * ending.
 */
export function labelEnding(resultType: string | null): LabelEnding | null {
  if (resultType === null) return null;
  if (resultType === "Ace") return "ace";
  if (resultType === "Service Winner") return "service_winner";
  if (resultType === "Double Fault") return "double_fault";
  if (/winner$/i.test(resultType)) return "winner";
  if (/error$/i.test(resultType)) return "error";
  return null;
}

/**
 * A seeded point's ending: `labelEnding`, except that a service winner whose
 * last kept stroke is the serve, called in, seeds as an `ace` — nothing came
 * back. That is the console's own reading of such a rally (ending-derived.ts
 * `deriveEnding`), so the seed and the "Different ending?" hint agree; the
 * derivation's `Service Winner` only says it could not tell. The landing is
 * not consulted: the call on a serve the server won comes from the score, and
 * a landing a few centimetres wide is tracking noise, not a fault. A return
 * struck and missed stays a service winner. Site-removed strokes are ghosts
 * and do not count as a return.
 */
export function seedEnding(
  resultType: string | null,
  shots: ReadonlyArray<
    Pick<LabelShotSeed, "stroke" | "result" | "site_removal">
  >,
): LabelEnding | null {
  const ending = labelEnding(resultType);
  if (ending !== "service_winner") return ending;
  const last = shots.filter((shot) => shot.site_removal === null).at(-1);
  const unreturnedServe =
    last !== undefined && isServeStroke(last.stroke) && last.result === "in";
  return unreturnedServe ? "ace" : ending;
}

/**
 * `shots.shot_type` → `label_shots.stroke`.
 *
 * The derivation files every volley as a bare `Volley` (transcript.ts's
 * `strokeShotType`), so the side comes from the vendor stroke itself. An
 * overhead-side volley is a smash, which the label vocabulary calls overhead.
 */
export function labelStroke(
  shotType: string | null,
  vendorStrokeSide: unknown,
): LabelStroke | null {
  switch (shotType) {
    case "First Serve":
      return "first_serve";
    case "Second Serve":
      return "second_serve";
    case "Forehand":
      return "forehand";
    case "Backhand":
      return "backhand";
    case "Overhead":
      return "overhead";
    case "Volley": {
      const vendorSide =
        typeof vendorStrokeSide === "string"
          ? vendorStrokeSide.trim().toLowerCase()
          : null;
      if (vendorSide === "forehand") return "forehand_volley";
      if (vendorSide === "backhand") return "backhand_volley";
      if (vendorSide === "overhead") return "overhead";
      return null;
    }
    default:
      return null;
  }
}

/**
 * `shots.result` ('In' / 'Out' / 'Net') → `label_shots.result`. Never `let`:
 * a let is the labeller's call on a serve (edit.ts `letResultError`), so a
 * vendor string that says one — or anything else — seeds as null.
 */
export function labelShotResult(result: string | null): LabelShotResult | null {
  if (result === "In") return "in";
  if (result === "Out") return "out";
  if (result === "Net") return "net";
  return null;
}

/**
 * The vendor stroke's `spin_type` → `label_shots.spin`: lower-cased, and
 * null for anything outside the four the column accepts (the vendor's
 * `None`, or a value it has not used yet). No auto-fix — the seed copies what
 * the vendor said; the labeller corrects it from the video.
 */
export function labelSpin(spinType: unknown): LabelSpin | null {
  if (typeof spinType !== "string") return null;
  const lowered = spinType.trim().toLowerCase();
  return isLabelSpin(lowered) ? lowered : null;
}

/**
 * Who struck the ball that ended the point: the last stroke, in video order,
 * that the derivation gave a result. Phantom swings at a dead ball carry no
 * result and are skipped; a point whose winner never resolved has no results
 * at all and yields null.
 */
export function endedBy(
  shots: ReadonlyArray<Pick<DerivedShot, "result" | "is_player1">>,
): LabelSide | null {
  for (let i = shots.length - 1; i >= 0; i -= 1) {
    if (shots[i].result !== null) return labelSideOf(shots[i].is_player1);
  }
  return null;
}

/** Stable sort by video_time; a stroke without one keeps its place at the end. */
function inVideoOrder<T extends { video_time: number | null }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) =>
    compareNullsLast(a.video_time, b.video_time),
  );
}

/** What the seed reads off a shot, whether the transcript kept it or not. */
type SeedableShot = Pick<
  DerivedShot,
  | "event_id"
  | "is_player1"
  | "shot_type"
  | "result"
  | "contact_x"
  | "contact_y"
  | "landing_x"
  | "landing_y"
  | "video_time"
>;

/** The parsed vendor strokes by `event_id`; one the parse layer dropped is absent. */
function parsedById(
  rawStrokes: readonly RawSplitStepStroke[],
): Map<number, SplitStepStroke> {
  const parsed = new Map<number, SplitStepStroke>();
  for (const stroke of parseStrokes([...rawStrokes]).strokes) {
    parsed.set(stroke.eventId, stroke);
  }
  return parsed;
}

/**
 * The vendor's bounce in the court frame, when the parse layer kept it. The
 * transcript nulls a landing it would not count for stats (a rally ball more
 * than 6 m wide or 14 m long, transcript.ts `rallyLandingUsable`); the labeller
 * judges those balls, so the seed keeps the bounce and only the parse layer's
 * enclosure guard leaves a landing empty.
 */
function parsedLanding(
  stroke: SplitStepStroke | undefined,
): { x: number; y: number } | null {
  if (!stroke || stroke.bounceX === null || stroke.bounceY === null) {
    return null;
  }
  return metersToCourtFrame(stroke.bounceX, stroke.bounceY);
}

/**
 * The strokes the derivation removed before building the transcript (phantom
 * swings between serves, played.ts), per rally, shaped like the shots it kept:
 * the labeller judges that removal, so the seed is one row per vendor stroke.
 * They carry no result; their landing is the vendor's bounce, for the day one
 * is restored.
 *
 * The transcript's own shots supply which vendor label is player 1 and the trim
 * offset on `video_time`.
 */
function droppedShotsByRally(
  transcript: Transcript,
  parsed: ReadonlyMap<number, SplitStepStroke>,
): Map<number, SeedableShot[]> {
  const kept = new Set<number>();
  const isPlayer1 = new Map<string, boolean>();
  let offset: number | null = null;
  for (const point of transcript.points) {
    for (const shot of point.shots) {
      kept.add(shot.event_id);
      const stroke = parsed.get(shot.event_id);
      if (!stroke) continue;
      isPlayer1.set(stroke.playerLabel, shot.is_player1);
      if (offset === null && shot.video_time !== null) {
        offset = shot.video_time - stroke.videoTime;
      }
    }
  }

  const rallies = new Set(transcript.points.map((p) => p.rally_id));
  const dropped = new Map<number, SeedableShot[]>();
  for (const stroke of parsed.values()) {
    if (kept.has(stroke.eventId) || !rallies.has(stroke.rallyId)) continue;
    const hitter = isPlayer1.get(stroke.playerLabel);
    if (hitter === undefined) continue;
    const contact =
      stroke.playerX !== null && stroke.playerY !== null
        ? metersToCourtFrame(stroke.playerX, stroke.playerY)
        : null;
    const landing = parsedLanding(stroke);
    const list = dropped.get(stroke.rallyId) ?? [];
    list.push({
      event_id: stroke.eventId,
      is_player1: hitter,
      shot_type: droppedShotType(stroke),
      result: null,
      contact_x: contact?.x ?? null,
      contact_y: contact?.y ?? null,
      landing_x: landing?.x ?? null,
      landing_y: landing?.y ?? null,
      video_time: stroke.videoTime + (offset ?? 0),
    });
    dropped.set(stroke.rallyId, list);
  }
  return dropped;
}

/** transcript.ts's `strokeShotType`, which a dropped stroke never went through. */
function droppedShotType(stroke: SplitStepStroke): string | null {
  if (stroke.strokeType === "serve") return null;
  if (stroke.strokeType === "volley") return "Volley";
  if (stroke.strokeSide === "forehand") return "Forehand";
  if (stroke.strokeSide === "backhand") return "Backhand";
  if (stroke.strokeSide === "overhead") return "Overhead";
  return null;
}

/** What the seed reads of the match record beside the transcript. */
export interface LabelSeedMatch {
  /** `matches.score`; null when the record has none. */
  score?: MatchScore | null;
  /** `matches.format.best_of`, else 3 — as persist-transcript.ts reads it. */
  bestOf?: number;
}

/** The game shape a point of the match-tiebreak set is seeded with. */
interface MatchTiebreakShape {
  setNumber: number;
  /** The set's first game number: the one game every point of the set takes. */
  gameNumber: number;
  /** Who serves each of the set's points, by `point_number` (`rotateServers`). */
  serverByPoint: Map<number, LabelSide>;
}

/**
 * The deciding set the entered score spells as a 10-point match tiebreak
 * (set-scores.ts `matchTiebreakSet`), with the shape its points take: one
 * game — the set's first game number, so the console's bands and set tally
 * read it as the one match-tiebreak game score.ts scores — and the 1-2-2
 * serve order from the set's first point's server. The vendor cuts a
 * tiebreak into several "games" as the serve changes hands; the seed folds
 * them, as "Make it a match tiebreak" does for a session seeded before this
 * (tiebreak-fold.ts).
 *
 * The rotation sets each point's `server` and nothing else. A point whose
 * strokes contradict that server is NOT switched here as the console's fold
 * would switch it (player-swap.ts `planPlayerSwap`): at seed time the
 * derivation's winner, folded under the entered score, outranks a serve
 * order assumed from the first point, so the contradiction is left for the
 * console's "serve order is off" slot (tiebreak-serve.ts) to put right.
 * Null when the entered score names no match tiebreak or the transcript has
 * no point in that set.
 */
function matchTiebreakShape(
  transcript: Transcript,
  match: LabelSeedMatch,
): MatchTiebreakShape | null {
  const setNumber = matchTiebreakSet(match.score ?? null, match.bestOf ?? 3);
  if (setNumber === null) return null;
  const inSet = transcript.points.filter((p) => p.set_number === setNumber);
  if (inSet.length === 0) return null;
  const first = labelSideOf(inSet[0].server_is_player1);
  const servers = rotateServers(
    inSet.map((p) => ({
      status: "unchanged" as const,
      ending: labelEnding(p.result_type),
    })),
    "match_tiebreak",
    first,
  );
  return {
    setNumber,
    gameNumber: inSet[0].game_number,
    serverByPoint: new Map(
      inSet.map((p, i) => [p.point_number, servers[i]] as const),
    ),
  };
}

/**
 * Build the seed rows for one transcript: one label point per transcript point
 * and one label shot per vendor stroke in that point's rally, the transcript's
 * shots plus the strokes the derivation removed (`droppedShotsByRally`). A
 * stroke the parse layer dropped as unusable is in neither. Throws when a shot
 * has no raw stroke: the transcript and the file were not built from the same
 * payload.
 *
 * `match` — the record's `score` and `best_of` — lets the seed type the
 * deciding set the entered score spells as a match tiebreak
 * (`matchTiebreakShape`); without it every point is an ordinary game.
 *
 * Two autofixes run on the rows before they are returned, each written into
 * the frozen `seed` too: settled serve repeats (`fixSettledServeRepeats`) and
 * in serves' out landings pulled back into the box (serve-autofix.ts).
 */
export function buildLabelSeed(
  transcript: Transcript,
  rawStrokes: readonly RawSplitStepStroke[],
  match: LabelSeedMatch = {},
): LabelSeed {
  const tiebreak = matchTiebreakShape(transcript, match);

  // The copy of a repeated event the parse layer kept, so the frozen vendor
  // row agrees with the stroke the transcript was built from.
  const rawById = new Map<number, RawSplitStepStroke>();
  for (const raw of uniqueRawStrokes(rawStrokes) as RawSplitStepStroke[]) {
    if (raw && typeof raw === "object") rawById.set(raw.event_id, raw);
  }

  // `won_by_player1` reads false for a point whose winner never resolved
  // (`winner === player1` with a null winner), so the fold's own record is the
  // only way to tell "player2 won" from "nobody knows". Unknown seeds null
  // rather than a confident p2.
  const resolved = new Map<number, boolean>();
  for (const settled of transcript.reconciliation.settledWinners) {
    resolved.set(settled.rallyId, settled.winner !== null);
  }

  const parsed = parsedById(rawStrokes);
  const dropped = droppedShotsByRally(transcript, parsed);

  const points = transcript.points.map((point, index): LabelPointSeed => {
    // Written unconditionally: a new session defaults to `marks_enabled`, and
    // the mark is what lets the console tell the site's removal from the
    // labeller's own (`status = 'deleted'`).
    const removed = new Set(
      (dropped.get(point.rally_id) ?? []).map((shot) => shot.event_id),
    );
    const ordered = inVideoOrder<SeedableShot>([
      ...point.shots,
      ...(dropped.get(point.rally_id) ?? []),
    ]);
    const shots = ordered.map((shot): LabelShotSeed => {
      const vendor = rawById.get(shot.event_id);
      if (!vendor) {
        throw new Error(
          `results file has no stroke with event_id ${shot.event_id}`,
        );
      }
      // The transcript's landing when it kept one, else the vendor's bounce.
      const landing =
        shot.landing_x !== null && shot.landing_y !== null
          ? { x: shot.landing_x, y: shot.landing_y }
          : parsedLanding(parsed.get(shot.event_id));
      const values = {
        hitter: labelSideOf(shot.is_player1),
        stroke: labelStroke(shot.shot_type, vendor.stroke_side),
        result: labelShotResult(shot.result),
        // Off the raw stroke, so a transcript shot and a dropped stroke read
        // it the same way (the transcript's `spin_type` is the same string).
        spin: labelSpin(vendor.spin_type),
        contact_x: shot.contact_x,
        contact_y: shot.contact_y,
        landing_x: landing?.x ?? null,
        landing_y: landing?.y ?? null,
        video_time: shot.video_time,
      };
      return {
        event_id: shot.event_id,
        vendor,
        status: "kept",
        ...values,
        unclear: [],
        site_removal: removed.has(shot.event_id) ? "hit_after_fault" : null,
        seed: { ...values },
      };
    });

    const inTiebreak =
      tiebreak !== null && point.set_number === tiebreak.setNumber;
    const row = {
      set_number: point.set_number,
      // One game for the whole match tiebreak, and its 1-2-2 serve order:
      // in the frozen seed too, so the rows read `unchanged` and Reset puts
      // the tiebreak's shape back, not the vendor's split games.
      game_number: inTiebreak ? tiebreak.gameNumber : point.game_number,
      server: inTiebreak
        ? (tiebreak.serverByPoint.get(point.point_number) ??
          labelSideOf(point.server_is_player1))
        : labelSideOf(point.server_is_player1),
      winner: resolved.get(point.rally_id)
        ? labelSideOf(point.won_by_player1)
        : null,
      ending: seedEnding(point.result_type, shots),
      ended_by: endedBy(ordered),
    };
    const game_type: LabelGameType = inTiebreak ? "match_tiebreak" : "game";
    return {
      point_index: index,
      vendor_rally_ids: [point.rally_id],
      ...row,
      game_type,
      status: "unchanged",
      // serve_side is never seeded (the column stays null), but the frozen
      // seed names it so Reset clears a serve side the labeller set. The
      // game type rides along for the opening scorecard (scorecard.ts).
      seed: { ...row, serve_side: null, game_type },
      shots,
    };
  });

  return {
    points: pullBackSeedServeLandings(fixSettledServeRepeats(points)),
  };
}

/**
 * The seed's points with each serve repeat the strokes settle on their own
 * put right (game-serve-order.ts `autofix`): the flagged game's `server`, in
 * the row and in its frozen `seed`, so the row reads `unchanged` and Reset
 * keeps it. Only a repeat that switches nobody qualifies, so no stroke, winner
 * or ending moves. Done here, once, when the session is set up — never by the
 * console on load, so a server the labeller sets later, or puts back with
 * ⌘Z, always stands. A tiebreak the vendor cut into pieces is no repeat here:
 * each piece's serves agree with its own server, which settles nothing.
 */
export function fixSettledServeRepeats(
  points: LabelPointSeed[],
): LabelPointSeed[] {
  const rows = points.map((point): GameServerPoint => ({
    id: String(point.point_index),
    pointIndex: point.point_index,
    status: "unchanged",
    server: point.server,
    setNumber: point.set_number,
    gameNumber: point.game_number,
    serveSide: null,
    winner: point.winner,
    ending: point.ending,
    endedBy: point.ended_by,
    gameType: point.game_type,
    seed: null,
    // A stroke the site removed is a ghost, not a serve.
    shots: point.shots
      .filter((shot) => shot.site_removal === null)
      .map((shot, i) => ({
        id: `${point.point_index}:${i}`,
        eventId: shot.event_id,
        status: "kept",
        statusBeforeDelete: null,
        seed: null,
        hitter: shot.hitter,
        stroke: shot.stroke,
        result: shot.result,
        spin: shot.spin,
        contactX: shot.contact_x,
        contactY: shot.contact_y,
        landingX: shot.landing_x,
        landingY: shot.landing_y,
        videoTime: shot.video_time,
      })),
  }));
  const servers = new Map<string, LabelSide>();
  for (const repeat of gameServeRepeats(rows, undefined, {
    byStrokes: true,
  })) {
    if (repeat.autofix) servers.set(gameKey(repeat.game), repeat.expected);
  }
  if (servers.size === 0) return points;
  return points.map((point) => {
    const server = servers.get(
      gameKey({ setNumber: point.set_number, gameNumber: point.game_number }),
    );
    return server === undefined
      ? point
      : { ...point, server, seed: { ...point.seed, server } };
  });
}
