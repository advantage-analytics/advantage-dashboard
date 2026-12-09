import type { MatchPoint } from "@/lib/data/match-points-server";
import {
  positionCourtOf,
  positionsTrusted,
  type ServiceCourt,
  type ServiceCourtShot,
  type ServiceCourtSource,
} from "@/lib/data/service-court";

/**
 * Point-score reading for the match filters — pure, no React.
 *
 * Every score here is SERVER-FIRST, the way `points.point_score` has always
 * been stored ("30-40" is server 30, returner 40; see
 * `services/splitstep/derivation/scores.ts`) and the score BEFORE the point
 * was played.
 */

/* ── Formerly `film/filters/types.ts`, before the old film filter model was
 * deleted (T8) ──────────────────────────────────────────────────────────── */

function scoreParts(
  point: Pick<MatchPoint, "pointScore">,
): [string, string] | null {
  const parts = (point.pointScore ?? "").split("-");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return [parts[0], parts[1]];
}

/** 40-40 (and the parser's rarer AD-AD) — nobody is a point from the game. */
export function isDeucePoint(point: Pick<MatchPoint, "pointScore">): boolean {
  const parts = scoreParts(point);
  if (!parts) return false;
  const [a, b] = parts;
  return (a === "40" && b === "40") || (a === "AD" && b === "AD");
}

/** Somebody wins the game with this point: an advantage, or exactly one 40. */
export function isGamePoint(point: Pick<MatchPoint, "pointScore">): boolean {
  const parts = scoreParts(point);
  if (!parts) return false;
  const [a, b] = parts;
  if (a === "AD" && b === "AD") return false;
  if (a === "AD" || b === "AD") return true;
  return (a === "40") !== (b === "40");
}

const RUNG: Record<string, number> = {
  "0": 0,
  "15": 1,
  "30": 2,
  "40": 3,
  AD: 4,
};

/** The rungs of a point's score, or null when it does not read as a game
 *  score (a tiebreak count, a score never recorded, a match with none). */
function rungsOf(
  point: Pick<MatchPoint, "pointScore"> & { pointScoreRaw?: string | null },
  hasPointScore: boolean,
): [number, number] | null {
  if (!hasPointScore || point.pointScoreRaw === null) return null;
  const parts = point.pointScore.split("-").map((p) => p.trim().toUpperCase());
  const a = RUNG[parts[0] ?? ""];
  const b = RUNG[parts[1] ?? ""];
  return a !== undefined && b !== undefined ? [a, b] : null;
}

/**
 * Which service court the SCORE says a point was played from — the fallback
 * for a point whose serve positions say nothing ({@link courtFactsOf}).
 *
 * Tennis alternates courts every point of a game, starting in the deuce
 * court, so with a real point score the answer is the parity of the rungs
 * (0-0, 15-15, 30-0 and 40-40 are deuce; 15-0, 30-15, AD-40 are ad). Without
 * one, the point's index within its game gives the same parity — a let or a
 * replayed point would shift it, which is the accepted approximation.
 *
 * A point whose score was never recorded (`pointScoreRaw` null) takes the
 * index too: the loader fills it in as "0-0", which would read as deuce
 * every time.
 */
export function courtSideOf(
  point: Pick<MatchPoint, "pointScore"> & { pointScoreRaw?: string | null },
  indexInGame: number,
  hasPointScore: boolean,
): ServiceCourt {
  return courtByScore(rungsOf(point, hasPointScore), indexInGame);
}

function courtByScore(
  rungs: readonly [number, number] | null,
  indexInGame: number,
): ServiceCourt {
  const n = rungs ? rungs[0] + rungs[1] : indexInGame;
  return n % 2 === 0 ? "deuce" : "ad";
}

type CourtSidePoints = readonly (Pick<
  MatchPoint,
  "pointScore" | "setNumber" | "gameNumber"
> & {
  pointScoreRaw?: string | null;
  shots?: readonly ServiceCourtShot[];
})[];

