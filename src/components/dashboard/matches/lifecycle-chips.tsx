export type LifecycleValue = "all" | "new" | "in-progress" | "scouting";

/**
 * All · New · In progress — the view switcher over one list.
 *
 * Status pills, not filter chips: a fixed set of mutually exclusive views
 * of the same rows (Updated Design System 19f, applied on Matches in Platform
 * Audit Pb2). They carry no counts and no dots — the unread signal already
 * lives in the tray dot and the row's own New pill, so a third copy is noise;
 * the count lives in the page's subline instead.
 *
 * 26px pill, hairline border; the active one takes border-medium +
 * surface-subtle + ink-900 at weight 500.
 *
 * Scouting (`showScouting`) is the one pill that is a kind of match rather
 * than a state: film of two players who are both somebody else's. It is drawn
 * for program staff alone, the only readers of scouting film; a player's pill
 * would only ever be empty. Film stays in All as well.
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
  const chips: { value: LifecycleValue; label: string }[] = [
    { value: "all", label: "All" },
    { value: "new", label: "New" },
    { value: "in-progress", label: "In progress" },
    ...(showScouting
      ? [{ value: "scouting" as const, label: "Scouting" }]
      : []),
  ];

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
