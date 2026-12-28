import { useMemo, useSyncExternalStore } from "react";

/**
 * `next/navigation` for the Matches-page harness.
 *
 * `MatchesPageContent` reads its filters and sort straight off
 * `useSearchParams()` at mount, so the
 * shared mock's `null` would throw there. This one answers from the harness
 * URL instead, and `usePathname()` from the same place, so the page's
 * `replaceState` mirror writes back onto the harness path. `push()` is
 * recorded, for the rows, which travel; `refresh()` is counted, for a draft's
 * discard.
 */
declare global {
  interface Window {
    routerPushes: string[];
    routerRefreshes: number;
  }
}

export function useRouter() {
  return {
    refresh() {
      window.routerRefreshes = (window.routerRefreshes ?? 0) + 1;
    },
    push(href: string) {
      (window.routerPushes ??= []).push(href);
    },
    replace() {},
    prefetch() {},
  };
}

/** Follows an address changed from outside the page, announced by `popstate`. */
export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(
    (changed) => {
      window.addEventListener("popstate", changed);
      return () => window.removeEventListener("popstate", changed);
    },
    () => window.location.search,
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function usePathname(): string {
  return window.location.pathname;
}
