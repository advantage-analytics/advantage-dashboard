import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";

import { isLetResult } from "@/lib/data/serve-return-shots";
import { netPathX } from "../net-crossing";
import { rallyNumbering } from "./film-shots";
import { REACHED_EPSILON_SECONDS } from "./film-timeline";

/**
 * FilmCourt's geometry — pure, no React. Turns the shots of a point (or of a
 * whole match) into marks positioned as PERCENTAGES of the court box, so one
 * geometry serves the card at any size.
 *
 * ── The stored frame, as observed in the live database (2026-09-21) ──────────
 *
 * `shots.contact_x/contact_y/landing_x/landing_y` are METRES in one fixed world
 * frame for both sources: x about the centre line, y = 0 at one baseline,
 * 11.885 at the net, 23.77 at the other baseline. That is what
 * `metersToCourtFrame` (`src/lib/services/splitstep/derivation/court.ts`) and
 * `serve-zones.ts` (`normalizeLanding`, `REAL_*`) claim, and the ranges agree.
 * min / p01 / p50 / p99 / max, one match per source:
 *
 *   Advantage Intelligence (`source_provider = 'splitstep'`), 769 shots,
 *   750 with a contact pair, 640 with a landing pair:
 *     contact_x  -6.22 / -5.36 /  0.15 /  5.39 /  7.14
 *     contact_y  -3.75 / -3.60 /  5.17 / 29.67 / 30.10
 *     landing_x  -5.46 / -4.77 /  0.16 /  5.10 /  5.72
 *     landing_y  -1.95 / -0.22 / 16.53 / 25.52 / 25.82
 *
 *   SwingVision (`source_provider = 'swing-vision'`), 949 shots, every pair set:
 *     contact_x  -5.66 / -4.68 / -0.06 /  4.60 /  5.11
 *     contact_y  -3.70 / -2.76 / 15.62 / 26.48 / 27.82
 *     landing_x  -6.15 / -4.17 /  0.05 /  4.78 /  7.99
 *     landing_y  -1.69 / -0.35 / 10.94 / 24.08 / 26.79
 *
 * What follows from those numbers:
 *   - One mapping serves both sources; there is no per-source branch here.
 *   - Players stand up to ~6 m behind a baseline and balls land up to ~3 m long
 *     or ~4 m wide, so values outside the court are normal, not corrupt. Marks
 *     are clamped to 0–100 so a long ball stays on the card.
 *   - Advantage Intelligence leaves pairs null (19 contacts, 129 landings in
 *     that match). A null pair yields no mark — never a mark at 0,0.
 *   - A player's contacts sit on ONE side of the net within a point: 0 of 273
 *     (point, player) groups straddled it for Advantage Intelligence, 3 of 258
 *     for SwingVision. That is what makes `contactY` a usable "which end are
 *     you on" signal, and why it is read as a vote rather than from one shot.
 *   - "Net" landings cannot be trusted for position. SwingVision imputes them
 *     (all 75 sat on the hitter's side); Advantage Intelligence recorded 19 of
 *     49 on the FAR side of the net and left 19 null. So a net ball is placed
 *     on the hitter's side, and the hitter's side comes from `contactY`.
 *     Sideways it sits on its own path — where the contact → landing line
 *     meets the net (`netPathX`) — or at the landing's x when that line never
 *     reaches the net (an imputed landing on the hitter's side).
 *
 * ── Orientation ─────────────────────────────────────────────────────────────
 *
 * Point mode of an Advantage Intelligence match is drawn in the CAMERA view
 * (`CourtView`): unrotated, far baseline at the top, so a mark sits where the
 * ball is in the film. Everything else below describes the other view.
 *
 * There the court is drawn with YOU AT THE BOTTOM. Which end you are on is not
 * stored and the frame does not follow end changes, so it is decided per point
 * from the shots themselves (see `youAreAtLowEnd`). When you are at the high-y
 * end the whole point is rotated 180° (`x → -x`, `y → 23.77 - y`) — both axes,
 * never y alone, or deuce and ad swap (the same trap `metersToCourtFrame`
 * documents). The frame is right-handed seen from the low-y end: a server
 * there stands at +x for a deuce point (`serveCourtSide`), so +x is screen
 * right when the low-y end is at the bottom.
 *
 * You/opponent is the caller's `youIsPlayer1`, from `useMatchSides()`
 * (guardrails §4) — never inferred from player1/player2 order here.
 *
 * The verdict comes from `result`, never from position.
 */

