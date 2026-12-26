/**
 * Per-row data-quality flags.
 *
 * These record where the vendor's payload contradicts itself. A flag never
 * stops a row being written — the row is still our best reading of the point —
 * but it marks a claim that should not be presented with the same confidence as
 * a clean one, and it is the evidence trail that lets us tell the vendor what
 * to fix rather than just that something is wrong.
 *
 * Codes are stable strings; they land in `points.flags` / `shots.flags` and are
 * queried by containment. Adding one is additive, so this list is expected to
 * grow. A code is never renamed once written, even when what it means turns
 * out to be different; the doc comment says what it measures instead.
 *
 * Measured meanings come from the one hand-labelled match so far (Ace v
 * Goodman, match 1415029e, 87 points, 2026-09-28). Re-run
 * scripts/splitstep-eval.ts against each newly labelled match and update them.
 */

import { serveCourtSide } from "./court";
import { LADDER, lastStrokeWinner } from "./winners";
import type { LineCalls } from "./line-calls";
import type { SplitStepRally, SplitStepStroke } from "./types";

/**
 * Marks a point written by `scripts/label-apply.ts` from a hand-labelling
 * session. Not a derivation flag: `persistTranscript` refuses to replace a
 * match carrying it unless told to.
 */
export const HAND_LABELLED_FLAG = "hand_labelled";

/**
 * Marks a point a match's own cleaner checked in the film room
 * (labels/clean-save.ts): it opens checked the next time. Not a derivation
 * flag, and not `hand_labelled`: a cleaned point is no analyst's truth.
 * `persistTranscript` refuses to replace a match carrying it, or
 * `self_edited`, unless told to, as it does for hand labels.
 */
export const SELF_CLEANED_FLAG = "self_cleaned";

/**
 * Beside `self_cleaned`: a point whose own facts a cleaning changed (who won,
 * how it ended, a shot), or that a cleaning made by splitting one. A point
 * whose score only moved because an earlier one changed does not carry it.
 */
export const SELF_EDITED_FLAG = "self_edited";

/**
 * On a game's first point: whoever checked the match said the game is right as
 * it stands, or who won it, so nothing asks again why its points do not add
 * up. Not a derivation flag, and it says nothing about the point itself.
 */
export const GAME_SETTLED_FLAG = "game_settled";

/**
 * Beside `hand_labelled`, or `self_edited` where the match's own checker said
 * they can't see it: a point the labeller knows was played — the score
 * says so — but that is not on the video, so it carries a winner and server
 * and nothing else (no strokes, no result type, no rally length or clip). A
 * checked one keeps its clip: that stretch of film exists, unreadable.
 */
export const OFF_VIDEO_FLAG = "off_video";

/**
 * Beside `hand_labelled`: a point the labeller marked `let_replayed` — played
 * out on the video, then replayed — published whole so the Video tab can show
 * it, with `result_type` 'Let'. It is no point: no score moves, no pressure
 * flag, and `won_by_player1` is a placeholder (the server) that means nothing.
 * EVERY reader that counts points, serves or shots must skip a point carrying
 * it — `getMatchPointsFromSupabase` drops it unless asked, and the SQL readers
 * (`calculate_match_stats`, `key_moments`, the Ask views) filter it.
 */
export const LET_REPLAYED_FLAG = "let_replayed";

