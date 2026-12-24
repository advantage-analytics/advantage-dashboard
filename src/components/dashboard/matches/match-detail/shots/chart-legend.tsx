import { COURT_FILL, HEX_COLORS, ZONE_WASH } from "./court-art";
import { zoneShade } from "./court-geometry";
import { HEX_SIZES, hexPoints } from "./hexagons";

const WORD_CLASS = "text-micro whitespace-nowrap text-[var(--ink-600)]";

function Hexagon({
  radius,
  fill,
  edge = fill,
}: {
  radius: number;
  fill: string;
  edge?: string;
}) {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true">
      <polygon
        points={hexPoints(6, 6, radius)}
        fill={fill}
        stroke={edge}
        strokeWidth={0.8}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The Heat chart's key, in the court's own marks: lost, even, won, then
 *  small to large. The tints between read by themselves, and a hexagon's
 *  label has the figures. */
export function HexLegend() {
  return (
    <span className="inline-flex items-center gap-5">
      <span className="inline-flex items-center gap-1.5">
        <span className={WORD_CLASS}>Lost</span>
        <span className="inline-flex gap-px">
          <Hexagon radius={5} fill={HEX_COLORS[0]} />
          <Hexagon radius={5} fill={HEX_COLORS[2]} edge="var(--ink-300)" />
          <Hexagon radius={5} fill={HEX_COLORS[4]} />
        </span>
        <span className={WORD_CLASS}>Won</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-flex gap-px">
          {[HEX_SIZES[0], HEX_SIZES[1], HEX_SIZES[3]].map((size) => (
            <Hexagon key={size} radius={5 * size} fill="var(--ink-400)" />
          ))}
        </span>
        <span className={WORD_CLASS}>More shots</span>
      </span>
    </span>
  );
}

/** The Zones key: the names are on the court, so only the shade needs one. */
export function ZoneLegend() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-flex overflow-hidden rounded-[2px]"
        aria-hidden="true"
      >
        {[0.1, 0.55, 1].map((share) => (
          <span
            key={share}
            className="h-2.5 w-3.5"
            style={{
              background: `color-mix(in srgb, ${ZONE_WASH} ${zoneShade(share, 1) * 100}%, ${COURT_FILL})`,
            }}
          />
        ))}
      </span>
      <span className={WORD_CLASS}>More shots</span>
    </span>
  );
}
