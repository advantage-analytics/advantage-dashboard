import { notFound } from "next/navigation";
import {
  analysisReadyEmail,
  analysisVerifiedEmail,
  labelTodoEmail,
} from "@/lib/services/email";
import { LabelsAutoPreview } from "./labels-auto-preview";

export const metadata = { title: "Automatic To do preview" };

/**
 * Automatic To do, proposed: the admin's switch and exclusion list on
 * Admin › Labels, the email each labeller gets when a match enters To do, and
 * the two emails the player already gets, as they read once a match is in To
 * do. Nothing is read or sent; the emails are only rendered.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default function LabelsAutoDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <LabelsAutoPreview emails={previewEmails()} />;
}

const MATCH_ID = "11111111-1111-1111-1111-111111111111";
const TITLE = "Alex Rivera vs Jordan Chen";

function previewEmails() {
  return {
    labeller: labelTodoEmail({
      to: "sam@example.com",
      labellerFirstName: "Sam",
      matchTitle: TITLE,
      workspace: "Northfield University Men's",
      videoLength: "1 h 24 min",
      dueText: "Thu, Dec 3 at 9:40 PM ET",
    }),
    ready: analysisReadyEmail({
      to: "alex@example.com",
      matchId: MATCH_ID,
      matchTitle: TITLE,
      matchContext: "Northfield vs. Westbrook · Singles 2",
      score: "6-4, 3-6, 7-5",
      verificationPending: true,
    }),
    verified: analysisVerifiedEmail({
      to: "alex@example.com",
      matchId: MATCH_ID,
      matchTitle: TITLE,
    }),
  };
}
