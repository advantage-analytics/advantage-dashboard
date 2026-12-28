import { notFound } from "next/navigation";
import { AdminCleaningPreview } from "./admin-cleaning-preview";

export const metadata = { title: "Admin cleaning preview" };

/**
 * What the label console could take from Check match, on a made-up game: the
 * court, the keys, and one question about a serve played again. Nothing is
 * read or written. Gated like `/design`: a 404 on the production deployment
 * only.
 */
export default function AdminCleaningDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <AdminCleaningPreview />;
}
