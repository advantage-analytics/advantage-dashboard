/**
 * The paid plans, from January 1, 2027 — the ONE place the dashboard writes a
 * price, an hour count, a match estimate, a roster cap, an Ask limit or a
 * season date.
 *
 * These are the final 2027 figures (docs/plans/2027-pricing.md, "Final
 * pricing"). Pages, quota code, Stripe setup and emails read from here;
 * nothing is typed into a page. `tests/billing-plans.spec.ts` pins each
 * figure, so a change is one edit here plus that spec, and the landing site's
 * `advantage-landing/src/lib/plans.ts` by hand (the two repos share no code;
 * docs/plans/2027-landing-handoff.md lists what the landing site shows).
 *
 * Two spellings to know:
 *  - Free has NO video: no hours and no free match.
 *  - A full-year term is spelled `full_year`, the value `program_plans.plan_term`
 *    stores; the landing file's `Season` spells it `full-year`.
 *
 * Client-safe and pure: no `"use client"`, no server imports, no I/O. Client
 * components and server loaders both import it.
 */

/** About this many hours of video for one singles match. */
export const HOURS_PER_MATCH = 1.8;

/* ---------- Add-ons and terms that apply across plans ---------- */

/**
 * One extra AI hour on Player, US dollars. Extra hours are sold to subscribers
 * only, at their plan's rate (`PersonalPlan.extraHour`); Free buys none: it has
 * its first match, then a plan or one verified match.
 */
export const AI_EXTRA_HOUR_PRICE = 5;
/**
 * One verified hour, US dollars: an extra hour on Player Verified, and each
 * hour of a single verified match past its first `VERIFIED_MATCH_HOURS`.
 */
export const VERIFIED_HOUR_PRICE = 35;
/** Extra hours last this long from the moment they are bought. */
export const EXTRA_HOUR_VALIDITY_MONTHS = 12;

/**
 * One verified match, for anyone with or without a plan: this price covers up
 * to `VERIFIED_MATCH_HOURS` of video, then `VERIFIED_HOUR_PRICE` an hour by
 * the video's actual length.
 */
export const VERIFIED_MATCH_PRICE = 69;
export const VERIFIED_MATCH_HOURS = 2;

/**
 * What one verified match of `seconds` of video costs, in US cents: the
 * base price, plus every second past the included hours at the hourly rate.
 * `2h 30m` → 8650.
 */
export function verifiedMatchCents(seconds: number): number {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const over = Math.max(0, safe - VERIFIED_MATCH_HOURS * 3600);
  return (
    VERIFIED_MATCH_PRICE * 100 +
    Math.round((over / 3600) * VERIFIED_HOUR_PRICE * 100)
  );
}

/** Every account's first match is free: AI analysis, up to this many hours, once. */
export const FREE_MATCH_HOURS = 2;

/**
 * A player's invite: the inviter's reward when a friend's first subscription
 * invoice is paid, in verified hours, and how many friends a year earn it.
 */
export const INVITE_REWARD_HOURS = 2;
export const INVITE_REWARDS_PER_YEAR = 10;

/** `video_credits.kind`: AI analysis, or checked by a person. */
export type CreditKind = "ai" | "verified";

/**
 * The kind of hours a plan's extra hours are: Player Verified's are verified,
 * every other plan's (and an account with none) AI.
 */
export function creditKindForPlan(plan: string | null | undefined): CreditKind {
  return plan === "player-pro" ? "verified" : "ai";
}

/** Yearly billing is this many months free: ten months' price for twelve. */
export const YEARLY_FREE_MONTHS = 2;

/**
 * Rush and Priority. Not in any plan and not on sale: every job runs
 * Standard. The two prices are kept for the later build that sells them; do
 * not read them into a gate or a price yet. Where a plan's contents are
 * listed, `RUSH_PRIORITY_COMING_SOON` is the one line that mentions them.
 */
export const RUSH_PRICE = 25;
export const PRIORITY_ADDON_PERCENT = 15;
export const RUSH_PRIORITY_COMING_SOON = "Rush and Priority: coming soon";

