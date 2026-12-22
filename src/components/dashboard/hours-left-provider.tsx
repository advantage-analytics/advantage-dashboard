"use client";

import { createContext, useContext } from "react";
import type { HoursLeft } from "@/lib/services/splitstep/quota";

/**
 * The hours-left read the dashboard layout started for this page load, or
 * null where no layout provides one (the `/design` previews, a spec).
 *
 * A promise, not a value: the layout does not wait for it, so the shell and
 * the page are not held behind the header pill's figure. It resolves to null
 * when the server's read failed, and the pill then asks the route itself.
 */
const HoursLeftContext = createContext<Promise<HoursLeft | null> | null>(null);

export function HoursLeftProvider({
  value,
  children,
}: {
  value: Promise<HoursLeft | null>;
  children: React.ReactNode;
}) {
  return (
    <HoursLeftContext.Provider value={value}>
      {children}
    </HoursLeftContext.Provider>
  );
}

export function useServerHoursLeft(): Promise<HoursLeft | null> | null {
  return useContext(HoursLeftContext);
}