/** Chart-only literals — the frame's, not tokens. */
export const YOU = "#60A5FA";
export const OPP = "#94A3B8";
// The handoff draws out balls in #E5484D, which colors.css does not own. This is
// the dark scope's --danger, the loss colour the same handoff names for dark.
export const OUT = "#FF6478";

/**
 * ── How long a mark stays on the court (author decision, 2026-09-22) ─────────
 *
 * A mark reaches full opacity at its own moment, holds {@link
 * MARK_HOLD_SECONDS}, fades linearly over {@link MARK_FADE_SECONDS} and is gone
 * 4.5 seconds after it happened — the fade was shortened from 3 s to 2.5 s so
 * the court clears a little sooner behind the play. Opacity is a PURE FUNCTION
 * of film time, not of how many shots have been struck since: pausing freezes
 * the court, and seeking backwards un-draws what has not happened yet.
 *
 * The fade IN is not here: it is one 150 ms keyframe on the mark element
 * (`film-mark-in`, `globals.css`), because it is keyed to the element's own
 * mount rather than to the film clock.
 */
export const MARK_HOLD_SECONDS = 2;
export const MARK_FADE_SECONDS = 2.5;
/**
 * Opacity is quantised to this step, so the four-times-a-second playhead does
 * not hand React a new number on every tick.
 */
export const MARK_OPACITY_STEP = 0.05;

/**
 * The frame's own easing on the fade OUT. `markOpacity` steps a mark's opacity
 * in 0.05s as the film time passes; this smooths those steps into the
 * continuous 2 s hold / 2.5 s fade the court is meant to read as.
 */
export const MARK_FADE_TRANSITION =
  "opacity 300ms cubic-bezier(.25,.46,.45,.94)";
/**
 * The fade IN, on the mark's own mount (author decision, 2026-09-22): marks
 * used to pop into existence at full opacity. `film-mark-in` (`globals.css`)
 * has no `to`, so it rises from 0 to the element's own inline opacity and then
 * hands the element back to `MARK_FADE_TRANSITION`. Point mode only — in match
 * mode the whole rally is drawn at once, where 150ms of per-mark entrance
 * would read as a flicker rather than as a stroke landing.
 */
export const MARK_IN_ANIMATION =
  "film-mark-in var(--duration-fast) var(--ease-primary) both";

const OPACITY_STEPS = Math.round(1 / MARK_OPACITY_STEP);

/**
 * A mark's opacity at `filmTime`, given the film time of the moment it draws.
 *
 * 0 before the event — except that the event is admitted {@link
 * REACHED_EPSILON_SECONDS} early, the same slack a seek gets. Without it,
 * clicking a shot lands the playhead a hair before its contact and the court
 * draws nothing for the shot the click asked for.
 */
export function markOpacity(filmTime: number, eventTime: number): number {
  if (filmTime < eventTime - REACHED_EPSILON_SECONDS) return 0;
  const age = Math.max(0, filmTime - eventTime);
  if (age <= MARK_HOLD_SECONDS) return 1;
  const raw = 1 - (age - MARK_HOLD_SECONDS) / MARK_FADE_SECONDS;
  if (raw <= 0) return 0;
  return Math.round(raw * OPACITY_STEPS) / OPACITY_STEPS;
}

/** Court dimensions in the database frame, metres. */
export const COURT_LENGTH_M = 23.77;
export const NET_Y_M = COURT_LENGTH_M / 2;
export const DOUBLES_WIDTH_M = 10.97;

/**
 * The C2 court box, as percentages of the card's court area: the doubles court
 * spans left 6% → right 94% and top 3% → bottom 97%. Singles lines then fall
 * on 17% / 83% and the service lines on 24.7% / 75.3%, as the frame draws them.
 */
export const COURT_BOX = { left: 6, right: 94, top: 3, bottom: 97 } as const;

/** Where the doubles court sits in the drawing, percent of its box. */
export interface CourtBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The card around a drawing of the court, px (`FilmCourt`): its padding, the
    header's row, the gap between rows, and all it adds to the drawing. */
export const FILM_CARD = {
  pad: 8,
  header: 20,
  gap: 7,
  around: { width: 16, height: 69 },
} as const;

