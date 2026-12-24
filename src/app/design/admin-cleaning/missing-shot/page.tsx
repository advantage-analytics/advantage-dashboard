import { notFound } from "next/navigation";
import { MissingShotVariations } from "./missing-shot-variations";

export const metadata = { title: "Missing shot row variations" };

/**
 * Three smaller "Missing shot?" rows for the label console, beside the built one (C).
 * Nothing is read or written. Gated like `/design`: a 404 on the production
 * deployment only.
 */
export default function MissingShotPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <MissingShotVariations />;
}
