import { isServeStroke, type LabelStroke } from "@/lib/services/labels/session";
import { COURT_LENGTH, NET_Y, halfOf } from "./court-geometry";

/**
 * The words of a shot row's direction cell and its tooltip. Pure, in the
 * labels' court frame (court-geometry.ts): `y` in metres from the near
 * baseline. The row shows no coordinates, so the tooltip says where the ball
 * was hit and landed in court terms.
 */

/** The court's service line, metres from the net. */
const SERVICE_LINE_FROM_NET = 6.4;
const m = (n: number) => `${Math.abs(n).toFixed(2)} m`;

/** "0.65 m behind the near baseline", "in the far service box, 3.10 m from the net". */
export function depthWords(y: number): string {
  const half = halfOf(y);
  const fromBaseline = half === "near" ? y : COURT_LENGTH - y;
  const fromNet = Math.abs(y - NET_Y);
  if (fromBaseline < 0) return `${m(fromBaseline)} behind the ${half} baseline`;
  if (fromNet <= SERVICE_LINE_FROM_NET) {
    return `in the ${half} service box, ${m(fromNet)} from the net`;
  }
  return `${m(fromBaseline)} inside the ${half} baseline`;
}

export interface SpotWords {
  label: string;
  detail: string[];
}

/** The end of a stroke still to be placed on the court. */
export type UnplacedEnd = "hit" | "landing";

/** What the row says in the direction's place: the next click on the court. */
export const PLACE_LABEL: Record<UnplacedEnd, string> = {
  hit: "Place hit",
  landing: "Place landing",
};

interface Spots {
  contactX: number | null;
  contactY: number | null;
  landingX: number | null;
  landingY: number | null;
}

const spot = (x: number | null, y: number | null) =>
  x === null || y === null ? null : depthWords(y);

/** The tooltip on "Place hit" / "Place landing": what is missing, then how. */
export function unplacedWords(next: UnplacedEnd, shot: Spots): SpotWords {
  const landed = spot(shot.landingX, shot.landingY);
  if (next === "landing") {
    return {
      label: "Landing isn’t placed yet",
      detail: ["Click where the ball landed on the court"],
    };
  }
  return {
    label: landed
      ? "Hit isn’t placed yet"
      : "Hit and landing aren’t placed yet",
    detail: ["Click where the ball was hit on the court"],
  };
}

/** The direction's tooltip: the direction, then where the ball was hit and landed. */
export function directionWords(
  direction: string,
  shot: Spots & { stroke: LabelStroke | null },
  {
    filledFrom = null,
    apart = null,
  }: {
    /** The stroke whose contact stands in for this landing: it had no bounce. */
    filledFrom?: number | null;
    /** A stored landing away from where the next air stroke met the ball. */
    apart?: { shot: number; metres: number } | null;
  } = {},
): SpotWords {
  const hit = spot(shot.contactX, shot.contactY);
  const landed = spot(shot.landingX, shot.landingY);
  return {
    label: isServeStroke(shot.stroke) ? `${direction} serve` : direction,
    detail: [
      ...(hit ? [`Hit ${hit}`] : []),
      ...(filledFrom !== null
        ? [`No bounce: shot ${filledFrom} met the ball ${landed}`]
        : landed
          ? [`Landed ${landed}`]
          : []),
      ...(apart
        ? [
            `${apart.metres.toFixed(1)} m from where shot ${apart.shot} met the ball`,
          ]
        : []),
    ],
  };
}
