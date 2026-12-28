import { shotSpinLabel } from "@/components/dashboard/matches/match-detail/film/film-shots";
import {
  countWingHalf,
  emptyWingHalves,
  handFromHalves,
  hitterHalf,
  shotDirection,
  type Hand,
} from "@/components/dashboard/matches/match-detail/match-filters/shot-geometry";
import { LABEL_STROKES, labelShotValues } from "@/lib/services/labels/edit";
import { shotPlacement } from "@/lib/services/labels/shot-derived";
import {
  LABEL_SPINS,
  SERVE_SPINS,
  isMissedResult,
  isLetServe,
  isServeStroke,
  knownSpin,
  type LabelEnding,
  type LabelPoint,
  type LabelShot,
  type LabelShotResult,
  type LabelSide,
  type LabelSpin,
  type LabelStroke,
} from "@/lib/services/labels/session";
import type { LabelDeleteReason } from "@/lib/services/labels/operations";
import { surnameLabels } from "@/lib/data/match-utils";

/**
 * The console's words for the label vocabularies — one table per CHECK list
 * in `20260928190122_label_sessions.sql`, so a value the migration allows can
 * never render as its raw snake_case.
 */

export const ENDING_LABEL: Record<LabelEnding, string> = {
  ace: "Ace",
  service_winner: "Service winner",
  double_fault: "Double fault",
  winner: "Winner",
  error: "Error",
  let_replayed: "Let, replayed",
  not_a_point: "Not a point",
};

export const STROKE_LABEL: Record<LabelStroke, string> = {
  first_serve: "First serve",
  second_serve: "Second serve",
  forehand: "Forehand",
  backhand: "Backhand",
  forehand_volley: "Forehand volley",
  backhand_volley: "Backhand volley",
  overhead: "Overhead",
};

export const RESULT_LABEL: Record<LabelShotResult, string> = {
  in: "In",
  out: "Out",
  net: "Net",
  let: "Let",
};

/**
 * A stroke's spin in the words the match Video tab prints for the same vendor
 * value (`shotSpinLabel`, film-shots.ts): a serve's topspin is a "Kick" and its
 * sidespin a "Slice"; a rally shot's prints as recorded. Null when there is no
 * spin.
 */
export function spinLabel(
  stroke: LabelStroke | null,
  spin: LabelSpin | null,
): string | null {
  return shotSpinLabel({
    shotType: stroke ? STROKE_LABEL[stroke] : null,
    spinType: knownSpin({ stroke, spin }),
  });
}

/**
 * The Spin dropdown's rows for a stroke, in its words: a serve's three
 * (`SERVE_SPINS`, Flat · Slice · Kick), else every vendor value.
 */
export function spinOptions(
  stroke: LabelStroke | null,
): { value: LabelSpin; label: string }[] {
  return spinRows(stroke).map((value) => ({
    value,
    label: spinLabel(stroke, value) ?? value,
  }));
}

/** The Spin menu's values for a stroke, in order — what 1–4 pick from. */
export function spinRows(stroke: LabelStroke | null): readonly LabelSpin[] {
  return isServeStroke(stroke) ? SERVE_SPINS : LABEL_SPINS;
}

/** Each player's stroke hand, as `labelHands` reads it off the rows. */
export type SideHands = Record<LabelSide, Hand | null>;
export const NO_HANDS: SideHands = { p1: null, p2: null };

/**
 * Each player's hand: the one entered for them (`LabelSession.enteredHands`)
 * when there is one, else inferred from where their live strokes were struck
 * — the match page's own rule (shot-geometry.ts `handFromHalves`: forehands
 * first, then backhands) over the labelled rows. Null for a player with
 * neither an entered hand nor a clear side.
 */