/** One point's service court and how it was decided. */
export interface CourtFact {
  court: ServiceCourt;
  /** `contact` or `landing` when the serve's position decided it, else `score`. */
  source: ServiceCourtSource;
  /**
   * The position decided the court, the score is readable and is NOT 40-40,
   * and the score says the other court. No returner chose that (only the
   * no-ad deciding point is theirs to place), so the record is missing a
   * point, repeats one, or has the score wrong.
   */
  mismatch: boolean;
}

// Keyed by array identity, never by content: every caller passes the same
// whole-match array (`applyMatchFilters`, `optionAvailability`, and every
// `FilmCut` a card composes over it), so a card that lays several cuts over
// one match — `head-to-head-card.tsx`'s `counts`, up to three per row — walks
// this O(n) derivation once instead of once per cut. The match array is never
// mutated in place, only replaced, so a stale entry is never observable.
const courtFactsCache = new WeakMap<CourtSidePoints, CourtFact[]>();
const courtSidesCache = new WeakMap<CourtSidePoints, ServiceCourt[]>();

/**
 * The service court of every point with what decided it, index-aligned with
 * `points` (which must be ONE match in match order — the running index within
 * a game and the frame check below both depend on it).
 *
 * Where the server stood decides (`positionCourtOf`: the bounce of a serve
 * that landed in, then the serve's contact); the score ({@link courtSideOf})
 * only when the serve says nothing. A match whose positions contradict its own score on most points
 * (`positionsTrusted`) keeps the score throughout. Ask's `ask.points.court`
 * and `ask.point_plays.court` are the same rule
 * (`ask_private.point_courts()`, 20261208034833_point_service_courts.sql).
 */
export function courtFactsOf(points: CourtSidePoints): CourtFact[] {
  const cached = courtFactsCache.get(points);
  if (cached) return cached;
  const hasPointScore = points.some((p) => p.pointScore !== "0-0");
  let gameKey = "";
  let indexInGame = 0;
  let comparable = 0;
  let agreeing = 0;
  const read = points.map((point) => {
    const key = `${point.setNumber}-${point.gameNumber}`;
    if (key !== gameKey) {
      gameKey = key;
      indexInGame = 0;
    } else {
      indexInGame += 1;
    }
    const rungs = rungsOf(point, hasPointScore);
    const byScore = courtByScore(rungs, indexInGame);
    const position = positionCourtOf(point.shots);
    // 40-40 (and the parser's rarer AD-AD) is the returner's to place under
    // no-ad scoring; any other readable score fixes the court.
    const scoreFixesCourt =
      rungs !== null &&
      !(rungs[0] === rungs[1] && (rungs[0] === 3 || rungs[0] === 4));
    if (position && scoreFixesCourt) {
      comparable += 1;
      if (position.court === byScore) agreeing += 1;
    }
    return { byScore, position, scoreFixesCourt };
  });
  const trusted = positionsTrusted(comparable, agreeing);
  const facts = read.map(
    ({ byScore, position, scoreFixesCourt }): CourtFact => {
      if (!trusted || !position) {
        return { court: byScore, source: "score", mismatch: false };
      }
      return {
        court: position.court,
        source: position.source,
        mismatch: scoreFixesCourt && position.court !== byScore,
      };
    },
  );
  courtFactsCache.set(points, facts);
  return facts;
}

/**
 * The service court of every point, index-aligned with `points` — the court
 * axis `applyMatchFilters` walks. {@link courtFactsOf} without the audit
 * fields.
 */
export function courtSidesOf(points: CourtSidePoints): ServiceCourt[] {
  const cached = courtSidesCache.get(points);
  if (cached) return cached;
  const courts = courtFactsOf(points).map((fact) => fact.court);
  courtSidesCache.set(points, courts);
  return courts;
}

/* ── The Points grid ────────────────────────────────────────────────────── */

