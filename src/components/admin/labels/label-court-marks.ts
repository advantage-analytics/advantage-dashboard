import { markOpacity } from "@/components/dashboard/matches/match-detail/film/film-court";
import { REACHED_EPSILON_SECONDS } from "@/components/dashboard/matches/match-detail/film/film-timeline";
import type { LabelShot } from "@/lib/services/labels/session";

/**
 * Which of the open point's marks the labelling court draws right now, and how
 * strongly. Pure.
 *
 * One stroke at a time, whole (the user, 2026-12-26): at its contact the hit,
 * the landing and the line between show together, and just before the next
 * contact they fade for the next stroke's (`leavesAt`). The Video tab
 * (`film-court.ts`) differs on both: its landing waits for the bounce, and its
 * marks overlap. With no contact to follow, or a long wait for one, they hold
 * `MARK_HOLD_SECONDS`, fade over `MARK_FADE_SECONDS` and are then omitted.
 * Times are on the analysis clock (video-clock.ts), so no offset is applied.
 * Position is `LabelCourt`'s own (court-geometry.ts), never the Video tab's
 * `toCourtPercent`, whose frame differs.
 */

interface CourtMarkOpacity {
  shotId: string;
  /** `markOpacity` of the film time against the stroke's own `videoTime`. */
  contactOpacity: number;
  /** The same: a stroke's two ends come and go together. */
  landingOpacity: number;
}

/** How long before the next contact a stroke's marks fade out. */
export const LEAVE_LEAD_SECONDS = 0.25;
/** The same as a share of a quick exchange, so its marks are still seen. */
const LEAVE_LEAD_SHARE = 0.25;
/**
 * A leaving mark's opacity: not 0, which `LabelCourt` draws nothing for, so it
 * eases out instead of vanishing.
 */
export const LEAVING_OPACITY = 0.01;

/** When a stroke's marks start to fade for the next; never with none. */
function leavesAt(contactTime: number, next: number | null): number {
  if (next === null) return Infinity;
  const lead = (next - contactTime) * LEAVE_LEAD_SHARE;
  return next - Math.min(LEAVE_LEAD_SECONDS, lead);
}

/**
 * The marks on show at `filmTime`, one entry per live, timed stroke of the
 * open point in `videoTime` order — a stroke at 0 is left
 * out, as are tombstones and strokes without a time. `null` (the video has
 * not moved yet) draws nothing.
 */
export function courtMarksAt(
  shots: readonly LabelShot[],
  filmTime: number | null,
): CourtMarkOpacity[] {
  if (filmTime === null || !Number.isFinite(filmTime)) return [];
  const timed = shots
    .filter(
      (shot): shot is LabelShot & { videoTime: number } =>
        shot.status !== "deleted" && shot.videoTime !== null,
    )
    .sort((a, b) => a.videoTime - b.videoTime);

  const out: CourtMarkOpacity[] = [];
  timed.forEach((shot, i) => {
    const next = timed[i + 1]?.videoTime ?? null;
    if (next !== null && filmTime >= next - REACHED_EPSILON_SECONDS) return;
    const own = markOpacity(filmTime, shot.videoTime);
    if (own === 0) return;
    const opacity =
      filmTime >= leavesAt(shot.videoTime, next) ? LEAVING_OPACITY : own;
    out.push({
      shotId: shot.id,
      contactOpacity: opacity,
      landingOpacity: opacity,
    });
  });
  return out;
}

/**
 * A string snapshot of the marks, for `useSyncExternalStore`: two renders of
 * the same marks compare equal with `===`, so the court card re-renders only
 * when an opacity steps (`MARK_OPACITY_STEP`), not on every clock tick.
 * {@link parseCourtMarksKey} is its inverse.
 */
export function courtMarksKey(marks: readonly CourtMarkOpacity[]): string {
  return marks
    .map((m) => `${m.shotId}\t${m.contactOpacity}\t${m.landingOpacity}`)
    .join("\n");
}

export function parseCourtMarksKey(key: string): CourtMarkOpacity[] {
  if (!key) return [];
  return key.split("\n").map((line) => {
    const [shotId, contact, landing] = line.split("\t");
    return {
      shotId,
      contactOpacity: Number(contact),
      landingOpacity: Number(landing),
    };
  });
}
