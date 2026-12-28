import { notFound } from "next/navigation";
import { CheckTry } from "./check-try";

export const metadata = { title: "Check match, to try" };

/**
 * The real Check match on the made-up game. It has no save, so Done only
 * closes it. Gated like `/design`: a 404 on the production deployment only.
 */
export default function CheckTryPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <CheckTry />;
}