/** One drawing of the court: its size, and where the lines sit in it. */
export interface CourtFrame {
  /** The drawing's box, px. */
  width: number;
  height: number;
  box: CourtBox;
  /** Distances behind each baseline a guide is drawn at, metres. */
  guides: readonly number[];
}

/** The room's court: the lines and a sliver of run-off (0.76 m). */
export const ROOM_COURT: CourtFrame = {
  width: 152,
  height: 227,
  box: COURT_BOX,
  guides: [],
};

/** How far Check match's court reaches past the doubles lines, metres. */
export const CLEAN_RUNOFF_M = { back: 5.5, side: 2 } as const;

/**
 * Check match's court: the whole playing area, at the room's own scale.
 *
 * More than half of all hits are struck further back than the room's court
 * draws (median 1.1 m behind the baseline, 99th percentile 5.6 m), so there a
 * hit at 1 m and one at 4 m sat on the same edge pixel. Where a shot is
 * placed by hand, that depth has to be on the drawing.
 */
export const CLEAN_COURT: CourtFrame = (() => {
  const wide = DOUBLES_WIDTH_M + CLEAN_RUNOFF_M.side * 2;
  const long = COURT_LENGTH_M + CLEAN_RUNOFF_M.back * 2;
  const { width, height, box } = ROOM_COURT;
  const pxX = (width * (box.right - box.left)) / 100 / DOUBLES_WIDTH_M;
  const pxY = (height * (box.bottom - box.top)) / 100 / COURT_LENGTH_M;
  const side = (CLEAN_RUNOFF_M.side / wide) * 100;
  const back = (CLEAN_RUNOFF_M.back / long) * 100;
  return {
    width: Math.round(wide * pxX),
    height: Math.round(long * pxY),
    box: { left: side, right: 100 - side, top: back, bottom: 100 - back },
    guides: [2, 4],
  };
})();

/**
 * How far onto the hitter's side a net ball is drawn when its recorded landing
 * is on the wrong side of the net (or on it).
 */
const NET_INSET_M = 0.3;

export type CourtMarkRole = "you" | "opp" | "out";

/** Where a mark's readout hangs, so it never covers the mark it explains. */
export interface ReadoutPlacement {
  /** Which side of the court box the readout sits beside. */
  side: "left" | "right";
  /** Its top edge, percent of the court box's height. */
  top: number;
}

/**
 * How far above the mark the readout's top edge sits, and the lowest top that
 * still leaves its three lines inside the card — percentages of the court box
 * (227px tall against a readout of roughly 68px).
 */
const READOUT_LIFT_PCT = 12;
const READOUT_MAX_TOP_PCT = 70;

/**
 * Which side of the court a mark at (`x`, `y`) — percentages of the court box
 * — is read on. A mark in the left half is read on the right and vice versa,
 * so the readout never lands on top of the marks around it, and the top is
 * clamped so the box stays inside the frame.
 *
 * `dock` is which side of the room the card itself is parked on. A readout
 * that hangs toward the room is fine — it has the room's width to spill
 * into — but one that hangs toward the room's edge runs off-screen, so a
 * card docked right always reads left and one docked left always reads
 * right, regardless of the mark's own half. Omit `dock` (point mode, where
 * the card is centred) and the mark's half decides, as before.
 */
export function readoutPlacement(
  x: number,
  y: number,
  dock?: "left" | "right",
): ReadoutPlacement {
  return {
    side: (dock ? dock === "right" : x > 50) ? "left" : "right",
    top: round(
      Math.min(READOUT_MAX_TOP_PCT, Math.max(0, y - READOUT_LIFT_PCT)),
    ),
  };
}

export interface CourtMark {
  shotId: string;
  kind: "contact" | "bounce";
  /** Percent of the court box, clamped to 0–100. */
  x: number;
  y: number;
  /**
   * From {@link markOpacity}, a multiple of {@link MARK_OPACITY_STEP} and never
   * 0 (a faded-out mark is omitted). Always 1 in match mode, which never fades.
   */
  opacity: number;
  role: CourtMarkRole;
  /** True only on the most recent bounce still on show — it carries the ring. */
  live: boolean;
  /**
   * The shot this mark came from. `FilmCourt`'s readout prints its stroke,
   * spin, speed, placement and result — never its coordinates, which is why an
   * end change leaves everything the card DRAWS identical (see the spec's
   * end-change case, which projects the shot out before comparing).
   */
  shot: MatchShot;
  /**
   * The shot's number in its point's rally, and the rally's length — both
   * `rallyNumbering`'s, so a faulted first serve and the second serve are
   * both shot 1 and the return is shot 2.
   */
  order: number;
  rallyShots: number;
  /**
   * Who struck it. Separate from {@link CourtMarkRole} because the role is the
   * verdict: an out ball reads "out" whichever player hit it, and the readout
   * still has to name them.
   */
  hitter: "you" | "opp";
}

