import { ArrowUpRight } from "lucide-react";

/**
 * The arrow on a text link that leaves the page, set on the text's own line so
 * it never wraps away from the last word. A typed `↗` is the font's, longer
 * and tighter than the icon the rest of the app draws.
 */
export function OutArrow() {
  return (
    <ArrowUpRight
      className="ml-[3px] inline-block size-3 align-[-1px]"
      strokeWidth={1.5}
      aria-hidden="true"
    />
  );
}
