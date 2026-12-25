import { notFound } from "next/navigation";
import { CourtVariations } from "./court-variations";

export const metadata = { title: "Label court variations" };

/**
 * Three simpler court panels for the label console, drawn like Check match's
 * court, on a made-up game. Nothing is read or written. Gated like `/design`:
 * a 404 on the production deployment only.
 */
export default function CourtVariationsPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <CourtVariations />;
}