/**
 * The beta thank-you: this much off the first month. Monthly billing only,
 * Player and Player Pro, first-time customers only, and only for a BETA
 * account (`isBetaAccount`) checking out by `BETA_OFFER_LAST_DAY`. Checkout
 * applies it; nobody types a code. Anyone else gets a first-month discount
 * only through an affiliate code (Cj, 2026-12-02). Yearly already has a month
 * free and gets no discount. Every sentence that names the offer is built
 * from this number.
 */
export const FIRST_MONTH_DISCOUNT_PERCENT = 30;

/** `30% off your first month` — the offer, as the coupon and the receipt name it. */
export function firstMonthOffer(): string {
  return `${FIRST_MONTH_DISCOUNT_PERCENT}% off your first month`;
}

/**
 * The beta: an account made before this instant. Noon UTC on January 1, so
 * an account made on the evening of December 31 anywhere in the US counts.
 */
const BETA_ACCOUNTS_BEFORE = Date.parse("2027-01-01T12:00:00Z");

/** The last day a beta account can take the offer, as copy names it. */
const BETA_OFFER_LAST_DAY = "2027-03-31";

/** Noon UTC the day after: the end of March 31 anywhere in the US. */
const BETA_OFFER_ENDS = Date.parse("2027-04-01T12:00:00Z");

/**
 * `Beta offer: 30% off, ends March 31` — the checkout band's offer row. It
 * sits beside "$105 today, then $150 a month", which already says the
 * discount is the first month's, so this side gives the reason and the last
 * day. `firstMonthOffer()` stays the Stripe coupon's name and the receipt's.
 */
export function betaOfferLine(): string {
  return `Beta offer: ${FIRST_MONTH_DISCOUNT_PERCENT}% off, ends ${betaOfferLastDay()}`;
}

/** `March 31` — the offer's last day, as a sentence says it. */
export function betaOfferLastDay(): string {
  return new Date(`${BETA_OFFER_LAST_DAY}T00:00:00Z`).toLocaleDateString(
    "en-US",
    { month: "long", day: "numeric", timeZone: "UTC" },
  );
}

/**
 * Whether an account made at `createdAt` is a beta account. The instant must
 * be one the user cannot write: checkout passes `auth.users.created_at`.
 * `public.users.created_at` is writable by its own row, so it may only steer
 * what a page SAYS, never what checkout charges. Unknown reads as no.
 */
export function isBetaAccount(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const made = Date.parse(createdAt);
  return Number.isFinite(made) && made < BETA_ACCOUNTS_BEFORE;
}

/**
 * Whether the first-month offer is open to an account made at `createdAt`:
 * a beta account, before the offer ends. Whether this customer has paid us
 * before is the caller's half (`everSubscribed`, or checkout's own read of
 * Stripe).
 */
export function betaFirstMonthOpen(
  createdAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return isBetaAccount(createdAt) && now.getTime() < BETA_OFFER_ENDS;
}

/** The first day plans are enforced, a UTC calendar day. */
export const PLANS_BEGIN = "2027-01-01";

/** Whether `now` is on or after `PLANS_BEGIN`, read in UTC. */
export function plansHaveBegun(now: Date = new Date()): boolean {
  return now.getTime() >= Date.parse(`${PLANS_BEGIN}T00:00:00Z`);
}