export function labelHands(
  points: readonly Pick<LabelPoint, "shots">[],
  entered: SideHands = NO_HANDS,
): SideHands {
  const halves = { p1: emptyWingHalves(), p2: emptyWingHalves() };
  for (const point of points) {
    for (const shot of point.shots) {
      if (shot.status === "deleted" || shot.hitter === null) continue;
      countWingHalf(
        halves[shot.hitter],
        shot.stroke ? STROKE_LABEL[shot.stroke] : null,
        hitterHalf(shot),
      );
    }
  }
  return {
    p1: entered.p1 ?? handFromHalves(halves.p1),
    p2: entered.p2 ?? handFromHalves(halves.p2),
  };
}

/**
 * A stroke's placement in the match page's words (shot-geometry.ts
 * `shotDirection`): the derived T / Body / Wide or Crosscourt / Middle / Down
 * the Line, except that a forehand or overhead from its hitter's backhand half, or a
 * backhand from their forehand half, is Inside Out (crosscourt) or Inside In
 * (down the line). Without the hitter's hand it stays as derived.
 */
export function placementLabel(
  shot: LabelShot,
  hands: SideHands = NO_HANDS,
): string | null {
  const placement = shotPlacement(labelShotValues(shot));
  if (!placement || isServeStroke(shot.stroke) || shot.hitter === null) {
    return placement;
  }
  const direction = shotDirection(
    {
      shotType: shot.stroke ? STROKE_LABEL[shot.stroke] : null,
      zone: placement,
      contactX: shot.contactX,
      contactY: shot.contactY,
    },
    hands[shot.hitter],
  );
  return direction ?? placement;
}

/** Why a stroke was deleted, in the delete dialog's and the ghost row's words. */
export const DELETE_REASON_LABEL: Record<LabelDeleteReason, string> = {
  dead_ball_after_fault: "Hit after a fault",
  dead_ball_after_point: "Hit after the point ended",
  not_a_stroke: "Not a shot",
  duplicate: "Counted twice",
  other: "Something else",
};

/** The two sides' cell labels: surnames, initialled only when they clash. */
export type SideNames = Record<LabelSide, string>;

export function sideNames(player1Name: string, player2Name: string): SideNames {
  const [p1, p2] = surnameLabels(player1Name, player2Name);
  return { p1, p2 };
}

/**
 * Seconds on the analysis clock → "41:12.0" (or "1:02:03.4" past the hour).
 * Tenths, because a rally's strokes sit under a second apart and a
 * whole-second clock would print two of them at the same time.
 */
