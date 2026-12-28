import { TABLE_HEADER_PAD } from "@/components/dashboard/shared/table-header";
import { cn } from "@/lib/utils";
import {
  OPPONENTS_COLUMNS,
  OPPONENTS_GRID_COLS,
  OPPONENTS_ROW_FRAME,
  TEAM_OPPONENTS_COLUMNS,
  TEAM_OPPONENTS_GRID_COLS,
  type OpponentsScope,
} from "./opponents-table-layout";

/**
 * The header row of an Opponents table — shared by the table, the skeleton
 * and the day-zero ghost, on either page (`scope`).
 */
export function OpponentsTableHeader({
  scope = "personal",
}: {
  scope?: OpponentsScope;
}) {
  const team = scope === "team";
  const columns = team ? TEAM_OPPONENTS_COLUMNS : OPPONENTS_COLUMNS;
  return (
    <div
      className={cn(OPPONENTS_ROW_FRAME, TABLE_HEADER_PAD)}
      style={team ? TEAM_OPPONENTS_GRID_COLS : OPPONENTS_GRID_COLS}
    >
      {columns.map((label) => (
        <span key={label} className="eyebrow-sm min-w-0 truncate">
          {label}
        </span>
      ))}
    </div>
  );
}
