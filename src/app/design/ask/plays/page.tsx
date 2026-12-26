import { notFound } from "next/navigation";
import { AskPlaysPreview } from "./plays-preview";

export const metadata = { title: "Ask plays" };

/**
 * Two Ask answers on fixed numbers, drawn by the shipped `AskAnswer`:
 *
 *   1. Winning and losing plays in one answer — built (`plays.ts`,
 *      `buildBothPlaysAnswer`): the existing table block, a row per play.
 *   2. A video request ("show me his aces on video") — built
 *      (`video-request.ts`): the same table block, a row per match, each
 *      row opening that match's film on the points asked for.
 *
 * Reads no data, needs no session. Gated like `/design`: a 404 on the
 * production deployment only.
 */
export default function AskPlaysDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <AskPlaysPreview />;
}
