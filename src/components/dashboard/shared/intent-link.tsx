"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type ComponentProps } from "react";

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
 * pointer comes over it, it takes focus, or a finger lands on it. A list of
 * match rows prefetched on sight renders every row's match page on the server
 * the moment the list appears (Home's six Latest matches cost about 75
 * database requests that way); this loads just the one about to be opened.
 */
export function IntentLink({
  href,
  onPointerEnter,
  onFocus,
  onTouchStart,
  ...rest
}: Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string }) {
  const router = useOptionalRouter();
  const done = useRef(false);
  const prefetch = () => {
    if (done.current || !router) return;
    done.current = true;
    router.prefetch(href);
  };
  return (
    <Link
      {...rest}
      href={href}
      prefetch={false}
      onPointerEnter={(event) => {
        prefetch();
        onPointerEnter?.(event);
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
