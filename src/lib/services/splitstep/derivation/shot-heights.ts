/**
 * How high each ball of a match flew, from its stored ball-paths file.
 *
 * Measured from that file rather than the vendor's raw rows so a match
 * analysed long ago and one arriving today are measured the same way, and so
 * the numbers are the ones checked on video (38 balls, 2026-12-30).
 *
 * This only measures. What counts as a lob, and whether a match's heights can
 * be trusted, is decided in the database: `rebuild_shot_labels` and
 * `match_height_quality` (20261230201419_shot_labels.sql).
 *
 * Pure: no I/O.
 */

import type { BallPathsFile } from "./ball-paths";
import { BASELINE_M } from "./court";

/** One ball, in the shape `replace_shot_heights` reads. */
export interface ShotHeight {
  contact_time: number;
  /** Highest sample before the bounce, metres. */
  peak_height_m: number;
  /** Height where the flight crosses the net, metres; null when it never does. */
  net_height_m: number | null;
  /** Bounced well past the net on the far side, so it must have cleared it. */
  landed_over: boolean;
}

export interface MatchHeights {
  newBallModel: boolean;
  heights: ShotHeight[];
}

/** Fewer samples than this before the bounce is no flight to measure. */
const MIN_SAMPLES = 3;
/** How far past the net a bounce must be to be sure the ball went over. */
const LANDED_OVER_M = 2;
/**
 * Seconds past its bounce a flight must reach to count as running on. The
 * file's version of `flightsRunPastBounce` (line-calls.ts), which counts ten
 * frames of the raw rows: an old-model flight stops at the bounce itself.
 */
const PAST_BOUNCE_S = 0.15;

/** The court frame puts y = 0 on a baseline, so the net is a baseline away. */
const fromNet = (y: number) => y - BASELINE_M;

export function measureShotHeights(file: BallPathsFile): MatchHeights {
  const heights: ShotHeight[] = [];
  let bounced = 0;
  let runOn = 0;

  for (const { contactTime, bounceTime, path } of file.strokes) {
    if (bounceTime !== null && path.length > 0) {
      bounced += 1;
      if (path[path.length - 1][0] >= bounceTime + PAST_BOUNCE_S) runOn += 1;
    }

    const flight =
      bounceTime === null ? path : path.filter(([t]) => t <= bounceTime);
    if (flight.length < MIN_SAMPLES) continue;
    // The file writes a height the vendor never gave as 0.
    const peak = Math.max(...flight.map(([, , , z]) => z));
    if (peak <= 0) continue;

    const start = fromNet(flight[0][2]);
    const end = fromNet(flight[flight.length - 1][2]);
    heights.push({
      contact_time: contactTime,
      peak_height_m: peak,
      net_height_m: heightAtNet(flight),
      landed_over:
        bounceTime !== null && start * end < 0 && Math.abs(end) > LANDED_OVER_M,
    });
  }

  return { newBallModel: bounced > 0 && runOn * 2 > bounced, heights };
}

/** Height at the first crossing of the net plane, between its two samples. */
function heightAtNet(
  flight: BallPathsFile["strokes"][number]["path"],
): number | null {
  for (let i = 1; i < flight.length; i += 1) {
    const [, , yA, zA] = flight[i - 1];
    const [, , yB, zB] = flight[i];
    if (yA === yB || fromNet(yA) * fromNet(yB) > 0) continue;
    const share = fromNet(yA) / (yA - yB);
    return Math.round((zA + share * (zB - zA)) * 100) / 100;
  }
  return null;
}