export const POINT_FLAGS = {
  /**
   * Score fold and the last stroke's `in` flag name different winners.
   * Measured: read it as "how the point ended is suspect". On the labelled
   * match it fired 22 times; the winner was wrong on 4, the ending on 12.
   */
  WINNER_DISPUTED: "winner_disputed",
  /**
   * Two consecutive strokes credited to one player — impossible in singles.
   * Measured: usually a stroke the vendor never detected, not a mislabelled
   * hitter (the labeller noted a missed shot on 5 of its 12 hits).
   */
  SAME_PLAYER_CONSECUTIVE: "same_player_consecutive",
  /** A serve flagged in, yet another serve followed it. Let? Ball on? */
  RESERVE_AFTER_IN: "reserve_after_in",
  /** Service court failed to alternate from the previous point in the game. */
  SERVICE_COURT_REPEAT: "service_court_repeat",
  /**
   * The score stream could not name the winner — it collapsed
   * (`collapsedTailStart`), froze (frozen.ts) or stalled inside a game — so
   * the winner is the last stroke's guess, not a reading of the score. The
   * stream agrees with that guess on roughly 80% of the points where both
   * exist.
   */
  WINNER_GUESSED: "winner_guessed",
  /**
   * Inside a frozen score stretch (frozen.ts): the game was read from the
   * serve's end and court, the server by alternation, and the score columns
   * are null because the vendor's reading was stuck.
   */
  SCORE_FROZEN: "score_frozen",
  /**
   * No result_type could be assigned honestly. Measured: both hits on the
   * labelled match were points the server actually won (an ace, a return
   * error the vendor never detected) — too few to act on.
   */
  RESULT_TYPE_UNKNOWN: "result_type_unknown",
  /** Strokes at a faulted serve were removed before the rows were built. */
  PHANTOM_STROKES_DROPPED: "phantom_strokes_dropped",
  /**
   * Second serve called out, yet 1–2 strokes followed and it is stored In. A
   * possible double fault the returner hit back — for review only: on video,
   * 2 of 10 such points were double faults, so it never changes result_type.
   */
  SECOND_SERVE_CALLED_OUT: "second_serve_called_out",
  /**
   * The ball before a derived winner bounced outside the singles lines (per
   * the trajectories file), so the last stroke may be a dead ball and the
   * point an error. Review-only since 0.6.0: as an autofix it was right 14 of
   * 18 times on video — see played.ts.
   */
  WINNER_TO_ERROR_BY_BOUNCE: "winner_to_error_by_bounce",
  /**
   * Review-only. A derived winner whose previous ball landed within
   * ENDING_SUSPECT_MARGIN_M of a line, or that the vendor called out with high
   * line confidence. Measured: 12 of 14 such winners were really errors when
   * the ball was within 1 m.
   */
  ENDING_SUSPECT_LINE: "ending_suspect_line",
  /**
   * Tiebreak point scores (plain integers, not 0/15/30/40) while the game
   * score is not 6-6. A tiebreak cannot start anywhere else, so the vendor's
   * game count has drifted. Found on Quan v Harazaki (b74a1e04): the stream
   * read 3-6 at the set's 10th game, kept going, and scored the last 10
   * points of a real 5-7 set as a tiebreak. A deciding-set match tiebreak
   * (0-0 in set 3 or later) is allowed.
   */
  TIEBREAK_SCORE_OFF_SIX_ALL: "tiebreak_score_off_six_all",
  /**
   * The server stood on the wrong side for the score. Points already played
   * in the game (or tiebreak) decide it — even from the deuce court, odd from
   * the ad court — so a 0-15 point served from the deuce court means the
   * score or the serve position is wrong. Skipped on a no-ad deciding point.
   */
  SCORE_SIDE_MISMATCH: "score_side_mismatch",
  /**
   * Review-only. The score-constrained segmentation (segmentation.ts, run from
   * transcript.ts) puts this point in a different game, gives it a different
   * server, or merges it with a neighbouring rally. Published rows are
   * unchanged; the proposal is recorded so it can be measured before anything
   * is promoted.
   */
  SEGMENT_PROPOSAL_DIFFERS: "segment_proposal_differs",
  /**
   * Review-only. The last rally stroke's stored result is the vendor's call
   * (result-type.ts `trustedLastCall`), and that call says the hitter lost a
   * point the score fold says they won, or won one it says they lost: a ball
   * stored Net or In beside a result_type that reads the other way. Neither is
   * rewritten to fit the other. Measured over 22 label sessions (938 last
   * rally strokes, 2026-10-18): on the calls kept, the call was right 45 times
   * in 64 and the fold's rewrite 14. So when this fires, suspect the winner
   * (or a stroke the vendor missed) before the ball.
   */
  LAST_CALL_CONTRADICTS_WINNER: "last_call_contradicts_winner",
  /**
   * Review-only. The point ends on a rally stroke whose flight crossed the net
   * plane lower than `TRAJECTORY_NET_M`, on a file whose flights run past the
   * bounce (line-calls.ts `pastBounce`, the November 2026 ball model), while
   * the vendor did not call it net and its bounce is past the net — so
   * nothing in the pre-fill reads it as a net ball. Nothing is rewritten.
   * Measured 2026-11-06 on the final labels of 10 reprocessed matches (1,082
   * last strokes, the console's pre-fill wrong on 26%): 17 fires, the
   * pre-fill wrong on 12 (71%), 11 of them really net. The same rule on those
   * matches' old files: 40 fires, 28%, which is why it waits for `pastBounce`.
   * Serves are left out (1 of 3 on the new files).
   */
  NET_BY_TRAJECTORY: "net_by_trajectory",
} as const;

