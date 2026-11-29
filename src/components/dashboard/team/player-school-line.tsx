"use client";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

/**
 * The school under a player's name (profile header D): `abbrev · conference`,
 * the abbreviation at ink-600 and the conference at ink-500, with the full
 * school name in the dark tooltip. A school with no abbreviation shows its
 * name instead and then needs no tooltip. The abbreviation is hidden from a
 * reader, who hears the full name.
 *
 * A client module on purpose, like `CoachManagedMark`: `ChromeTooltip` hands
 * its child to a Radix Slot, which renders nothing for an element built in a
 * Server Component (`tests/server-slot-children.spec.ts`).
 */
export function PlayerSchoolLine({
  name,
  abbrev,
  conference,
}: {
  /** `programs.school_name`, the full official name. */
  name: string;
  /** `programs.school_abbrev` ("UGA"); null shows `name`. */
  abbrev: string | null;
  conference: string | null;
}) {
  const suffix = conference ? (
    <span className="text-[var(--ink-500)]"> · {conference}</span>
  ) : null;

  if (!abbrev) {
    // Wraps: with no tooltip, a cut name could not be read anywhere.
    return (
      <span className="min-w-0 text-[12px] leading-[18px] [overflow-wrap:anywhere] text-[var(--ink-600)]">
        {name}
        {suffix}
      </span>
    );
  }

  return (
    <span className="flex min-w-0">
      <ChromeTooltip label={name} side="bottom" align="start" wrap>
        <span
          tabIndex={0}
          className="relative min-w-0 cursor-default truncate rounded-[var(--radius-cell)] text-[12px] leading-[18px] text-[var(--ink-600)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        >
          <span aria-hidden="true">{abbrev}</span>
          <span className="sr-only">{name}</span>
          {suffix}
        </span>
      </ChromeTooltip>
    </span>
  );
}
