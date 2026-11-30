/**
 * What a college program's plans dialog says, as data, so it can be checked
 * without rendering (`tests/college-plans-view.spec.ts`).
 *
 * Nothing is sold here: a school's plan is agreed on a call and invoiced, and
 * an admin assigns it. Client-safe and pure; every figure is the plan module's.
 */

import { CAL_WALKTHROUGH_URL, SUPPORT_EMAIL } from "@/lib/constants";
import type { CheckoutRowView } from "./checkout-view";
import {
  COLLEGE_PLANS,
  PLAN_TERM_LABELS,
  collegePlan,
  rosterCapLabel,
  seasonAllowance,
  usd,
  type CollegePlanId,
  type PlanTerm,
} from "./plans";

/** The one chosen when the dialog opens: the pricing page's featured plan. */
export const FEATURED_COLLEGE_PLAN: CollegePlanId = "program";

/**
 * Cal.com's own booking page. The plan and term a coach was looking at travel
 * with the booking as metadata, as the plan does from the pricing page; nothing
 * about the person or their program does.
 */
export function walkthroughUrl(choice?: {
  plan: CollegePlanId;
  term: PlanTerm;
}): string {
  const meta = (key: string, value: string) =>
    `${encodeURIComponent(`metadata[${key}]`)}=${encodeURIComponent(value)}`;
  const query = [
    meta("placement", "dashboard-team"),
    ...(choice ? [meta("plan", choice.plan), meta("term", choice.term)] : []),
  ];
  return `${CAL_WALKTHROUGH_URL}?${query.join("&")}`;
}

export interface CollegePlansView {
  /** "Program, spring" */
  name: string;
  price: string;
  /** Under the price: "For the spring season". */
  after: string;
  lines: { label: string; value: string }[];
  note: string;
  rows: (Omit<CheckoutRowView, "id"> & { id: CollegePlanId })[];
  aside: string;
  book: { label: string; href: string };
  email: { label: string; href: string };
}

export function buildCollegePlans(
  planId: CollegePlanId,
  term: PlanTerm,
): CollegePlansView {
  const plan = collegePlan(planId);
  const season = seasonAllowance(planId, term);
  const name = `${plan.name}, ${PLAN_TERM_LABELS[term].toLowerCase()}`;
  return {
    name,
    price: usd(season.price),
    after: term === "spring" ? "For the spring season" : "For the full year",
    lines: [
      { label: "Verified matches", value: `About ${season.matches}` },
      { label: "Match video", value: `${season.hours} hours, shared` },
      { label: "Roster", value: `Up to ${rosterCapLabel(plan.rosterCap)}` },
      { label: "SwingVision imports", value: "Unlimited" },
    ],
    note: "We invoice the school. Pay by card, ACH or purchase order.",
    rows: COLLEGE_PLANS.map(({ id, name: planName, covers }) => {
      const { price, matches } = seasonAllowance(id, term);
      return {
        id,
        name: planName,
        line: covers,
        price: usd(price),
        then: `about ${matches} matches`,
        selectable: true,
        selected: id === planId,
      };
    }),
    aside:
      "Nothing is charged here. On the call we look at your schedule, pick the size that fits and send the school a quote.",
    book: {
      label: `Book a call about ${plan.name}`,
      href: walkthroughUrl({ plan: planId, term }),
    },
    email: {
      label: "Email us instead",
      href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`College plan: ${name}`)}`,
    },
  };
}