export function formatVideoTime(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = Math.floor((tenths % 600) / 10);
  const t = tenths % 10;
  const tail = `${String(s).padStart(2, "0")}.${t}`;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${tail}` : `${m}:${tail}`;
}

/**
 * A label's `videoTime` as the player reads it: on the playing FILE's clock.
 * `offset` is `LabelVideo.startTimeSeconds` — the vendor's trimmed copy starts
 * at the job's `start_time_seconds`, so a stroke stored at 853.8 on a job cut
 * from 852.1 is "0:01.7" in the player, not "14:13.8". Seeks subtract the same
 * offset (label-video.tsx), so a printed time is where a click lands.
 */
export function formatFileTime(videoTime: number, offset = 0): string {
  return formatVideoTime(fileSeconds(videoTime, offset));
}

/** A label's `videoTime` → the playing file's seconds. The one place it is done. */
export function fileSeconds(videoTime: number, offset = 0): number {
  return videoTime - offset;
}

/**
 * The time cell's text, typed on the file's clock, → seconds on the analysis
 * clock that `label_shots.video_time` stores: {@link parseVideoTime} plus
 * `offset`, rounded to milliseconds so no float residue reaches the row.
 */
export function parseFileTime(
  text: string,
  offset = 0,
): number | null | undefined {
  const seconds = parseVideoTime(text);
  if (seconds === null || seconds === undefined) return seconds;
  return Math.round((seconds + offset) * 1000) / 1000;
}

/** A stored position → "-0.80, 17.79" (metres, two places), or null. */
export function formatCourtPoint(
  x: number | null,
  y: number | null,
): string | null {
  if (x === null || y === null) return null;
  return `${x.toFixed(2)}, ${y.toFixed(2)}`;
}

/**
 * The time cell's text → seconds, the inverse of {@link formatVideoTime}:
 * "41:12.0", "1:02:03.4" or plain seconds ("2472", "2472.5"). Empty text
 * clears the time (null); anything unreadable is `undefined`, and the cell
 * keeps its editor open rather than writing it.
 */
export function parseVideoTime(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const parts = trimmed.split(":");
  if (parts.length > 3) return undefined;
  const last = parts[parts.length - 1];
  if (!/^\d+(\.\d+)?$/.test(last)) return undefined;
  const whole = parts.slice(0, -1);
  if (!whole.every((p) => /^\d+$/.test(p))) return undefined;
  // Past the first field, minutes and seconds are clock digits: under 60.
  if (parts.length > 1 && Number(last) >= 60) return undefined;
  if (parts.length === 3 && Number(whole[1]) >= 60) return undefined;
  return (
    whole.reduce((total, p) => total * 60 + Number(p), 0) * 60 + Number(last)
  );
}

/**
 * A position cell's text → metres, the inverse of {@link formatCourtPoint}:
 * "x, y" (a comma, spaces, or both between them). Empty text clears the
 * position (null); anything else unreadable is `undefined`.
 */
export function parseCourtPoint(
  text: string,
): { x: number; y: number } | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const parts = trimmed.split(/\s*,\s*|\s+/);
  if (parts.length !== 2) return undefined;
  const [x, y] = parts.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (!parts.every((p) => /^-?\d+(\.\d+)?$/.test(p))) return undefined;
  return { x, y };
}

export function sideOptions(
  names: SideNames,
): { value: LabelSide; label: string }[] {
  return [
    { value: "p1", label: names.p1 },
    { value: "p2", label: names.p2 },
  ];
}

export const STROKE_OPTIONS: { value: LabelStroke; label: string }[] =
  LABEL_STROKES.map((value) => ({ value, label: STROKE_LABEL[value] }));

/**
 * A serve that did not go in: part of the point, not of the rally. A let is
 * not a fault — it is replayed, and the next serve keeps its number.
 */
export function isFault(shot: Pick<LabelShot, "stroke" | "result">): boolean {
  return isServeStroke(shot.stroke) && isMissedResult(shot.result);
}

/**
 * What a point row reads off its strokes. Tombstones never count: the row
 * says what the rally is now, not what the vendor first reported.
 *   · `time` — the first live stroke that has a time;
 *   · `lastShot` — the last live stroke's name;
 *   · `rally` — the live strokes from the LAST serve on, that serve included,
 *     so a fault, a second serve and two groundstrokes is a rally of 3. A
 *     let serve (replayed) never counts, so a let, a first serve and two
 *     groundstrokes is a rally of 3 too. A point with no serve labelled
 *     counts every live stroke.
 */
export function pointSummary(
  point: Pick<LabelPoint, "shots">,
  /** `LabelVideo.startTimeSeconds`: `time` is on the playing file's clock. */
  fileOffset = 0,
): {
  time: string | null;
  lastShot: string | null;
  rally: number;
} {
  const live = point.shots.filter((shot) => shot.status !== "deleted");
  const timed = live.find((shot) => shot.videoTime !== null);
  const last = live.at(-1);
  const played = live.filter((shot) => !isLetServe(shot));
  const serve = played.findLastIndex((shot) => isServeStroke(shot.stroke));
  return {
    time:
      timed && timed.videoTime !== null
        ? formatFileTime(timed.videoTime, fileOffset)
        : null,
    lastShot: last?.stroke ? STROKE_LABEL[last.stroke] : null,
    rally: played.length - Math.max(serve, 0),
  };
}

/** Cut at 14 letters: a point or game menu's row is one line, 236px wide. */
export const shortName = (name: string) =>
  name.length > 14 ? `${name.slice(0, 13)}…` : name;