/**
 * How high over the net plane a flight may cross and still read as a net
 * ball for `net_by_trajectory`. The net is 0.914 m at the centre: a crossing
 * this low clipped it or came close. 0.95 m caught one more net ball and
 * added seven fires at 52%; 1.1 m, 49% on 35.
 */
export const TRAJECTORY_NET_M = 0.8;

/** How close to a line the ball before a winner must land to be suspect. */
const ENDING_SUSPECT_MARGIN_M = 1;

/**
 * `line_confidence` only takes about three values (0.5, 0.7, 0.9) and mostly
 * echoes the call. An out call at 0.9 near the end of a point was right 12 of
 * 12 on the labelled match; at 0.5–0.7 it was noise mid-rally.
 */
export const CONFIDENT_OUT_CALL = 0.85;

/**
 * Servers stand close to the centre mark, so a stance this near x = 0 says
 * nothing about the side; `score_side_mismatch` ignores it.
 *
 * 0.3 until 2026-10-10. Many players serve from deuce 0.15–0.3 m off the mark
 * (Andy Nguyen at 0.16–0.18 on every far-end deuce game start), so the wide
 * zone hid exactly the game-opening serves "wrong side for the score" exists
 * to check. Over the four most-checked label sessions the sign of x named the
 * side on all 426 game serves at 0.05 m or more; the misreads that remain sit
 * under 0.05.
 */
export const SIDE_DEAD_ZONE_M = 0.1;

/** Strokes after a second serve that can still be the returner at a dead ball. */
export const MAX_DEAD_TAIL = 2;

export const SHOT_FLAGS = {
  /** Flagged out, yet the rally continued past it. */
  OUT_BALL_RALLY_CONTINUED: "out_ball_rally_continued",
  /** net_hit true while height_at_net_m says the ball cleared the net. */
  NET_HIT_CONTRADICTS_HEIGHT: "net_hit_contradicts_height",
  /** Position or bounce discarded by the enclosure guard. */
  GEOMETRY_DISCARDED: "geometry_discarded",
} as const;

/** Net height at the posts, plus a ball radius of tolerance. */
const NET_CLEARANCE_M = 1.07 + 0.0335;

/** net_hit true while the vendor's own height_at_net_m has the ball clear. */
export function netHitContradictsHeight(stroke: SplitStepStroke): boolean {
  return (
    stroke.netHit &&
    stroke.heightAtNetM !== null &&
    stroke.heightAtNetM > NET_CLEARANCE_M
  );
}

/**
 * Flags for one stroke.
 *
 * `out_ball_rally_continued` is pure provenance rather than a correction: the
 * structural rule in result-type.ts already writes 'In' for a mid-rally stroke,
 * so the contradiction changes no stored value. It is recorded because it is
 * the single most common defect in the payload — 16% / 38% / 29% of strokes —
 * and the vendor needs the count.
 *
 * Mid-rally `net_hit` is deliberately NOT flagged on its own. The vendor
 * documents net_hit as contact anywhere in the trajectory, and a net-cord ball
 * can legitimately clip and land in, especially where lets are played on. Only
 * the self-contradiction against their own height field is reported.
 */
export function flagStroke(params: {
  stroke: SplitStepStroke;
  index: number;
  rally: SplitStepRally;
}): string[] {
  const { stroke, index, rally } = params;
  const flags: string[] = [];
  const isLast = index === rally.strokes.length - 1;

  if (!stroke.in && !isLast) flags.push(SHOT_FLAGS.OUT_BALL_RALLY_CONTINUED);

  if (netHitContradictsHeight(stroke)) {
    flags.push(SHOT_FLAGS.NET_HIT_CONTRADICTS_HEIGHT);
  }

  if (stroke.bounceX === null || stroke.playerX === null) {
    flags.push(SHOT_FLAGS.GEOMETRY_DISCARDED);
  }

  return flags;
}