export interface MatchCourtMark extends CourtMark {
  /** The point the shot belongs to — a match-mode mark seeks into it. */
  pointId: string;
}

const clampPct = (v: number) => Math.min(100, Math.max(0, v));
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Database frame → court-box percent. `youLow` says you are at the y = 0 end
 * for this point; otherwise the position is rotated 180° first. Not clamped
 * and not rounded: a place off the drawing is outside 0–100.
 */
export function courtPercent(
  xMeters: number,
  yMeters: number,
  youLow: boolean,
  box: CourtBox = COURT_BOX,
): { x: number; y: number } {
  const x = youLow ? xMeters : -xMeters;
  const y = youLow ? yMeters : COURT_LENGTH_M - yMeters;
  return {
    x: 50 + (x / DOUBLES_WIDTH_M) * (box.right - box.left),
    // y = 0 is your baseline, drawn at the bottom.
    y: box.bottom - (y / COURT_LENGTH_M) * (box.bottom - box.top),
  };
}

/** {@link courtPercent}, kept on the drawing. */
export function toCourtPercent(
  xMeters: number,
  yMeters: number,
  youLow: boolean,
  box: CourtBox = COURT_BOX,
): { x: number; y: number } {
  const at = courtPercent(xMeters, yMeters, youLow, box);
  return { x: round(clampPct(at.x)), y: round(clampPct(at.y)) };
}

/**
 * Court-box percent → database frame: the inverse of {@link toCourtPercent},
 * for a click on the court (Clean match prototype). Not clamped, so a click in
 * the run-off reads as outside the lines.
 */
export function fromCourtPercent(
  xPct: number,
  yPct: number,
  youLow: boolean,
  box: CourtBox = COURT_BOX,
): { x: number; y: number } {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const x = ((xPct - 50) / width) * DOUBLES_WIDTH_M;
  const y = ((box.bottom - yPct) / height) * COURT_LENGTH_M;
  return {
    x: round(youLow ? x : -x),
    y: round(youLow ? y : COURT_LENGTH_M - y),
  };
}

const isResult = (shot: MatchShot, result: string) =>
  shot.result?.trim().toLowerCase() === result;

/**
 * Which end you are on for one point: true = the y = 0 end. Null when the
 * shots cannot say — then the point draws nothing rather than guessing.
 *
 * Every measured contact votes: a shot you hit below the net says you are low,
 * one your opponent hit below the net says you are high. Only when no contact
 * is measured do landings vote (a ball you hit lands on the far side); net
 * balls are left out of that, since their landing is the untrustworthy one.
 */
export function youAreAtLowEnd(
  shots: readonly MatchShot[],
  youIsPlayer1: boolean,
): boolean | null {
  let votes = 0;
  for (const s of shots) {
    if (s.contactY == null) continue;
    const hitterLow = s.contactY < NET_Y_M;
    votes += hitterLow === (s.isPlayer1 === youIsPlayer1) ? 1 : -1;
  }
  if (votes === 0) {
    for (const s of shots) {
      if (s.landingY == null || isResult(s, "net")) continue;
      const hitterLow = s.landingY > NET_Y_M;
      votes += hitterLow === (s.isPlayer1 === youIsPlayer1) ? 1 : -1;
    }
  }
  return votes === 0 ? null : votes > 0;
}

function hitterOf(shot: MatchShot, youIsPlayer1: boolean): "you" | "opp" {
  return shot.isPlayer1 === youIsPlayer1 ? "you" : "opp";
}

function roleOf(shot: MatchShot, youIsPlayer1: boolean): CourtMarkRole {
  if (isResult(shot, "out")) return "out";
  return hitterOf(shot, youIsPlayer1);
}

