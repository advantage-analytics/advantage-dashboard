import {
  laneOf,
  SINGLES_HALF_M,
  type ApproachLane,
} from "../match-filters/approach";
import type { Hand } from "../match-filters/shot-geometry";
import type { Cut, StatRow, VizDot } from "./viz-model";

/**
 * The zones of Approaches, which has neither service boxes nor depth bands:
 * the third of the court each went to, the same split as the card's bar and
 * its Statistics rows. Each third is parted at the service line.
 */

/** Metres: lateral to the hitter's right, depth past the net. */
export interface SectionRect {
  left: number;
  right: number;
  near: number;
  far: number;
}

export interface CourtSection {
  key: ApproachLane;
  /** The word on the court. */
  name: string;
  /** What its label calls it: the Statistics row's own words. */
  title: string;
  count: number;
  won: number;
  /** The third past the service line, then short of it. */
  parts: { deep: boolean; count: number; won: number }[];
}

export const BASELINE_M = 11.885;
const SERVICE_LINE_M = 6.4;
const THIRD_M = (2 * SINGLES_HALF_M) / 3;
const LANES = ["left", "middle", "right"] as const;

/** Where a third is; with `deep`, only that side of the service line. */
export function sectionRect(key: ApproachLane, deep?: boolean): SectionRect {
  const left = -SINGLES_HALF_M + LANES.indexOf(key) * THIRD_M;
  return {
    left,
    right: left + THIRD_M,
    near: deep === true ? SERVICE_LINE_M : 0,
    far: deep === false ? SERVICE_LINE_M : BASELINE_M,
  };
}

const LANE_TITLE: Record<string, string> = {
  "Their FH": "Their forehand",
  "Their BH": "Their backhand",
};

function tally(dots: readonly VizDot[]) {
  return {
    count: dots.length,
    won: dots.filter((dot) => dot.outcome === "won").length,
  };
}

/**
 * `dots` counted into their thirds, or `null` on any other cut.
 * `leftIsForehand` names them (`approachLaneText`); omitted, it is read off
 * the dots.
 */
export function courtSectionsFor(
  cut: Cut,
  dots: VizDot[],
  leftIsForehand: boolean | null = approachLeftLaneSide(dots),
): CourtSection[] | null {
  if (cut !== "approaches") return null;
  const names = approachLaneText(leftIsForehand);
  return LANES.map((key) => {
    const own = dots.filter((dot) => laneOf(dot.lateralM) === key);
    const name = names[key];
    return {
      key,
      name,
      title: LANE_TITLE[name] ?? name,
      ...tally(own),
      parts: [true, false].map((deep) => ({
        deep,
        ...tally(own.filter((d) => d.depthM >= SERVICE_LINE_M === deep)),
      })),
    };
  });
}

/** As a Statistics row rounds it; `null` where nothing landed. */
function winPctOf({
  count,
  won,
}: {
  count: number;
  won: number;
}): number | null {
  return count === 0 ? null : Math.round((won / count) * 100);
}

/** What a third's deep or short part is called where it is pointed at. */
export function sectionTitle(title: string, deep: boolean): string {
  return `${title}, ${deep ? "deep" : "short"}`;
}

/** One part of a third, worded as a Statistics row. */
export function sectionStatRow(
  { key, title, parts }: CourtSection,
  deep: boolean,
): StatRow {
  const { count, won } = parts.find((part) => part.deep === deep)!;
  return {
    key,
    label: sectionTitle(title, deep),
    count,
    won,
    winPct: winPctOf({ count, won }),
  };
}

/**
 * The words over each hitter's-view third, left to right: the opponent's
 * wing when one hand sides the apron (`true`: their forehand on the left, a
 * right-hander), or the hitter's own sides when none does (`null`).
 */
export function approachLaneText(leftIsForehand: boolean | null) {
  if (leftIsForehand === null)
    return { left: "Left", middle: "Middle", right: "Right" } as const;
  return {
    left: leftIsForehand ? "Their FH" : "Their BH",
    middle: "Middle",
    right: leftIsForehand ? "Their BH" : "Their FH",
  } as const;
}

/**
 * The opponent's hand behind one dot: its own `opponentHand`, else read off
 * a wing worked out from a KNOWN hand (`handAssumed: false`) whose placement
 * sits in an outer third. `null` is an assumed hand; `undefined`, a dot that
 * cannot say (a hand-built dot in the middle third, or one with no meta).
 */
function dotOpponentHand(d: VizDot): Hand | null | undefined {
  const meta = d.meta;
  if (!meta) return undefined;
  if (meta.handAssumed === true) return null;
  if (meta.opponentHand !== undefined) return meta.opponentHand;
  const wing = meta.wing;
  if (meta.handAssumed !== false || !wing || wing === "middle")
    return undefined;
  const lane = laneOf(d.lateralM);
  if (lane === "middle") return undefined;
  return (lane === "left") === (wing === "forehand") ? "right" : "left";
}

/**
 * Which way the apron's thirds are named, read off the dots — for a court
 * over several opponents (the season's), which has no one hand to pass.
 * Every dot from one KNOWN hand: `true` for a right-hander (their forehand
 * is the hitter's left third, `wingOf`), `false` for a left-hander. Dots
 * that do not share one known hand — two hands, any hand assumed — or no
 * dot that says: `null`, and the thirds read "Left · Middle · Right" from
 * the hitter's side. So an empty court names the hitter's sides too.
 */
export function approachLeftLaneSide(dots: VizDot[]): boolean | null {
  let shared: Hand | undefined;
  for (const d of dots) {
    const hand = dotOpponentHand(d);
    if (hand === undefined) continue;
    if (hand === null) return null;
    if (shared !== undefined && shared !== hand) return null;
    shared = hand;
  }
  return shared === undefined ? null : shared === "right";
}
