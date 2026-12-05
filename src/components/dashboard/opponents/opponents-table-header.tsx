import { TABLE_HEADER_PAD } from "@/components/dashboard/shared/table-header";
import { LIST_TRACK_TRANSITION } from "@/components/dashboard/matches/match-list-layout";
import { cn } from "@/lib/utils";
import {
  OPPONENTS_COLUMNS,
  OPPONENTS_GRID_COLS,
  OPPONENTS_ROW_FRAME,
  personalOpponentsGrid,
  TEAM_OPPONENTS_COLUMNS,
  TEAM_OPPONENTS_GRID_COLS,
} from "./opponents-table-layout";

/**
 * The header row of an Opponents table — shared by the table, the skeleton
 * and the day-zero ghost, on either page (`scope`).
 *
 * Only the live personal table passes `compact`, its drawer being open beside
 * it; the team table has no drawer, and skeletons and ghosts keep the resting
 * tracks.
 */
export function OpponentsTableHeader(props: {
  scope?: "personal" | "team";
  compact?: boolean;
}) {
  const team = props.scope === "team";
  const grid =
    team || props.compact === undefined
      ? null
      : personalOpponentsGrid(props.compact);
  const resting = team ? TEAM_OPPONENTS_GRID_COLS : OPPONENTS_GRID_COLS;
  const columns = team ? TEAM_OPPONENTS_COLUMNS : OPPONENTS_COLUMNS;
  return (
    <div
      className={cn(
        OPPONENTS_ROW_FRAME,
        TABLE_HEADER_PAD,
        grid && [grid.className, LIST_TRACK_TRANSITION],
      )}
      style={grid ? grid.style : resting}
    >
      {columns.map((label) => (
        <span key={label} className="eyebrow-sm min-w-0 truncate">
          {label}
        </span>
      ))}
    </div>
  );
}
