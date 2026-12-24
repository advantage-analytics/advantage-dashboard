import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SchoolPilotsPreview } from "./school-pilots-preview";

export const metadata = { title: "School pilots" };

/**
 * Admin › Pilots with its Schools view, full screen in the shipped admin
 * header, and the hours card a pilot team's coach sees. Made-up schools and no
 * session: the dialogs open, and the server refuses their saves. Gated like
 * `/design`: a 404 on production only.
 */
export default function PilotsDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  // The Pilots page reads its view from the address.
  return (
    <Suspense fallback={null}>
      <SchoolPilotsPreview />
    </Suspense>
  );
}
