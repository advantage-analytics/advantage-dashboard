import { LINE_COLOR } from "./court-colors";

/** The dashed line between two zones. Solid lines are the court's own, so a
 *  dash always means "ours". The hovered zone's edge lies over it, stronger
 *  (`OutlineRect`). */
export function ZoneDivider(line: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}) {
  return (
    <line
      data-zone-divider=""
      {...line}
      stroke={LINE_COLOR}
      strokeOpacity={0.75}
      strokeWidth={1}
      strokeDasharray="4 3"
      vectorEffect="non-scaling-stroke"
      pointerEvents="none"
    />
  );
}
