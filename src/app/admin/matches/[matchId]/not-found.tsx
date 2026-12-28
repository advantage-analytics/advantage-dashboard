import { EmptyHeaderSlot } from "@/components/dashboard/header-slot";
import { PageNotFoundInPage } from "@/components/not-found/page-not-found";

/**
 * An id that is no match: the app's own 404, plus word to the admin header
 * that no players' names are coming (`AdminHeader` holds a bar for them).
 */
export default function NotFound() {
  return (
    <>
      <EmptyHeaderSlot />
      <PageNotFoundInPage />
    </>
  );
}
