/**
 * Settings › Plan's gift cards, layout 2 "Tile" (picked 2026-12-16): a 104px
 * grey tile holding a flat, front-on present beside the text, the title level
 * with the tile's top. The free first match and the 10%-off invite share it;
 * the invite's present carries a "10%" tag tied to the bow.
 *
 * The present is flat on purpose: no outline, no perspective, the app's own
 * blues from the token ramp (never a literal hex), a white ribbon and a
 * two-loop bow. Decorative: every word it stands for is in the text beside it.
 */

/** The gift cards' one anatomy: the tile, then a content column. */
export function GiftTile({
  label,
  art,
  children,
}: {
  /** The section's accessible name. */
  label: string;
  art: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-6 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 py-5 shadow-[var(--shadow-card)]"
    >
      <span className="flex size-[104px] items-center justify-center rounded-[var(--radius-card)] bg-[var(--surface-page)]">
        {art}
      </span>
      <div className="flex min-w-0 flex-col gap-4 pt-1">{children}</div>
    </section>
  );
}

/** Box, shaded third, lid and ribbon: the part both presents share. */
function PresentBody({ id }: { id: string }) {
  return (
    <>
      <defs>
        <clipPath id={`${id}-box`}>
          <rect x="16" y="50" width="88" height="56" rx="6" />
        </clipPath>
        <clipPath id={`${id}-lid`}>
          <rect x="10" y="34" width="100" height="18" rx="5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-box)`}>
        <rect x="16" y="50" width="88" height="56" fill="var(--blue)" />
        <rect x="78" y="50" width="26" height="56" fill="var(--blue-hover)" />
        <rect x="53" y="50" width="14" height="56" fill="var(--surface-card)" />
        <rect x="16" y="50" width="88" height="5" fill="rgba(13,13,13,0.10)" />
      </g>
      <g clipPath={`url(#${id}-lid)`}>
        <rect x="10" y="34" width="100" height="18" fill="var(--viz-you-mid)" />
        <rect x="80" y="34" width="30" height="18" fill="var(--blue)" />
        <rect x="53" y="34" width="14" height="18" fill="var(--blue-pressed)" />
      </g>
      <path
        d="M60 35 C51 14 27 13 31 28 C34 37 50 36 60 35 Z"
        fill="var(--viz-you-light)"
      />
      <path
        d="M60 35 C69 14 93 13 89 28 C86 37 70 36 60 35 Z"
        fill="var(--viz-you-mid)"
      />
    </>
  );
}

const KNOT = (
  <rect x="53" y="27" width="14" height="11" rx="4" fill="var(--blue-soft)" />
);

/** The free first match's present. */
export function FlatPresent({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 110" aria-hidden="true" className={className}>
      <PresentBody id="flat-present" />
      {KNOT}
    </svg>
  );
}

/** The same present, given: a white "10%" tag tied to the bow. */
export function GivePresent({
  className,
  percent,
}: {
  className?: string;
  percent: number;
}) {
  return (
    <svg viewBox="0 0 136 110" aria-hidden="true" className={className}>
      <PresentBody id="give-present" />
      <path
        d="M64 33 C78 33 90 44 96 58"
        fill="none"
        stroke="var(--ink-400)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <g transform="rotate(10 112 68)">
        <path
          d="M92 59 L98 53 L131 53 L131 83 L98 83 L92 77 Z"
          fill="var(--surface-card)"
          stroke="rgba(13,13,13,0.16)"
          strokeWidth="1"
        />
        <circle cx="98" cy="68" r="2" fill="var(--ink-300)" />
        <text
          x="115"
          y="72.5"
          textAnchor="middle"
          fontSize="13"
          fontWeight="600"
          fill="var(--blue)"
          fontFamily="var(--font-inter), Inter, sans-serif"
        >
          {percent}%
        </text>
      </g>
      {KNOT}
    </svg>
  );
}
