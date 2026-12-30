import { notFound } from "next/navigation";
import { ScoutingVerifyPreview } from "./scouting-verify-preview";

export const metadata = { title: "Scouting verify card" };

/**
 * The upload wizard's last step for scouting film, with the verify card
 * `verifyOffer()` gives it, reachable without a session, a video or a plan.
 *
 * The card shows only on the last step of a video upload, for a team on a
 * season or pilot, once plans have begun: nothing a screenshot harness can
 * reach by navigating. This renders the real shell, scouting bar, details
 * step and `VerifySwitchCard` on fixtures; only the offer's inputs vary.
 * `?state=` picks one: `season` (the default) and `pilot` show the team's
 * locked card, `personal` and `unlimited` show none.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default async function ScoutingVerifyDesignPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { state } = await searchParams;
  return <ScoutingVerifyPreview state={state ?? "season"} />;
}
