import { cn } from "@/lib/utils";
import { HEX_COLORS, LINE_COLOR } from "./court-art";
import { hexMarkRadius, hexPoints, type HexField } from "./hexagons";
import { courtSpotProps, HEX_SPOT_TITLE } from "./court-spot";

/**
 * The Heat chart's hexagons (`hexagons.ts` works them out): bigger for more
 * shots, red to green for points lost to won.
 *
 * On a card the whole cell takes the pointer, however small its mark, and
 * says what it holds (`courtSpotProps`). The opened court finds the hexagon
 * under the pointer itself (`hexAt`) and passes it as `activeKey`, so the
 * layer stays deaf there and a click still reaches the zone underneath.
 */
export function HexLayer({
  field,
  activeKey,
}: {
  field: HexField;
  /** The opened court's hovered hexagon; omitted on a card. */
  activeKey?: string | null;
}) {
  const onCard = activeKey === undefined;
  const { radius, turned } = field;
  const average = {
    name: "Average",
    count: field.total,
    won: field.totalWon,
  };
  return (
    <g data-viz-hexagons="" pointerEvents={onCard ? undefined : "none"}>
      {field.cells.map((cell) => {
        const size = hexMarkRadius(cell, radius);
        const color = HEX_COLORS[cell.tone];
        return (
          <g
            key={cell.key}
            data-viz-hexagon={cell.size}
            className={onCard ? "group/hex" : undefined}
            {...(onCard
              ? courtSpotProps({
                  title: HEX_SPOT_TITLE,
                  count: cell.count,
                  won: cell.won,
                  average,
                })
              : {})}
          >
            {onCard && (
              <polygon
                points={hexPoints(cell.x, cell.y, radius, turned)}
                fill="transparent"
              />
            )}
            <polygon
              data-viz-hexagon-mark=""
              points={hexPoints(cell.x, cell.y, size, turned)}
              fill={color}
              stroke={color}
              strokeWidth={1}
              strokeLinejoin="round"
              pointerEvents="none"
            />
            {(onCard || cell.key === activeKey) && (
              <polygon
                points={hexPoints(cell.x, cell.y, size + 1.4, turned)}
                fill="none"
                stroke={LINE_COLOR}
                strokeWidth={1.1}
                strokeLinejoin="round"
                pointerEvents="none"
                className={cn(
                  onCard && "opacity-0 group-hover/hex:opacity-100",
                )}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}
