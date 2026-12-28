"use client";

import { useState } from "react";
import Link from "next/link";
import { Kbd } from "@/components/ui/kbd";
import { replayUnmask } from "@/lib/ui/replay-unmask";
import { cn } from "@/lib/utils";
import { RailTooltip } from "./rail-tooltip";

/**
 * One row of the sidebar, at either width.
 *
 * The glyph sits in a fixed 40px column pinned to the panel's left padding, in
 * BOTH widths. That is what makes the transition read as the edge travelling
 * rather than the contents rearranging — nothing moves horizontally, the labels
 * simply fade in behind the advancing edge.
 *
 * Active is a `surface-subtle` wash with an `ink-900` glyph. No blue and no
 * left stripe: blue is reserved for actions, and where you already are is not
 * an action.
 *
 * Collapsed, the label moves to a tooltip on the row's own 40px target. (An
 * earlier pass dropped tooltips because the 120ms hover peek always beat the
 * 400ms tooltip to the punch. The panel is toggle-driven now — hovering the
 * rail does nothing — so the tooltip is the only way a collapsed row can say
 * its name to a pointer.)
 */
export function RailItem({
  href,
  label,
  icon: Icon,
  active,
  expanded,
  /** Rendered inline once expanded, and inside the tooltip when collapsed —
   *  only the toggle uses it. */
  shortcut,
  /** Set by the toggle row, which is the control for the panel's own state. */
  ariaExpanded,
  onClick,
  as = "link",
  /** Marks a route whose page renders `ComingSoonPage` rather than the real
   *  feature. Surfaces as a dimmed second line in the collapsed tooltip and
   *  widens the row's `aria-label`. */
  comingSoon,
}: {
  href?: string;
  /** Reads through in session replays (`replayUnmask()`), so it must be
   *  written in the source — never a workspace, program or person's name. */
  label: string;
  icon: React.ComponentType<
    React.SVGProps<SVGSVGElement> & { strokeWidth?: number }
  >;
  active?: boolean;
  expanded: boolean;
  shortcut?: string;
  ariaExpanded?: boolean;
  /** Receives the click, so a link can `preventDefault` and ask first. */
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  as?: "link" | "button";
  comingSoon?: boolean;
}) {
  /**
   * Prefetch on intent, not on sight. Every rail link is on screen on every
   * page, so the default (prefetch whatever is in the viewport) asked the
   * server for all of them on each load, each one a billed function run for a
   * page most visits never open. Hover, touch or keyboard focus still warms
   * the one about to be clicked.
   */
  const [intent, setIntent] = useState(false);

  /** Labels arrive behind the advancing edge, and leave before it moves. */
  const fade = expanded
    ? "opacity-100 delay-[80ms] duration-[120ms]"
    : "opacity-0 delay-0 duration-[80ms]";

  const body = (
    <>
      {/* The fixed 40px column. Its width never changes, at either sidebar
          width, which is the entire reason icons do not shift. */}
      <span className="flex size-[var(--rail-icon-col)] shrink-0 items-center justify-center">
        <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </span>
      {/* Readable in session replays: the only caller passes the
          `nav.ts` destinations and the toggle's two words. */}
      <span
        aria-hidden={!expanded}
        {...replayUnmask()}
        className={cn(
          "min-w-0 flex-1 truncate text-left text-[13px] transition-opacity ease-[var(--ease-primary)]",
          fade,
        )}
      >
        {label}
      </span>
      {shortcut && (
        <span
          aria-hidden="true"
          className={cn(
            "mr-2 flex shrink-0 gap-1 transition-opacity ease-[var(--ease-primary)]",
            fade,
          )}
        >
          {[...shortcut].map((key) => (
            <Kbd
              key={key}
              size="sm"
              variant="flat"
              className="transition-colors duration-[var(--duration-hover)] group-hover/row:bg-[var(--surface-card)]"
            >
              {key}
            </Kbd>
          ))}
        </span>
      )}
    </>
  );

  const className = cn(
    "group/row flex h-[var(--rail-row)] w-full cursor-pointer items-center overflow-hidden rounded-[var(--radius-element)] text-left transition-colors duration-[var(--duration-hover)] ease-[var(--ease-primary)] focus-visible:outline-none",
    // The press is the only transform in this component, and it sits out
    // under reduced motion.
    "active:scale-[0.998] motion-reduce:active:scale-100",
    active
      ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
      : "text-[var(--nav-fg)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]",
  );

  /** The marker is invisible in the expanded panel, so the name carries it. */
  const ariaLabel = comingSoon ? `${label}, coming soon` : label;

  const row =
    as === "button" ? (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-expanded={ariaExpanded}
        className={className}
      >
        {body}
      </button>
    ) : (
      <Link
        href={href ?? "#"}
        prefetch={intent ? null : false}
        onMouseEnter={() => setIntent(true)}
        onFocus={() => setIntent(true)}
        onTouchStart={() => setIntent(true)}
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        aria-label={ariaLabel}
        className={className}
      >
        {body}
      </Link>
    );

  return (
    <RailTooltip
      label={label}
      detail={comingSoon ? "Coming soon" : undefined}
      shortcut={shortcut}
      hidden={expanded}
    >
      {row}
    </RailTooltip>
  );
}
