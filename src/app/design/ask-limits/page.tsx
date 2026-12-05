import { notFound } from "next/navigation";
import { AskLimitsPreview, isAskLimitState } from "./ask-limits-preview";

export const metadata = { title: "Ask limits preview" };

/**
 * The Ask page at each plan's limit, on fixed props: Free's count, a paid
 * plan inside and at its fair use, a team's pool. No live account is in most
 * of these, so this is where they can be seen. `?state=<id>` picks one; with
 * none the page is Free's. The component is the shipped `AskPage`; sending a
 * question from here goes nowhere useful.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default async function AskLimitsDesignPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { state } = await searchParams;
  return <AskLimitsPreview state={isAskLimitState(state) ? state : "free"} />;
}
