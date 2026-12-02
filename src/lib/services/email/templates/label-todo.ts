import { emailOrigin } from "@/lib/site-url";
import { renderEmail, renderText, type EmailContent } from "../shell";
import { OUTREACH_FROM, SUPPORT_ADDRESS } from "../config";
import type { EmailMessage } from "../send";

/**
 * "A match is in To do" — to each labeller, one email per match, when a match
 * enters the labellers' To do (automatically, or by an admin's Add).
 *
 * Sent by `notifyLabellersOfTodo()` (`src/lib/services/labels/auto-todo.ts`),
 * deduped per job and labeller; previewed on `/design/labels-auto`.
 *
 * Signed by Cj and sent under Cj's name, the way outreach is: the labellers are
 * a handful of people who know him, and a note from a person reads as a
 * request, where a system notice reads as noise. It still goes through the
 * shell and `sendEmail()` (one sender, one look), and `replyTo` is the team
 * address so an answer lands where the team reads it.
 *
 * Sent only once results land: before that there is nothing to label, and
 * the vendor may still fail.
 */
export interface LabelTodoInput {
  to: string;
  /** The labeller's first name; null drops the greeting. */
  labellerFirstName: string | null;
  /** "Alex Rivera vs Jordan Chen". */
  matchTitle: string;
  /** The program's name, or "Personal" for a player's own workspace. */
  workspace: string;
  /** "1 h 24 min" — the video to label, as the board prints it. */
  videoLength: string;
  /** "Thu, Dec 3 at 9:40 PM ET" — `added_at` plus 36 h, a real moment. */
  dueText: string;
  /** Who signs it. */
  senderFirstName?: string;
}

export function labelTodoEmail(input: LabelTodoInput): EmailMessage {
  const sender = input.senderFirstName ?? "Cj";
  const greeting = input.labellerFirstName
    ? `Hi ${input.labellerFirstName},`
    : null;

  const content: EmailContent = {
    preheader: `${input.matchTitle} is ready to label, due ${input.dueText}.`,
    eyebrow: "To do",
    heading: `${input.matchTitle} is ready to label`,
    body: [
      ...(greeting ? [greeting] : []),
      "A new match just finished analysing and is in To do. If you have time, claim it from the board. First to claim it gets it.",
      sender,
    ],
    facts: [
      { label: "Match", value: input.matchTitle },
      { label: "Workspace", value: input.workspace },
      { label: "Video", value: input.videoLength },
      { label: "Due", value: input.dueText },
    ],
    cta: { label: "Open To do", url: `${emailOrigin()}/label` },
    note: "Already labelling one? Finish it first. You can hold one match at a time.",
    footer:
      "You're getting this because you label matches for Advantage. Reply to this email to reach the team.",
  };

  return {
    to: input.to,
    from: OUTREACH_FROM,
    replyTo: SUPPORT_ADDRESS,
    subject: `Ready to label: ${input.matchTitle}`,
    html: renderEmail(content),
    text: renderText(content),
    tags: { type: "label_todo" },
  };
}