/**
 * Flags for one point.
 *
 * `service_court_repeat` needs the previous point in the same game, which is
 * why it takes one. Service court alternates every point, so a repeat means a
 * replayed point or one the detector missed — but treat it as review-worthy
 * rather than proof: it fires 5 times on the match whose score reconstructs
 * perfectly, so some share of it is serve-position noise. It is skipped on a
 * no-ad deciding point, where the receiver chooses the side: on a hand-labelled
 * no-ad match, every one of its four hits was a 40-40 point.
 */
export function flagPoint(params: {
  rally: SplitStepRally;
  winner: string | null;
  previousInGame: SplitStepRally | null;
  resultType: string | null;
  /** `resolveAdScoring`. Defaults to ad, as buildTranscript does. */
  adScoring?: boolean;
  /** Our own line calls; without them only the vendor's call is consulted. */
  lineCalls?: LineCalls;
}): string[] {
  const {
    rally,
    winner,
    previousInGame,
    resultType,
    adScoring = true,
    lineCalls,
  } = params;
  const flags: string[] = [];

  // A winner the ball before it says may have been an error: near a line, or
  // called out with confidence. A ball the trajectories put clearly out also
  // gets `winner_to_error_by_bounce` from played.ts; both are for a person.
  const last = rally.strokes[rally.strokes.length - 1];
  const before = rally.strokes[rally.strokes.length - 2];
  if (
    winner &&
    last &&
    before &&
    last.strokeType !== "serve" &&
    before.strokeType !== "serve" &&
    last.playerLabel === winner
  ) {
    const margin = lineCalls?.get(before)?.margin ?? null;
    const nearLine = margin !== null && margin < ENDING_SUSPECT_MARGIN_M;
    const confidentOut =
      !before.in && (before.lineConfidence ?? 0) >= CONFIDENT_OUT_CALL;
    if (nearLine || confidentOut) flags.push(POINT_FLAGS.ENDING_SUSPECT_LINE);
  }

  // The disagreement that matters: the score fold says one player won, the
  // last stroke's in flag implies the other. These are the points a human
  // should look at first.
  if (winner) {
    const byFlag = lastStrokeWinner(rally);
    if (byFlag && byFlag !== winner) flags.push(POINT_FLAGS.WINNER_DISPUTED);
  }

  for (let i = 0; i < rally.strokes.length - 1; i += 1) {
    const a = rally.strokes[i];
    const b = rally.strokes[i + 1];
    const bothServes = a.strokeType === "serve" && b.strokeType === "serve";
    if (a.playerLabel === b.playerLabel && !bothServes) {
      flags.push(POINT_FLAGS.SAME_PLAYER_CONSECUTIVE);
      break;
    }
  }

  const serves = rally.serves;
  if (serves.length > 1 && serves[0]?.in) {
    flags.push(POINT_FLAGS.RESERVE_AFTER_IN);
  }

  // With three or more strokes after it a rally was plainly played, so the
  // out call is noise; only a short tail can hide a double fault.
  const deciding = rally.strokes.findLastIndex((s) => s.strokeType === "serve");
  const tail = rally.strokes.length - deciding - 1;
  if (
    serves.length >= 2 &&
    deciding >= 0 &&
    !rally.strokes[deciding].in &&
    tail >= 1 &&
    tail <= MAX_DEAD_TAIL
  ) {
    flags.push(POINT_FLAGS.SECOND_SERVE_CALLED_OUT);
  }

  if (previousInGame && !(!adScoring && isDecidingPoint(rally))) {
    const here = rally.serves[0];
    const before = previousInGame.serves[0];
    if (here && before) {
      const a = serveCourtSide(before.playerX, before.playerY);
      const b = serveCourtSide(here.playerX, here.playerY);
      if (a && b && a === b) flags.push(POINT_FLAGS.SERVICE_COURT_REPEAT);
    }
  }

  const opening = rally.strokes[0];
  if (opening && tiebreakOffSixAll(opening)) {
    flags.push(POINT_FLAGS.TIEBREAK_SCORE_OFF_SIX_ALL);
  }

  if (scoreSideMismatch(rally, adScoring)) {
    flags.push(POINT_FLAGS.SCORE_SIDE_MISMATCH);
  }

  if (!resultType) flags.push(POINT_FLAGS.RESULT_TYPE_UNKNOWN);

  if (lineCalls && netByTrajectory(rally, lineCalls)) {
    flags.push(POINT_FLAGS.NET_BY_TRAJECTORY);
  }

  return flags;
}

