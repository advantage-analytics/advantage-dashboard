import { notFound } from "next/navigation";
import { MatchesListPreview } from "./matches-list-preview";

export const metadata = { title: "Matches list" };

/**
 * The Matches list under review: rounded corners, pages of ten, and the view
 * pills as All · New · Team · Scouting. Fixed inputs, no session, no data.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default function MatchesListDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <MatchesListPreview />;
}
