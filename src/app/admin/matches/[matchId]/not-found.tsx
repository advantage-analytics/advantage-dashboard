import type { Metadata } from "next";
import { EmptyHeaderSlot } from "@/components/dashboard/header-slot";
import { PageNotFound } from "@/components/not-found/page-not-found";

export const metadata: Metadata = { title: "Page not found" };

/**
 * An id that is no match: the app's own 404, plus word to the admin header
 * that no players' names are coming (`AdminHeader` holds a bar for them).
 */
export default function NotFound() {
  return (
    <>
      <EmptyHeaderSlot />
      <PageNotFound />
    </>
  );
}