/** Where the bounce is drawn, in the database frame; null = no bounce mark. */
function bouncePosition(
  shot: MatchShot,
  youLow: boolean,
  youIsPlayer1: boolean,
): { x: number; y: number } | null {
  if (shot.landingX == null || shot.landingY == null) return null;
  if (!isResult(shot, "net")) return { x: shot.landingX, y: shot.landingY };

  // A net ball never crossed: keep it on the hitter's side, decided by where
  // they struck it — and by the point's orientation only if that is unmeasured.
  const hitterLow =
    shot.contactY != null
      ? shot.contactY < NET_Y_M
      : (shot.isPlayer1 === youIsPlayer1) === youLow;
  const y = hitterLow
    ? Math.min(shot.landingY, NET_Y_M - NET_INSET_M)
    : Math.max(shot.landingY, NET_Y_M + NET_INSET_M);
  // Sideways, follow the ball's own path: where the contact → landing line
  // reaches the drawn spot. A landing already on the hitter's side, or an
  // unmeasured contact, has no crossing and keeps the landing's x.
  const x =
    netPathX(shot.contactX, shot.contactY, shot.landingX, shot.landingY, y) ??
    shot.landingX;
  return { x, y };
}

/** What every mark of one shot carries besides its own position. */
function detailOf(
  shot: MatchShot,
  youIsPlayer1: boolean,
  /** Rally number and rally length, from `rallyNumbering`. */
  order: number,
  rallyShots: number,
) {
  return {
    shot,
    order,
    rallyShots,
    hitter: hitterOf(shot, youIsPlayer1),
    role: roleOf(shot, youIsPlayer1),
    shotId: shot.id,
  };
}

type MarkDetail = ReturnType<typeof detailOf>;

function contactMark(
  shot: MatchShot,
  youLow: boolean,
  opacity: number,
  detail: MarkDetail,
  box?: CourtBox,
): CourtMark | null {
  if (shot.contactX == null || shot.contactY == null) return null;
  return {
    kind: "contact",
    ...toCourtPercent(shot.contactX, shot.contactY, youLow, box),
    opacity,
    live: false,
    ...detail,
  };
}

function bounceMark(
  shot: MatchShot,
  youLow: boolean,
  youIsPlayer1: boolean,
  opacity: number,
  detail: MarkDetail,
  box?: CourtBox,
): CourtMark | null {
  const at = bouncePosition(shot, youLow, youIsPlayer1);
  if (!at) return null;
  return {
    kind: "bounce",
    ...toCourtPercent(at.x, at.y, youLow, box),
    opacity,
    live: false,
    ...detail,
  };
}

/**
 * How the court is turned.
 *
 *   "camera"      The stored frame as the film shows it: y = 23.77 (the far
 *                 baseline, the top of the picture) at the top, +x to the
 *                 right. Only true for Advantage Intelligence matches, whose
 *                 frame is the vendor's camera frame plus one offset
 *                 (`metersToCourtFrame`) — so a mark sits where the ball is on
 *                 screen, and the players swap halves when they change ends,
 *                 exactly as they do in the film.
 *   "you-bottom"  You at the bottom whatever end you are on (`youAreAtLowEnd`).
 *                 For sources whose frame is not tied to the camera, and for
 *                 match mode, where shots from both ends are laid over each
 *                 other and have to share one orientation to mean anything.
 */
export type CourtView = "camera" | "you-bottom";

/**
 * When the ball of a shot lands, as a share of the way from its contact to the
 * next one. Measured on a real match's per-frame ball trajectories (414
 * consecutive strokes): the bounce falls at 0.42 / 0.62 / 0.85 of that gap
 * (p10 / p50 / p90). This is the fallback for a shot with neither a stored
 * landing time (`shots.bounce_video_time`, carried in as `ShotStop.bounce`) nor
 * a ball-paths match — every SwingVision shot, and every Advantage Intelligence
 * shot derived before that column was written.
 */
export const BOUNCE_REVEAL_SHARE = 0.6;
/** The same for a rally's last shot, which has no next contact: median flight. */
export const BOUNCE_REVEAL_SECONDS = 0.75;

/** The film time a shot's ball lands, when nothing measured it. */
export function estimatedBounceTime(
  contactTime: number,
  nextContactTime: number | null,
): number {
  return nextContactTime !== null && nextContactTime > contactTime
    ? contactTime + (nextContactTime - contactTime) * BOUNCE_REVEAL_SHARE
    : contactTime + BOUNCE_REVEAL_SECONDS;
}

/** One shot of a rally, placed on the film's own clock. */
export interface TimedShot {
  shot: MatchShot;
  /** Film time of the strike, seconds. */
  contactTime: number;
  /**
   * Film time of the landing when something measured it. Ignored when it is not
   * finite or falls before the contact; {@link estimatedBounceTime} is then used
   * instead.
   */
  bounceTime?: number | null;
}

