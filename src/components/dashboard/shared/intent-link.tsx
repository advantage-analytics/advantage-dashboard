"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ComponentProps } from "react";

/**
 * How long the pointer rests on a link before it prefetches: a sweep across
 * a list passes each row in less, so only the row the reader stops on loads.
 */
export const INTENT_DWELL_MS = 120;

/**
 * The app router, or null where none is mounted (a list rendered on its own,
 * as its specs do). Always called, so the hook order never changes.
 */
function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

/**
 * A link that prefetches its page only when the reader shows intent: the
 * pointer rests on it (`INTENT_DWELL_MS`), it takes focus, or a finger lands
 * on it. A list of match rows prefetched on sight renders every row's match
 * page on the server the moment the list appears (Home's six Latest matches
 * cost about 75 database requests that way); this loads just the one about
 * to be opened. The router dedupes repeat prefetches of the same page.
 */
export function IntentLink({
  href,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onTouchStart,
  ...rest
}: Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string }) {
  const router = useOptionalRouter();
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (dwell.current) clearTimeout(dwell.current);
    dwell.current = null;
  };
  const prefetch = () => {
    cancel();
    router?.prefetch(href);
  };
  useEffect(() => cancel, []);

  return (
    <Link
      {...rest}
      href={href}
      prefetch={false}
      onPointerEnter={(event) => {
        cancel();
        dwell.current = setTimeout(prefetch, INTENT_DWELL_MS);
        onPointerEnter?.(event);
      }}
      onPointerLeave={(event) => {
        cancel();
        onPointerLeave?.(event);
      }}
      onFocus={(event) => {
        prefetch();
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        prefetch();
        onTouchStart?.(event);
      }}
    />
  );
}
