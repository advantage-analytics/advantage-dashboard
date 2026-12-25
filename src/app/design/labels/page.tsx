import { notFound } from "next/navigation";
import { LabelsDesignPreview } from "./labels-preview";

export const metadata = { title: "Label match" };

/**
 * The label pages, reachable without a session: the admin's board and
 * the labeller's, with the match dialog a card opens.
 *
 * `/admin/labels` needs an admin and a real job, and its dialog a seeded
 * session, so none of it can be opened by navigating. This renders the real
 * components on a made-up match (`fixture.ts`): nothing is read and nothing
 * can be written. Gated like `/design`: a 404 on the production deployment
 * only.
 */
export default function LabelsDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <LabelsDesignPreview />;
}
