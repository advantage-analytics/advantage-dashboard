import { notFound } from "next/navigation";
import { PilotHoursPreview } from "./pilot-hours-preview";

export const metadata = { title: "Pilot hours" };

/**
 * What a pilot team's people see from January 1, 2027 when the team has its
 * own hours a month (30 and 50 here) in place of the standard figure: the
 * header pill, Team home's card, the team page's Plan & hours card and the
 * upload wizard's meter. The components are the shipped ones and every cap is
 * `allowanceFor()`'s answer for the fixture, so the figures are the real rule's.
 * Made-up teams, no session. Gated like `/design`: a 404 on production only.
 */
export default function PilotHoursDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <PilotHoursPreview />;
}
