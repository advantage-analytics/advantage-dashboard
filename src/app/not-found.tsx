import type { Metadata } from "next";
import { EmptyHeaderSlot } from "@/components/dashboard/header-slot";
import { PageNotFound } from "@/components/not-found/page-not-found";

export const metadata: Metadata = { title: "Page not found" };

/**
 * The 404 for the whole app: every address that matches no route, and every
 * `notFound()` with no nearer `not-found.tsx` — `/admin` and `/label` for an
 * account that may not open them included. The wording is the same for all of
 * them, so what is on screen never says whether the page exists.
 *
 * Next.js sends this file with every page of the app and renders it for
 * static ones too, so it reads no cookies here and its account half loads
 * only once the page is shown (`page-not-found-body-lazy.tsx`).
 */
export default function NotFound() {
  return (
    <>
      {/* Inside an area whose header holds a place for the page's name. */}
      <EmptyHeaderSlot />
      <PageNotFound />
    </>
  );
}
