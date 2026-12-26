import { useEffect, type RefObject } from "react";

/** How long a passing line in the filter strip stays before it goes. */
const IDLE_MS = 6000;

/**
 * Calls `expire` a while after `clock` is set, but never pulls the line from
 * under a pointer, from a keyboard on its action, or from its open menu.
 * A new `clock` starts the wait again; a null one runs no timer. `expire`
 * must be referentially stable.
 */
export function useExpireWhenIdle(
  root: RefObject<HTMLElement | null>,
  clock: object | null,
  expire: () => void,
) {
  useEffect(() => {
    if (!clock) return;
    const inUse = () =>
      root.current?.matches(":hover") ||
      root.current?.querySelector(":focus-visible, [aria-expanded='true']");
    const since = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - since >= IDLE_MS && !inUse()) expire();
    }, 500);
    return () => window.clearInterval(timer);
  }, [root, clock, expire]);
}
