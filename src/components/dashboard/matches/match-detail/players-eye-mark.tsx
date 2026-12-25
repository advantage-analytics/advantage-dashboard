import { useId } from "react";

/** Corner to corner, as Lucide's `eye-off` strikes it. */
const SLASH = "M2 2 22 22";

/**
 * The eye that says whether players can open something. One eye in both states:
 * the slash is drawn across it when it closes and drawn back when it opens
 * (globals.css `.eye-mark`), so nothing is swapped and nothing jumps.
 *
 * The outline is Lucide's `eye`. The mask is the slash again, wider: the gap
 * beside the line, which travels with it.
 */
export function PlayersEyeMark({ open }: { open: boolean }) {
  const gap = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-open={open || undefined}
      className="eye-mark size-[15px]"
    >
      {/* `x` and `y` are named: a mask starts at -10% on its own, which would
          cut the eye's right corner off. */}
      <mask
        id={gap}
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
          strokeWidth={6}
        />
      </mask>
      <g mask={`url(#${gap})`}>
        <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <circle cx="12" cy="12" r="3" />
      </g>
      <path data-slash="" d={SLASH} pathLength={1} />
    </svg>
  );
}