/** `NET_BY_TRAJECTORY`'s test on the stroke the rally ends on. */
export function netByTrajectory(
  rally: SplitStepRally,
  lineCalls: LineCalls,
): boolean {
  const last = rally.strokes[rally.strokes.length - 1];
  if (!last || last.strokeType === "serve" || last.netHit) return false;
  const call = lineCalls.get(last);
  if (!call?.pastBounce || call.netClearance === null) return false;
  if (call.netClearance >= TRAJECTORY_NET_M) return false;
  // A bounce on the hitter's own side already reads as net in the console.
  if (last.bounceY === null || last.playerY === null) return false;
  return Math.sign(last.bounceY) !== Math.sign(last.playerY);
}

/** The two sides of a score string, upper-cased, or null when unreadable. */
export function scoreParts(score: string | null): [string, string] | null {
  const parts = (score ?? "").split("-").map((p) => p.trim().toUpperCase());
  return parts.length === 2 && parts.every((p) => p !== "")
    ? [parts[0], parts[1]]
    : null;
}

/**
 * Points already played in the game or tiebreak, from the point score before
 * the point: 0/15/30/40/AD read as a game (40-40 is 6, AD-40 is 7), plain
 * integers as a tiebreak. Only the parity is used, and it is the same rule in
 * both — the first point is served from the deuce court and the side
 * alternates every point. Null when the score cannot be read.
 */
export function pointsPlayed(score: string | null): number | null {
  const parts = scoreParts(score);
  if (!parts) return null;
  const [a, b] = parts;
  if (a in LADDER && b in LADDER) return LADDER[a] + LADDER[b];
  const x = Number(a);
  const y = Number(b);
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0
    ? x + y
    : null;
}

/** Integer point score before the point, outside 6-6 and a match tiebreak. */
function tiebreakOffSixAll(
  opening: SplitStepRally["strokes"][number],
): boolean {
  const point = scoreParts(opening.predPointScore);
  if (!point || (point[0] in LADDER && point[1] in LADDER)) return false;
  if (pointsPlayed(opening.predPointScore) === null) return false;
  const games = scoreParts(opening.predGameScore);
  if (!games) return false;
  if (games[0] === "6" && games[1] === "6") return false;
  // A match tiebreak in place of the deciding set starts at 0-0 games.
  const sets = scoreParts(opening.predSetScore);
  const setsPlayed = sets ? Number(sets[0]) + Number(sets[1]) : NaN;
  if (games[0] === "0" && games[1] === "0" && setsPlayed >= 2) return false;
  return true;
}

/**
 * The server stood on the wrong side for the points already played. Skipped
 * for a stance near the centre mark, and for a no-ad deciding point, where the
 * receiver picks the side.
 */
function scoreSideMismatch(rally: SplitStepRally, adScoring: boolean): boolean {
  const serve = rally.serves[0];
  if (!serve || (!adScoring && isDecidingPoint(rally))) return false;
  if (Math.abs(serve.playerX ?? 0) < SIDE_DEAD_ZONE_M) return false;
  const played = pointsPlayed(rally.strokes[0]?.predPointScore ?? null);
  const side = serveCourtSide(serve.playerX, serve.playerY);
  return (
    played !== null &&
    side !== null &&
    side !== (played % 2 === 0 ? "deuce" : "ad")
  );
}

/** 40-40 before the point — under no-ad, the receiver picks the side. */
function isDecidingPoint(rally: SplitStepRally): boolean {
  const parts = scoreParts(rally.strokes[0]?.predPointScore ?? null);
  return parts !== null && parts[0] === "40" && parts[1] === "40";
}
