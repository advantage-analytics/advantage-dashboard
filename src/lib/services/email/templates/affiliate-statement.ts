import { receiptAmount } from "@/lib/billing/checkout-view";
import { emailOrigin } from "@/lib/site-url";

import { OUTREACH_FROM, SUPPORT_ADDRESS } from "../config";
import type { EmailMessage } from "../send";
import {
  renderEmail,
  renderText,
  type EmailContent,
  type EmailFact,
  type EmailParagraph,
} from "../shell";

/**
 * The monthly affiliate statement (board 6 of docs/plans/affiliate-program.md,
 * final copy): what goes to the coach's or creator's bank, and when, what
 * they earned last month, and what has been paid so far. Signed by Cj, who
 * reads the replies. Players show as first name and last initial.
 *
 * Sent by `/api/cron/affiliate-statements` on the 1st, once per affiliate
 * per month (`runAffiliateStatements`, `services/affiliates/statements.ts`),
 * and only to one with something to report. Three variants by state: money
 * on its way, money waiting for bank details (Stripe Connect not set up),
 * nothing to pay out.
 */

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export interface AffiliateStatementPayment {
  /** "Leo T." */
  name: string;
  /** "Player Pro" */
  plan: string;
  paidCents: number;
  earnedCents: number;
}

export interface AffiliateStatementInput {
  to: string;
  firstName: string | null;
  /** Any instant in the month the statement covers; read in UTC. */
  month: Date;
  type: "coach" | "creator";
  /** The coach's rate in force (bps), for "You earn 15%". */
  rateBps: number | null;
  bountyPlayerCents: number | null;
  bountyPlayerProCents: number | null;
  /** Who signed up with the link that month: "Leo T.". */
  newSignups: string[];
  /** Referred players paying now. */
  paying: number;
  /** Approved, not yet paid out: goes out on the 1st. */
  toBankCents: number;
  /** Earned on that month's payments, void left out. */
  earnedCents: number;
  paidSoFarCents: number;
  /** A Stripe Connect account is attached. */
  payoutsReady: boolean;
  payments: AffiliateStatementPayment[];
}

function percent(bps: number): string {
  const value = bps / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

function fee(cents: number | null): string {
  if (cents === null) return "$0";
  return cents % 100 === 0 ? `$${cents / 100}` : receiptAmount(cents);
}

function names(list: string[]): string {
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.length} players`;
}

export function affiliateStatementEmail(
  input: AffiliateStatementInput,
): EmailMessage {
  const year = input.month.getUTCFullYear();
  const index = input.month.getUTCMonth();
  const month = MONTHS[index];
  const next = MONTHS[(index + 1) % 12];
  const later = MONTHS[(index + 2) % 12];
  const bankDay = `${next} 1`;
  const amount = receiptAmount(input.toBankCents);

  const owed = input.toBankCents > 0;
  const subject = !owed
    ? `Your ${month} referrals`
    : input.payoutsReady
      ? `${month} referrals: ${amount} goes to your bank ${bankDay}`
      : `${month} referrals: ${amount} is waiting for your bank details`;
  const heading = !owed
    ? `Your ${month} referrals`
    : input.payoutsReady
      ? `${amount} goes to your bank on ${bankDay}`
      : `${amount} is waiting for your bank details`;

  const payingNow =
    input.paying === 1
      ? "1 of your players is paying"
      : `${input.paying} of your players are paying`;
  const rate =
    input.type === "creator"
      ? `You earn ${fee(input.bountyPlayerCents)} for each new Player and ${fee(input.bountyPlayerProCents)} for each Player Pro once they pay a second month.`
      : input.rateBps === null
        ? null
        : `You earn ${percent(input.rateBps)} of everything they pay.`;

  const lead: EmailParagraph =
    input.newSignups.length > 0
      ? [
          {
            text: `${names(input.newSignups)} signed up with your link in ${month}, so `,
          },
          { text: payingNow, strong: true },
          { text: ` now.${rate ? ` ${rate}` : ""}` },
        ]
      : [
          { text: payingNow, strong: true },
          { text: ` now.${rate ? ` ${rate}` : ""}` },
        ];

  const facts: EmailFact[] = [
    owed
      ? { label: `Going to your bank ${bankDay}`, value: amount }
      : { label: "Next payout", value: "none this month" },
    {
      label: `Earned in ${month}`,
      value:
        input.earnedCents > 0
          ? `${receiptAmount(input.earnedCents)} · pays out in ${later}`
          : receiptAmount(0),
    },
    { label: "Paid to you so far", value: receiptAmount(input.paidSoFarCents) },
  ];

  const settings = `${emailOrigin()}/dashboard/settings/affiliate`;
  const content: EmailContent = {
    preheader: owed
      ? `Earned in ${month}: ${receiptAmount(input.earnedCents)}. Paid to you so far: ${receiptAmount(input.paidSoFarCents)}.`
      : `${payingNow} now. Earned in ${month}: ${receiptAmount(input.earnedCents)}.`,
    eyebrow: `${month} ${year}`,
    heading,
    body: [input.firstName ? `Hi ${input.firstName},` : "Hi,", lead],
    facts,
    ...(input.payments.length > 0
      ? {
          listTitle: `${month} payments`,
          list: input.payments.map((payment) => ({
            primary: `${payment.name} · ${payment.plan}`,
            secondary: `They paid ${receiptAmount(payment.paidCents)}`,
            trailing: receiptAmount(payment.earnedCents),
          })),
        }
      : {}),
    cta:
      owed && !input.payoutsReady
        ? { label: "Set up payouts", url: settings }
        : { label: "See your players", url: settings },
    note: "Each payment waits 60 days before it pays out, in case of a refund.",
    footer:
      "Thanks for sending players our way. If anything looks off, reply to this email. When you share your link, say you're paid for it.",
  };

  return {
    to: input.to,
    from: OUTREACH_FROM,
    replyTo: SUPPORT_ADDRESS,
    subject,
    html: renderEmail(content),
    text: renderText(content),
    tags: { type: "affiliate_statement" },
  };
}
