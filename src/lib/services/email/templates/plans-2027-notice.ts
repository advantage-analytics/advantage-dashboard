import {
  FREE_MATCH_HOURS,
  VERIFIED_HOUR_PRICE,
  personalPlan,
  usd,
} from "@/lib/billing/plans";
import { getMonthlyCapHours } from "@/lib/services/splitstep/config";
import { emailOrigin } from "@/lib/site-url";
import {
  renderEmail,
  renderText,
  type EmailContent,
  type EmailFact,
} from "../shell";
import type { EmailMessage } from "../send";

/**
 * The December notice: free beta hours end December 31 (stage 0 of
 * `docs/plans/2027-pricing.md`).
 *
 * Sent once, by hand, by `scripts/send-plans-2027-notice.ts` — never from an
 * event. Two wordings:
 *
 *  - `plans2027NoticeEmail` — every player with an account. Copy approved by
 *    Cj on 2026-11-26 (the plan's "Email copy" table, December notice
 *    column); `tests/plans-2027-notice-email.spec.ts` pins it word for word,
 *    so a change here is a change Cj has to approve first.
 *  - `plans2027PilotNoticeEmail` — owners and coaches of the pilot teams
 *    (`PILOT_2027_PROGRAM_IDS`), whose team keeps its hours until its pilot
 *    ends. Copy approved by Cj on 2026-12-23 and pinned by the same spec.
 *
 * Every plan name, price and hour count comes from `src/lib/billing/plans.ts`;
 * nothing here is typed. On 2026-12-16 Cj approved this wording for the
 * January 2027 lineup (Player, Player Verified, one verified match): the beta
 * discount is gone, and the thank-you is every account's free first match.
 */

/** Cj approved the pilot wording below on 2026-12-23. False holds every pilot mail. */
export const PILOT_NOTICE_APPROVED = true;

const SUBJECT = "Free beta hours end December 31";
const EYEBROW = "Plans from January 1";

export interface Plans2027NoticeInput {
  to: string;
}

export function plans2027NoticeEmail(
  input: Plans2027NoticeInput,
): EmailMessage {
  const content: EmailContent = {
    preheader:
      "Everything you've uploaded stays, and your next match is on us.",
    eyebrow: EYEBROW,
    heading: SUBJECT,
    body: [
      [
        {
          text: "From January 1, analyzing a new match needs a plan. Your next one is on us: ",
        },
        {
          text: `one match free, up to ${FREE_MATCH_HOURS} hours of video`,
          strong: true,
        },
        { text: "." },
      ],
      [
        { text: "Everything you've already uploaded stays", strong: true },
        {
          text: ": your matches, reports and film. SwingVision imports stay free.",
        },
      ],
      [
        {
          text: "Thank you for being part of the beta. Want a person to check every point? Player Verified checks every match, or you can have a single match verified without a plan.",
        },
      ],
    ],
    facts: planFacts(),
    cta: { label: "Choose a plan", url: planUrl() },
    note: "You're getting this because you're part of the Advantage beta. Nothing is charged until you choose a plan.",
  };

  return {
    to: input.to,
    subject: SUBJECT,
    html: renderEmail(content),
    text: renderText(content),
    tags: { type: "plans_2027_notice" },
  };
}

export interface Plans2027PilotNoticeInput {
  to: string;
  /** The team as the app names it, e.g. "UCLA Men's Tennis". */
  programName: string;
  programId: string;
  /** `YYYY-MM-DD` — `programs.pilot_ends_on`. Formatted in UTC. */
  pilotEndsOn: string;
  /** The team's own hours a month from January 1, 2027; null means 75. */
  pilotMonthlyHours: number | null;
}

/**
 * Pilot teams' wording, approved by Cj on 2026-12-23; the hours lines name the
 * team's own figure since school pilots got one each. It leads with what does
 * NOT change for the team and that nothing is asked of the reader, then says
 * the one thing that does change (their personal workspace), so a coach
 * doesn't read about the new plans and think the pilot is over.
 */
export function plans2027PilotNoticeEmail(
  input: Plans2027PilotNoticeInput,
): EmailMessage {
  const content: EmailContent = {
    preheader: `${input.programName} stays on its pilot, and there's nothing you need to do.`,
    eyebrow: EYEBROW,
    heading: `Your team's pilot continues until ${pilotEnd(input.pilotEndsOn, { month: "long", year: "numeric" })}`,
    body: [
      [
        { text: "Free beta hours end December 31, but not for " },
        { text: input.programName, strong: true },
        {
          text: ". Your team can keep analyzing matches at no charge. There's nothing you need to do.",
        },
      ],
      [
        {
          text: `Your personal workspace is separate. From January 1, your first match there is free, up to ${FREE_MATCH_HOURS} hours of video. After that, analyzing a match needs a plan, extra hours or a verified match. `,
        },
        { text: "Everything you've already uploaded stays.", strong: true },
      ],
    ],
    facts: [
      { label: "Team", value: input.programName },
      {
        label: "Hours",
        value: `${input.pilotMonthlyHours ?? getMonthlyCapHours("program")} a month from January 1, shared by the team`,
      },
      {
        label: "Pilot ends",
        value: pilotEnd(input.pilotEndsOn, { month: "long", year: "numeric" }),
      },
      { label: "After the pilot", value: "Choose a season plan" },
    ],
    cta: {
      label: "View your team",
      url: `${emailOrigin()}/dashboard/settings/teams/${input.programId}`,
    },
    note: `You're getting this because you help run ${input.programName} on Advantage. Your program won't be charged unless it chooses a plan.`,
  };

  return {
    to: input.to,
    subject: `Your team's pilot continues until ${pilotEnd(input.pilotEndsOn, { month: "long" })}`,
    html: renderEmail(content),
    text: renderText(content),
    tags: { type: "plans_2027_pilot_notice" },
  };
}

function planFacts(): EmailFact[] {
  const player = personalPlan("player");
  const verified = personalPlan("player-pro");
  return [
    {
      label: player.name,
      value: `${usd(player.monthly)} a month · ${player.hours}h of match video`,
    },
    {
      label: verified.name,
      value: `${usd(verified.monthly)} a month · ${verified.hours} verified hours`,
    },
    {
      label: "One verified match",
      value: `${usd(VERIFIED_HOUR_PRICE)} an hour of video · no plan`,
    },
  ];
}

function planUrl(): string {
  return `${emailOrigin()}/dashboard/settings/plan`;
}

/** "May 31, 2027", or "May 31" — UTC, so the date never slips a day west of Greenwich. */
function pilotEnd(
  day: string,
  format: { month: "long"; year?: "numeric" },
): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    ...format,
    day: "numeric",
    timeZone: "UTC",
  });
}
