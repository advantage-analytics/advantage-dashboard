export type LifecycleValue =
  "all" | "new" | "team" | "scouting" | "in-progress";

const LABEL: Record<LifecycleValue, string> = {
  all: "All",
  new: "New",
  team: "Team",
  scouting: "Scouting",
  "in-progress": "In progress",
};

/**
 * The views a reader gets. Program staff read scouting film beside the
 * program's own matches, so theirs separate the two; an upload still running
 * is in New, and Filters › Analysis finds any other. Everyone else has no film
 * to tell apart (row security never returns it) and keeps In progress.
 */
export function matchViews(canScout: boolean): LifecycleValue[] {
  return canScout
    ? ["all", "new", "team", "scouting"]
    : ["all", "new", "in-progress"];
}

/**
 * All · New · Team · Scouting — the view switcher over one list.
 *
 * Status pills, not filter chips: a fixed set of mutually exclusive views
 * of the same rows (Updated Design System 19f, applied on Matches in Platform
 * Audit Pb2). They carry no counts and no dots; the count lives in the page's
 * subline and footer.
 *
 * New is what was uploaded in the last `NEW_UPLOAD_DAYS`, latest first — not
 * what is unread, which is the row's own blue dot (2026-12-23).
 *
 * 26px pill, hairline border; the active one takes border-medium +
 * surface-subtle + ink-900 at weight 500.
 */
export function LifecycleChips({
  active,
  onSelect,
  showScouting = false,
}: {
  active: LifecycleValue;
  onSelect: (value: LifecycleValue) => void;
  /** Program staff, the only readers of scouting film (`isProgramStaff`). */
  showScouting?: boolean;
}) {
  const chips = matchViews(showScouting).map((value) => ({
    value,
    label: LABEL[value],
  }));

  return (
    <div className="flex items-center gap-2" role="group" aria-label="View">
      {chips.map((chip) => {
        const isActive = active === chip.value;
        return (
          <button
            key={chip.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(chip.value)}
            className={`flex h-[26px] items-center rounded-[var(--radius-pill)] px-[11px] text-[12px] transition-colors duration-[var(--duration-hover)] ${
              isActive ? "" : "hover:bg-[var(--surface-subtle)]"
            }`}
            style={{
              border: `1px solid var(${isActive ? "--border-medium" : "--border-hairline"})`,
              // Only the active chip pins a background inline; rest chips leave it
              // unset so the hover class can paint the surface-subtle wash (an
              // inline `transparent` would beat the class and kill the hover —
              // the design's rest chips wash on hover, `style-hover` in Pb2).
              background: isActive ? "var(--surface-subtle)" : undefined,
              color: isActive ? "var(--ink-900)" : "var(--ink-600)",
              fontWeight: isActive ? 500 : 400,
            }}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}