/** `January 2027` — the month plans begin, as a sentence says it. */
export function plansBeginMonth(): string {
  return new Date(`${PLANS_BEGIN}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Whether plans and extra hours can be BOUGHT at `now`. From `PLANS_BEGIN`
 * always. Before it, only once the owner sets `NEXT_PUBLIC_PLANS_ON_SALE=1`
 * (decision 8: a subscription bought in December is billed that day and its
 * hours start that day) — which waits on the Stripe products existing.
 * Unset, checkout opens on January 1.
 *
 * Selling and enforcing are two switches: `plansHaveBegun()` is when the
 * beta allowances end for everyone, this is when a card can be charged.
 */
export function plansOnSale(now: Date = new Date()): boolean {
  return plansHaveBegun(now) || process.env.NEXT_PUBLIC_PLANS_ON_SALE === "1";
}

/** No pilot runs past this day, whatever its own end date says. */
export const PILOT_LATEST_END = "2027-05-31";

/** `$1,650` — whole US dollars, which every price here is. */
export function usd(n: number): string {
  return `$${n.toLocaleString("en-US")}`;
}

/**
 * `$288.50`, `$225`, `$1,650` — an amount in US cents, with the cents shown
 * only when there are any. The one money formatter for a figure that can
 * carry cents (an upgrade's credit, what is due today); `usd()` is for the
 * whole-dollar prices above.
 */
export function formatUsdCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? "-" : "";
  const whole = safe % 100 === 0;
  return `${sign}$${(Math.abs(safe) / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

/**
 * A match estimate for an hour count that is not a plan's own — extra hours,
 * what is left of a balance. A plan's card shows its stored `matches`, which
 * are the rounded figures agreed with the plans and are not this arithmetic.
 */
export function aboutMatches(hours: number): number {
  return Math.max(0, Math.round(hours / HOURS_PER_MATCH));
}

/**
 * `about half a match`, `about 1 match`, `about 3 matches` — what a count of
 * hours covers in a sentence, from `HOURS_PER_MATCH`: a half, or the nearest
 * whole match. Null under half a match, where a row says nothing. The one
 * place a match count is put in words: the usage email and the extra-hours
 * row both read it.
 *
 * `fromWholeMatch` is for a row that SELLS hours: it answers null until the
 * hours round to a whole match, so one hour prints no count. "About half a
 * match" beside one hour's price would imply a dearer match than
 * the plan's stated per-match figure, which the same dialog prints. The usage email says
 * what a remaining hour covers, sells nothing, and keeps the half.
 */
export function matchesPhrase(
  seconds: number,
  options: { fromWholeMatch?: boolean } = {},
): string | null {
  const matches = Math.max(0, seconds) / 3600 / HOURS_PER_MATCH;
  const halves = Math.round(matches * 2);
  if (halves <= 0) return null;
  if (halves === 1) {
    return options.fromWholeMatch ? null : "about half a match";
  }
  const whole = Math.max(1, Math.round(matches));
  return `about ${whole} ${whole === 1 ? "match" : "matches"}`;
}

/**
 * `$5 an hour (about $9 per extra match)` — a plan's extra-hours price as the
 * extra-hours row says it. Null for a plan that sells none (Free).
 */
export function extraHourRate(id: PersonalPlanId): string | null {
  const extra = personalPlan(id).extraHour;
  if (!extra) return null;
  return `${usd(extra.price)} an hour${extra.verified ? ", verified" : ""} (about ${usd(extra.perMatch)} per extra match)`;
}

/* ---------- Personal plans: billed monthly or yearly ---------- */

export type PersonalPlanId = "free" | "player" | "player-pro";
export type PlanPeriod = "monthly" | "yearly";

/** Who the personal plans are for, wherever one is introduced. */
export const PERSONAL_PLAN_AUDIENCE = "For players and parents.";

export type PersonalPlan = {
  id: PersonalPlanId;
  name: string;
  /** US dollars a month, billed monthly. */
  monthly: number;
  /**
   * US dollars a year, billed yearly: ten months' price
   * (`YEARLY_FREE_MONTHS`). Null: the plan is billed monthly only.
   */
  yearly: number | null;
  /** Hours of video a month, which do not carry over. Null: the plan has none. */
  hours: number | null;
  /** About this many singles matches a month. Stated, not computed. */
  matches: number;
  /** Whether every match on the plan is Verified by Advantage. */
  verified: boolean;
  /**
   * The plan's extra hours: the price of one, whether it is verified, and
   * about what one more match costs (a stated figure, not price × hours).
   * Null: the plan sells none.
   */
  extraHour: { price: number; verified: boolean; perMatch: number } | null;
};

export const PERSONAL_PLANS: readonly PersonalPlan[] = [
  {
    id: "free",
    name: "Free",
    monthly: 0,
    yearly: null,
    // No plan hours: Free has its first match (`FREE_MATCH_HOURS`), once.
    hours: null,
    matches: 0,
    verified: false,
    extraHour: null,
  },
  {
    id: "player",
    name: "Player",
    monthly: 49,
    yearly: 490,
    hours: 10,
    matches: 5,
    verified: false,
    extraHour: { price: AI_EXTRA_HOUR_PRICE, verified: false, perMatch: 9 },
  },
  {
    // The id predates the name: `users.plan` stores "player-pro".
    id: "player-pro",
    name: "Player Verified",
    monthly: 299,
    yearly: null,
    hours: 10,
    matches: 5,
    verified: true,
    extraHour: { price: VERIFIED_HOUR_PRICE, verified: true, perMatch: 60 },
  },
];

export function isPersonalPlanId(value: unknown): value is PersonalPlanId {
  return PERSONAL_PLANS.some((plan) => plan.id === value);
}

/**
 * The ids the personal plans were sold under before they were renamed. Only
 * a link from outside still carries one (`?plan=coach` from the landing
 * site, a plan-intent cookie set before the rename); nothing stores them.
 */
const LEGACY_PERSONAL_PLAN_IDS: Readonly<Record<string, PersonalPlanId>> = {
  coach: "player",
  "coach-pro": "player-pro",
};

/**
 * The plan a value from OUTSIDE names (a query string, a cookie): a current
 * id as it is, a pre-rename id as the plan it became, anything else null.
 */
export function personalPlanIdFrom(value: unknown): PersonalPlanId | null {
  if (isPersonalPlanId(value)) return value;
  if (typeof value !== "string") return null;
  return Object.hasOwn(LEGACY_PERSONAL_PLAN_IDS, value)
    ? LEGACY_PERSONAL_PLAN_IDS[value]
    : null;
}

export function personalPlan(id: PersonalPlanId): PersonalPlan {
  const plan = PERSONAL_PLANS.find((candidate) => candidate.id === id);
  if (!plan) throw new Error(`Unknown plan: ${id}`);
  return plan;
}

/** Whether a plan can be billed yearly. Player Verified is monthly only. */
export function hasYearly(id: PersonalPlanId): boolean {
  return personalPlan(id).yearly !== null;
}

/**
 * The period a plan is billed on when `period` is asked for: yearly only
 * where the plan has a yearly price, monthly otherwise.
 */
export function billedPeriod(
  id: PersonalPlanId,
  period: PlanPeriod,
): PlanPeriod {
  return period === "yearly" && hasYearly(id) ? "yearly" : "monthly";
}

/** A plan's price in whole US dollars for `period` (see `billedPeriod`). */
export function planPrice(id: PersonalPlanId, period: PlanPeriod): number {
  const plan = personalPlan(id);
  return billedPeriod(id, period) === "yearly"
    ? (plan.yearly ?? plan.monthly)
    : plan.monthly;
}

/** `$490 a year`, `$49 a month` — a plan's price for `period`, in words. */
export function planPriceLabel(id: PersonalPlanId, period: PlanPeriod): string {
  return `${usd(planPrice(id, period))} ${billedPeriod(id, period) === "yearly" ? "a year" : "a month"}`;
}

/** A personal plan's monthly video allowance in seconds; 0 for Free. */
export function planHoursSeconds(id: PersonalPlanId): number {
  return (personalPlan(id).hours ?? 0) * 3600;
}

/** What Free is, where a paid plan says its matches. */
export const FREE_PLAN_HEADLINE = "Free for SwingVision users";

/**
 * A personal plan in one line, matches first: `About 5 matches a month`, or
 * `About 5 verified matches a month` on a verified plan. Free has no plan
 * video and says what it is instead.
 */
export function planHeadline(id: PersonalPlanId): string {
  const { hours, matches, verified } = personalPlan(id);
  return hours === null
    ? FREE_PLAN_HEADLINE
    : `About ${matches} ${verified ? "verified " : ""}${matches === 1 ? "match" : "matches"} a month`;
}

/** `5 hours of match video`; the hours a plan carries, as a phrase. */
function hoursPhrase(hours: number): string {
  return `${hours} ${hours === 1 ? "hour" : "hours"} of match video`;
}

/**
 * The line under the headline, the second of a plan row's two facts: `5
 * hours of match video`. Null for Free, which has no hours.
 */
export function planHoursLine(id: PersonalPlanId): string | null {
  const { hours } = personalPlan(id);
  return hours === null ? null : hoursPhrase(hours);
}

/**
 * `planHoursLine` for the checkout dialog, whose rows are narrower than
 * Settings › Plan's: `5 hours`. Null for Free.
 */
export function planHoursShort(id: PersonalPlanId): string | null {
  const { hours } = personalPlan(id);
  return hours === null ? null : `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/**
 * The full approved sub-copy, for the landing handoff and the docs: `5 hours
 * of match video · every match verified`. A plan row is too narrow for it and
 * shows `planHoursLine`. Null for Free.
 */
export function planSubCopy(id: PersonalPlanId): string | null {
  const { hours, verified } = personalPlan(id);
  if (hours === null) return null;
  return `${hoursPhrase(hours)}${verified ? " · every match verified" : ""}`;
}

/* ---------- College programs: priced by the season ---------- */

export type CollegePlanId = "starter" | "program" | "elite";
/** `program_plans.plan_term`. */
export type PlanTerm = "spring" | "full_year";

/** A term's price, its hours, and about how many verified matches that is. */
export type Allowance = { price: number; hours: number; matches: number };

export type CollegePlan = {
  id: CollegePlanId;
  name: string;
  spring: Allowance;
  fullYear: Allowance;
  /** What the hours cover, as a coach would say it. */
  covers: string;
  /**
   * The roster cap: what `programs.seats` becomes when an admin puts a team
   * on this plan (`admin_set_program_plan`). It counts what a seat counts:
   * the players on the roster, with or without an account, plus open player
   * invitations. Coaches and staff hold no seat.
   */
  rosterCap: number;
  /** Rush jobs included a season. None in any plan — see `RUSH_PRICE`. */
  rushIncluded: number;
  /** Hours a month that go at Priority. None in any plan. */
  priorityHours: number | null;
  /** Priority bought on top (+`PRIORITY_ADDON_PERCENT`). Not on sale. */
  priorityAddon: boolean;
};

export const COLLEGE_PLANS: readonly CollegePlan[] = [
  {
    id: "starter",
    name: "Starter",
    spring: { price: 3000, hours: 80, matches: 45 },
    fullYear: { price: 4800, hours: 130, matches: 70 },
    covers: "Your top courts, every dual",
    rosterCap: 25,
    rushIncluded: 0,
    priorityHours: null,
    priorityAddon: false,
  },
  {
    id: "program",
    name: "Program",
    spring: { price: 7500, hours: 225, matches: 125 },
    fullYear: { price: 10500, hours: 325, matches: 180 },
    covers: "Nearly every singles match, every dual",
    rosterCap: 25,
    rushIncluded: 0,
    priorityHours: null,
    priorityAddon: false,
  },
  {
    id: "elite",
    name: "Elite",
    spring: { price: 12000, hours: 400, matches: 220 },
    fullYear: { price: 16500, hours: 550, matches: 305 },
    covers: "Every match, plus fall and practice",
    rosterCap: 35,
    rushIncluded: 0,
    priorityHours: null,
    priorityAddon: false,
  },
];

/**
 * `programs.seats`' column default: the seats a team holds before any plan
 * is set. `admin_set_program_plan` reads a team with no plan and this many
 * seats as one nobody has set by hand.
 */
export const DEFAULT_ROSTER_SEATS = 25;

/** `25 people` — a roster cap as the plan card and the landing site say it. */
export function rosterCapLabel(cap: number): string {
  return `${cap} ${cap === 1 ? "person" : "people"}`;
}

export function isCollegePlanId(value: unknown): value is CollegePlanId {
  return COLLEGE_PLANS.some((plan) => plan.id === value);
}

export function isPlanTerm(value: unknown): value is PlanTerm {
  return value === "spring" || value === "full_year";
}

/** A term's name wherever one is printed: `Spring`, `Full year`. */
export const PLAN_TERM_LABELS = {
  spring: "Spring",
  full_year: "Full year",
} as const satisfies Record<PlanTerm, string>;

export function collegePlan(id: CollegePlanId): CollegePlan {
  const plan = COLLEGE_PLANS.find((candidate) => candidate.id === id);
  if (!plan) throw new Error(`Unknown college plan: ${id}`);
  return plan;
}

/** What a college plan costs and holds for one term. */
export function seasonAllowance(
  planId: CollegePlanId,
  term: PlanTerm,
): Allowance {
  const plan = collegePlan(planId);
  return term === "spring" ? plan.spring : plan.fullYear;
}

/* ---------- Seasons ---------- */

/**
 * The dates Admin prefills for a term, as month-day pairs. Admin can set any
 * dates; these are only the defaults.
 *
 * Spring runs January 1 to May 31 of one year, and an admin may extend it to
 * `extendableTo` for a team still playing (NCAA championships). A full year
 * runs August 1 to July 31 of the NEXT year, and is never labelled "Spring".
 */
export const SEASON_DEFAULTS = {
  spring: { starts: "01-01", ends: "05-31", extendableTo: "06-30" },
  full_year: { starts: "08-01", ends: "07-31" },
} as const;

/**
 * A term's default window as ISO calendar days. `year` is the year the season
 * STARTS in: `("spring", 2027)` is 2027-01-01 to 2027-05-31, and
 * `("full_year", 2026)` is 2026-08-01 to 2027-07-31.
 */
export function defaultSeasonDates(
  term: PlanTerm,
  year: number,
): { startsOn: string; endsOn: string } {
  const season = SEASON_DEFAULTS[term];
  const endYear = term === "full_year" ? year + 1 : year;
  return {
    startsOn: `${year}-${season.starts}`,
    endsOn: `${endYear}-${season.ends}`,
  };
}

/** The latest day an admin extends a Spring plan starting in `year` to. */
export function springExtendedEnd(year: number): string {
  return `${year}-${SEASON_DEFAULTS.spring.extendableTo}`;
}

/* ---------- A team's assigned plan ---------- */

/**
 * The plan an admin assigned to a program: its `program_plans` row (`plan_id`,
 * `plan_term`, `starts_on`, `ends_on`). Rides on `Workspace.programPlan`.
 */
export type ProgramPlanRef = {
  id: CollegePlanId;
  term: PlanTerm;
  /** First day of the season, inclusive, `YYYY-MM-DD`. */
  startsOn: string;
  /** Last day of the season, inclusive, `YYYY-MM-DD`. Unused hours expire here. */
  endsOn: string;
  /**
   * `program_plans.hours_from`, an ISO instant: the moment the plan was first
   * saved. The season pool counts video analysed from the LATER of this and
   * `startsOn`, so nothing a team analysed before it had the plan is drawn
   * from it. Absent on a database without the column, which reads as "from
   * `startsOn`".
   */
  hoursFrom?: string | null;
};

export type ProgramPlan = ProgramPlanRef & {
  plan: CollegePlan;
  /** The plan's price, hours and match estimate for this term. */
  allowance: Allowance;
};

/**
 * The college plan a team workspace is on, with its season window, or null
 * for a personal workspace and for a team with no plan assigned. It says what
 * was assigned, not whether today falls inside the window: the caller that
 * gates on dates compares `startsOn` / `endsOn` itself.
 */
export function programPlanFor(
  workspace: { programPlan?: ProgramPlanRef | null } | null | undefined,
): ProgramPlan | null {
  const ref = workspace?.programPlan;
  if (!ref || !isCollegePlanId(ref.id) || !isPlanTerm(ref.term)) return null;
  return {
    ...ref,
    plan: collegePlan(ref.id),
    allowance: seasonAllowance(ref.id, ref.term),
  };
}

/* ---------- Ask ---------- */

/**
 * Ask questions a month on a personal plan, app and connector together.
 * Working numbers owned by the Ask session: change them here only, never in
 * the gate.
 */
export const ASK_QUESTIONS_PER_MONTH = {
  free: 20,
  player: 150,
  "player-pro": 300,
} as const satisfies Record<PersonalPlanId, number>;

/**
 * Ask questions a month for a team on a college plan: ONE pool the whole
 * team draws from, not a figure per person.
 */
export const ASK_TEAM_QUESTIONS_PER_MONTH = {
  starter: 500,
  program: 1000,
  elite: 2000,
} as const satisfies Record<CollegePlanId, number>;

/** An agent-mode question counts as this many. */
export const ASK_AGENT_QUESTION_WEIGHT = 3;
