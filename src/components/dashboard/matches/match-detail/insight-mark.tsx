import type { ReactNode } from "react";
import Image from "next/image";

/**
 * The engine mark at the size F2 and F3 draw it beside small text: a 16px
 * ink-900 square with the 9×6 swoosh inverted to white (the frame's
 * `logo-mark.svg` is `/logos/logo3.svg` here, as on Home's Focus card). With a
 * `label` the mark is an image that names the engine; without one it is
 * decoration beside the visible credit.
 *
 * Its own file so the report's insight card, its empty state and the pane
 * skeleton (`loading/match-report-pending.tsx`) draw one mark.
 *
 * `writing`: a faint light crosses it while a summary is being written
 * (globals.css › The summary being written).
 */
export function InsightMark({
  label,
  writing = false,
}: {
  label?: string;
  writing?: boolean;
}) {
  return (
    <span
      data-summary-mark={writing ? "" : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="flex size-4 shrink-0 items-center justify-center rounded-[3px] bg-[var(--ink-900)]"
    >
      <Image
        src="/logos/logo3.svg"
        alt=""
        width={9}
        height={6}
        className="brightness-0 invert"
        aria-hidden="true"
      />
    </span>
  );
}

/**
 * The foot of every insight card: the rule, then the mark and the engine's
 * name, with whatever the card adds after them (`children`). One row, so the
 * report's card, its empty state, the profile's cards and the skeletons
 * cannot drift apart.
 *
 * It takes back the card's 12px bottom padding and centres its line in 38px,
 * so the space above and below the mark is the same 11px. The name is set on
 * the mark's own 16px line: on `.text-micro`'s 15.4px one its capitals sat a
 * pixel above the middle of the mark. `.text-micro` is unlayered, so that
 * line height goes inline (`FOOT_LINE`), for this name and for whatever a
 * card writes beside it.
 */
export const FOOT_LINE = { lineHeight: "16px" } as const;

export function InsightFoot({
  children,
  writing,
}: {
  children?: ReactNode;
  /** See `InsightMark`. */
  writing?: boolean;
}) {
  return (
    <div className="mt-1 -mb-3 flex h-[39px] items-center gap-[7px] border-t border-[var(--border-hairline)]">
      <InsightMark writing={writing} />
      <span className="text-micro" style={FOOT_LINE}>
        Advantage Intelligence
      </span>
      {children}
    </div>
  );
}
