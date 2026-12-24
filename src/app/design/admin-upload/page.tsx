import { notFound } from "next/navigation";
import { AdminUploadPreview } from "./admin-upload-preview";

export const metadata = { title: "Admin upload" };

/**
 * The upload screens a player sees beside the ones the admin console shows,
 * from the same real components, reachable without a session or an upload.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default function AdminUploadDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <AdminUploadPreview />;
}
