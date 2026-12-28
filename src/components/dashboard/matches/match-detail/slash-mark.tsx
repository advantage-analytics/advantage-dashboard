import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Corner to corner, as Lucide's own `-off` icons strike it. */
const SLASH = "M2 2 22 22";

/**
 * An icon with an on and an off. One icon in both states: the slash is drawn
 * across it to turn it off and drawn back to turn it on (globals.css
 * `.slash-mark`), so nothing is swapped and nothing jumps.
 *
 * `children` is the icon on Lucide's 24px grid. The mask is the slash again,
 * wider: the gap beside the line, which travels with it.
 */
export function SlashMark({
  on,
  strokeWidth = 1.5,
  gap = 6,
  className,
  children,
}: {
  on: boolean;
  strokeWidth?: number;
  /** The slash and the clear space on both sides of it, in the icon's grid. */
  gap?: number;
  className?: string;
  children: ReactNode;
}) {
  const mask = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-on={on || undefined}
      className={cn("slash-mark", className)}
    >
      {/* `x` and `y` are named: a mask starts at -10% on its own, which would
          cut the icon's right corner off. */}
      <mask
        id={mask}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="24"
        height="24"
      >
        <path d="M0 0h24v24H0z" fill="white" stroke="none" />
        <path
          data-slash=""
          d={SLASH}
          pathLength={1}
          stroke="black"
          strokeWidth={gap}
        />
      </mask>
      <g mask={`url(#${mask})`}>{children}</g>
      <path data-slash="" d={SLASH} pathLength={1} />
    </svg>
  );
}
