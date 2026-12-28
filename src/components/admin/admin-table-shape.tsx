"use client";

import { useEffect } from "react";
import { PendingBar } from "@/components/dashboard/loading/pending";
import {
  isTally,
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * What an admin list last drew as it opens: how many rows, and the counts its
 * view pills carried. The pills' counts set their width, so without them the
 * menus beside them slide when the page lands. One list for every admin.
 */
interface AdminTableShape {
  rows: number;
  counts: Record<string, number>;
}

const ADMIN = "all";
/** Past this the rows are far below any window's fold. */
const MOST_ROWS = 40;

const surface = (table: string) => `admin-table:${table}`;

function isAdminTableShape(value: unknown): value is AdminTableShape {
  const shape = value as AdminTableShape | null;
  return (
    !!shape &&
    isTally(shape.rows) &&
    typeof shape.counts === "object" &&
    shape.counts !== null &&
    Object.values(shape.counts).every(isTally)
  );
}

interface Pill {
  value: string;
  count?: number | null;
}

/**
 * Records the list. `opening` is false while a view or filter is on: the
 * skeleton draws the page as it opens, not as it was last cut.
 */
export function useRememberAdminTable(
  table: string,
  rows: number,
  pills: readonly Pill[] = [],
  opening = true,
): void {
  const serialised = JSON.stringify({
    rows,
    counts: Object.fromEntries(
      pills.flatMap(({ value, count }) =>
        count == null ? [] : [[value, count]],
      ),
    ),
  } satisfies AdminTableShape);
  useEffect(() => {
    if (opening) rememberShape(surface(table), ADMIN, JSON.parse(serialised));
  }, [table, serialised, opening]);
}

/** `useRememberAdminTable` for a page drawn on the server. Draws nothing. */
export function RememberAdminTable({
  table,
  rows,
  pills,
}: {
  table: string;
  rows: number;
  pills?: readonly Pill[];
}) {
  useRememberAdminTable(table, rows, pills);
  return null;
}

/** `rows` is undefined before the list was ever drawn on this device. */
export function useRecalledAdminTable(table: string) {
  const shape = useRecalledShape(surface(table), ADMIN, isAdminTableShape);
  return {
    rows: shape && Math.min(shape.rows, MOST_ROWS),
    counts: shape?.counts,
    /** The pills with the counts they last had, for `CountPills held`. */
    pills: <T extends Pill>(options: readonly T[]): T[] =>
      options.map((option) => ({
        ...option,
        count: shape?.counts[option.value],
      })),
  };
}

/** `TableEmptyBody`'s box, for a list that was empty. */
export function EmptyRowsPending() {
  return (
    <div className="flex h-[156px] flex-col items-center justify-center gap-2.5">
      <PendingBar className="size-4" />
      <PendingBar className="h-3 w-44" />
    </div>
  );
}