export function bounceEventTime(
  timed: TimedShot,
  nextContactTime: number | null,
): number {
  const at = timed.bounceTime;
  if (at != null && Number.isFinite(at) && at >= timed.contactTime) return at;
  return estimatedBounceTime(timed.contactTime, nextContactTime);
}

/**
 * Point mode: the rally as it happens. `shots` is one point's timed shots in
 * rally order, and every mark's opacity is {@link markOpacity} of `filmTime`
 * against the moment it draws — the contact against its own contact time, the
 * bounce against the moment the ball landed. A mark that has faded out is
 * omitted rather than returned at 0.
 *
 * The court therefore tells no futures: a bounce appears when the ball lands,
 * not when it was struck, and seeking back takes it away again.
 *
 * The ring (`live`) is on the most recent bounce still on show, so it follows
 * the ball rather than the playhead.
 */
export function pointMarks(
  shots: readonly TimedShot[],
  opts: {
    youIsPlayer1: boolean;
    filmTime: number;
    view?: CourtView;
    /** The drawing the marks go on; absent, the room's own court. */
    box?: CourtBox;
    /**
     * The point's FULL shot list (`MatchPoint.shots`), timed or not — what
     * the marks are numbered from, since an untimed serve still decides where
     * the rally starts. Left out, the timed shots number themselves.
     */
    pointShots?: readonly MatchShot[];
  },
): CourtMark[] {
  const { youIsPlayer1, filmTime } = opts;
  // Orientation reads the WHOLE point so it cannot change mid-rally. The
  // camera view never rotates: `toCourtPercent`'s unrotated mapping already
  // puts the far baseline at the top.
  const plain = shots.map((s) => s.shot);
  const youLow =
    opts.view === "camera" ? true : youAreAtLowEnd(plain, youIsPlayer1);
  if (youLow === null) return [];
  const numbering = rallyNumbering(opts.pointShots ?? plain);

  const out: CourtMark[] = [];
  let liveIndex = -1;
  let liveAt = -Infinity;

  shots.forEach((timed, i) => {
    const detail = detailOf(
      timed.shot,
      youIsPlayer1,
      numbering.numbers.get(timed.shot.id) ?? i + 1,
      numbering.count,
    );

    const contactOpacity = markOpacity(filmTime, timed.contactTime);
    if (contactOpacity > 0) {
      const mark = contactMark(
        timed.shot,
        youLow,
        contactOpacity,
        detail,
        opts.box,
      );
      if (mark) out.push(mark);
    }

    const next = shots[i + 1];
    const at = bounceEventTime(timed, next ? next.contactTime : null);
    const bounceOpacity = markOpacity(filmTime, at);
    if (bounceOpacity > 0) {
      const mark = bounceMark(
        timed.shot,
        youLow,
        youIsPlayer1,
        bounceOpacity,
        detail,
        opts.box,
      );
      if (mark) {
        out.push(mark);
        if (at >= liveAt) {
          liveAt = at;
          liveIndex = out.length - 1;
        }
      }
    }
  });

  if (liveIndex >= 0) out[liveIndex] = { ...out[liveIndex], live: true };
  return out;
}

/**
 * Match mode: bounces only, no fade, nothing live. Pass the points of the
 * applied cut — the court follows it. Each point is oriented on its own, so
 * end changes never put your shots at the top.
 */
export function matchMarks(
  points: readonly MatchPoint[],
  opts: { youIsPlayer1: boolean },
): MatchCourtMark[] {
  const out: MatchCourtMark[] = [];
  for (const point of points) {
    const shots = point.shots ?? [];
    const youLow = youAreAtLowEnd(shots, opts.youIsPlayer1);
    if (youLow === null) continue;
    const numbering = rallyNumbering(shots);
    shots.forEach((shot, i) => {
      // A let's landing is no bounce of the match: the serve was hit again.
      if (isLetResult(shot.result)) return;
      const mark = bounceMark(
        shot,
        youLow,
        opts.youIsPlayer1,
        1,
        detailOf(
          shot,
          opts.youIsPlayer1,
          numbering.numbers.get(shot.id) ?? i + 1,
          numbering.count,
        ),
      );
      if (mark) out.push({ ...mark, pointId: point.id });
    });
  }
  return out;
}