/**
 * The Score › Points grid, server-first, in the order the panel lays it out.
 * Only real game scores: "0-Ad", "Ad-Ad" and tiebreak counts are not options.
 */
export const POINT_SCORE_OPTIONS = [
  "0-0",
  "15-0",
  "30-0",
  "40-0",
  "0-15",
  "15-15",
  "30-15",
  "40-15",
  "0-30",
  "15-30",
  "30-30",
  "40-30",
  "0-40",
  "15-40",
  "30-40",
  "40-40",
  "Ad-40",
  "40-Ad",
] as const;

export type PointScoreOption = (typeof POINT_SCORE_OPTIONS)[number];

const GRID = new Set<string>(POINT_SCORE_OPTIONS);

const RUNG_LABEL: Record<string, string> = {
  "0": "0",
  "15": "15",
  "30": "30",
  "40": "40",
  AD: "Ad",
};

/**
 * A raw `points.point_score` as a Points-grid value, or null when it is not
 * one. Trims, tolerates spaces around the dash, and spells the advantage "Ad"
 * whatever its case ("AD-40", "ad - 40" → "Ad-40").
 *
 * Never a match — null:
 *   - an unknown score (`null`/`undefined`/empty). `MatchPoint.pointScore` is
 *     defaulted to "0-0", so this must be given `pointScoreRaw`, never it;
 *   - a tiebreak count — any number outside 0/15/30/40 ("5-1", "3-3");
 *   - any point of a 6-6 game, which is the tiebreak even when its first
 *     point's count happens to read "0-0" (`gameScore`, when given);
 *   - a pair the grid does not offer ("0-Ad", "Ad-Ad").
 */
export function normalizePointScore(
  raw: string | null | undefined,
  gameScore?: string | null,
): PointScoreOption | null {
  if (typeof raw !== "string") return null;
  if (isTiebreakGame(gameScore)) return null;
  const parts = raw.split("-").map((p) => p.trim().toUpperCase());
  if (parts.length !== 2) return null;
  const a = RUNG_LABEL[parts[0]];
  const b = RUNG_LABEL[parts[1]];
  if (a === undefined || b === undefined) return null;
  const value = `${a}-${b}`;
  return GRID.has(value) ? (value as PointScoreOption) : null;
}

/** A game-score count: what a tiebreak's points are never all made of. */
const GAME_RUNGS = new Set(["0", "15", "30", "40", "AD"]);

type TiebreakPoints = readonly Pick<
  MatchPoint,
  "pointScoreRaw" | "gameScore" | "setNumber" | "gameNumber"
>[];

// By array identity, as `courtSidesCache` is and for the same reason.
const tiebreakCache = new WeakMap<TiebreakPoints, boolean[]>();

/**
 * Whether each point was played in a tiebreak, index-aligned with `points`.
 * A game is one at 6–6, or — a match tiebreak, recorded at 0–0 in the last
 * set — when any of its points was counted 1, 2, 3 rather than 15, 30, 40.
 */
export function tiebreakPointsOf(points: TiebreakPoints): boolean[] {
  const cached = tiebreakCache.get(points);
  if (cached) return cached;
  const key = (p: TiebreakPoints[number]) => `${p.setNumber}-${p.gameNumber}`;
  const games = new Set<string>();
  for (const point of points) {
    const parts = (point.pointScoreRaw ?? "")
      .split("-")
      .map((part) => part.trim().toUpperCase());
    const counted =
      parts.length === 2 &&
      parts.every((part) => /^(\d+|AD)$/.test(part)) &&
      parts.some((part) => !GAME_RUNGS.has(part));
    if (counted || isTiebreakGame(point.gameScore)) games.add(key(point));
  }
  const out = points.map((point) => games.has(key(point)));
  tiebreakCache.set(points, out);
  return out;
}

function isTiebreakGame(gameScore: string | null | undefined): boolean {
  if (typeof gameScore !== "string") return false;
  return gameScore.replace(/\s+/g, "") === "6-6";
}
