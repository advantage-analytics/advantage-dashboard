import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  ASK_AGENT_QUESTION_WEIGHT,
  ASK_QUESTIONS_PER_MONTH,
  ASK_TEAM_QUESTIONS_PER_MONTH,
  COLLEGE_PLANS,
  AI_EXTRA_HOUR_PRICE,
  EXTRA_HOUR_VALIDITY_MONTHS,
  FREE_MATCH_HOURS,
  VERIFIED_HOUR_PRICE,
  VERIFY_HOUR_PRICE,
  VERIFY_MIN_HOURS,
  YEARLY_FREE_MONTHS,
  billedPeriod,
  hasYearly,
  planPrice,
  planPriceLabel,
  verifiedMatchCents,
  CODE_DISCOUNT_MONTHS,
  CODE_DISCOUNT_PERCENT,
  codeDiscountedCents,
  codeOffer,
  verifiedMatchPriceCents,
  FREE_PLAN_HEADLINE,
  HOURS_PER_MATCH,
  PERSONAL_PLANS,
  PERSONAL_PLAN_AUDIENCE,
  PILOT_LATEST_END,
  PLANS_BEGIN,
  PRIORITY_ADDON_PERCENT,
  RUSH_PRICE,
  RUSH_PRIORITY_COMING_SOON,
  SEASON_DEFAULTS,
  aboutMatches,
  collegePlan,
  defaultSeasonDates,
  extraHourRate,
  isCollegePlanId,
  isPersonalPlanId,
  isPlanTerm,
  matchesPhrase,
  personalPlan,
  personalPlanIdFrom,
  planHeadline,
  planHoursLine,
  planHoursShort,
  planSubCopy,
  planHoursSeconds,
  plansBeginMonth,
  plansHaveBegun,
  programPlanFor,
  seasonAllowance,
  springExtendedEnd,
  usd,
  DEFAULT_ROSTER_SEATS,
  rosterCapLabel,
} from "@/lib/billing/plans";
import { isPaidPlan, isProPlan, planFor } from "@/lib/user/plan";

/**
 * `src/lib/billing/plans.ts` — every figure the dashboard sells, enforces or
 * prints from 2027, against the final pricing
 * (docs/plans/2027-pricing.md, "Final pricing").
 *
 * The expected values are typed out here on purpose rather than derived: the
 * dashboard and the landing site share no code, so this file is the written
 * record of what was agreed, and a figure changed in the module fails here
 * until this file (and the landing site) change too. Pure — no database, no
 * browser.
 */

test.describe("personal plans", () => {
  test("the three plans: Free, Player and Player Verified", () => {
    expect(PERSONAL_PLANS).toEqual([
      {
        id: "free",
        name: "Free",
        monthly: 0,
        yearly: null,
        hours: null,
        matches: 0,
        verified: false,
        extraHour: { price: 5, verified: false, perMatch: 9 },
      },
      {
        id: "player",
        name: "Player",
        monthly: 49,
        yearly: 490,
        hours: 10,
        matches: 5,
        verified: false,
        extraHour: { price: 5, verified: false, perMatch: 9 },
      },
      {
        id: "player-pro",
        name: "Player Verified",
        monthly: 299,
        yearly: null,
        hours: 10,
        matches: 5,
        verified: true,
        extraHour: { price: 35, verified: true, perMatch: 60 },
      },
    ]);
    expect(PERSONAL_PLAN_AUDIENCE).toBe("For players and parents.");
  });

  test("each plan is headlined in matches, with its hours underneath", () => {
    expect(FREE_PLAN_HEADLINE).toBe("Free for SwingVision users");
    expect(planHeadline("free")).toBe("Free for SwingVision users");
    expect(planHoursLine("free")).toBeNull();
    expect(planHeadline("player")).toBe("About 5 matches a month");
    expect(planHoursLine("player")).toBe("10 hours of match video");
    expect(planHeadline("player-pro")).toBe("About 5 verified matches a month");
    expect(planHoursLine("player-pro")).toBe("10 hours of match video");
    // The checkout dialog's narrower rows drop "of match video".
    expect(planHoursShort("free")).toBeNull();
    expect(planHoursShort("player")).toBe("10 hours");
    expect(planHoursShort("player-pro")).toBe("10 hours");
  });

  test("the full approved sub-copy stays whole for the landing handoff", () => {
    expect(planSubCopy("free")).toBeNull();
    expect(planSubCopy("player")).toBe("10 hours of match video");
    expect(planSubCopy("player-pro")).toBe(
      "10 hours of match video · every match verified",
    );
  });

  test("the match counts are stated, not worked out from the hours", () => {
    // 10 hours at 1.8 a match rounds to 6: the card shows the 5 agreed.
    expect(personalPlan("player").matches).toBe(5);
    expect(personalPlan("player-pro").matches).toBe(5);
  });

  test("Free has no plan hours: its first match is free, once", () => {
    expect(personalPlan("free").hours).toBeNull();
    expect(personalPlan("free").matches).toBe(0);
    expect(planHoursSeconds("free")).toBe(0);
    expect(FREE_MATCH_HOURS).toBe(2);
  });

  test("yearly is ten months' price; Player Verified is monthly only", () => {
    expect(YEARLY_FREE_MONTHS).toBe(2);
    expect(personalPlan("player").yearly).toBe(49 * 10);
    expect(personalPlan("player-pro").yearly).toBeNull();
    expect(hasYearly("player")).toBe(true);
    expect(hasYearly("player-pro")).toBe(false);
    expect(billedPeriod("player-pro", "yearly")).toBe("monthly");
    expect(planPrice("player", "yearly")).toBe(490);
    expect(planPrice("player-pro", "yearly")).toBe(299);
    expect(planPriceLabel("player", "yearly")).toBe("$490 a year");
    expect(planPriceLabel("player-pro", "yearly")).toBe("$299 a month");
  });

  test("monthly hours in seconds", () => {
    expect(planHoursSeconds("player")).toBe(36_000);
    expect(planHoursSeconds("player-pro")).toBe(36_000);
  });

  test("a code is 10% off for 12 months, monthly or yearly, rounded to the cent", () => {
    expect(CODE_DISCOUNT_PERCENT).toBe(10);
    expect(CODE_DISCOUNT_MONTHS).toBe(12);
    expect(codeOffer()).toBe("10% off for 12 months");
    // Dollars in cents: $49 → $44.10, $299 → $269.10, $490 → $441.
    expect(codeDiscountedCents(personalPlan("player").monthly * 100)).toBe(
      4410,
    );
    expect(codeDiscountedCents(personalPlan("player-pro").monthly * 100)).toBe(
      26910,
    );
    expect(codeDiscountedCents(planPrice("player", "yearly") * 100)).toBe(
      44100,
    );
    // A price that does not divide evenly is rounded, never truncated.
    expect(codeDiscountedCents(8650)).toBe(7785);
    expect(codeDiscountedCents(6905)).toBe(6215);
  });

  test("a verified match is priced by the hour, less the code on a first one", () => {
    // $35 an hour with nothing to cover the AI part; $30 on top of hours.
    expect(verifiedMatchPriceCents(7200, false)).toBe(7000);
    expect(verifiedMatchPriceCents(9000, false)).toBe(8750);
    expect(verifiedMatchPriceCents(9000, false, true)).toBe(7500);
    expect(verifiedMatchPriceCents(9000, true)).toBe(7875);
    expect(verifiedMatchPriceCents(7200, true)).toBe(6300);
    expect(verifiedMatchPriceCents(9000, false)).toBe(verifiedMatchCents(9000));
  });

  test("plan ids are recognised, anything else is not", () => {
    expect(isPersonalPlanId("player")).toBe(true);
    expect(isPersonalPlanId("player-pro")).toBe(true);
    expect(isPersonalPlanId("pro")).toBe(false);
    expect(isPersonalPlanId(null)).toBe(false);
    // The ids from before the rename are not plans any more.
    expect(isPersonalPlanId("coach")).toBe(false);
    expect(isPersonalPlanId("coach-pro")).toBe(false);
    expect(() => personalPlan("pro" as never)).toThrow();
    expect(() => personalPlan("coach" as never)).toThrow();
  });

  test("a value from outside: the old ids are read as the plans they became", () => {
    expect(personalPlanIdFrom("player")).toBe("player");
    expect(personalPlanIdFrom("player-pro")).toBe("player-pro");
    expect(personalPlanIdFrom("free")).toBe("free");
    // The landing site's id for Player Verified.
    expect(personalPlanIdFrom("player-verified")).toBe("player-pro");
    expect(personalPlanIdFrom("coach")).toBe("player");
    expect(personalPlanIdFrom("coach-pro")).toBe("player-pro");
    for (const value of [
      "pro",
      "Coach",
      "coach_pro",
      "toString",
      "__proto__",
      "",
      null,
      undefined,
      42,
      ["coach"],
    ]) {
      expect(personalPlanIdFrom(value), String(value)).toBeNull();
    }
  });
});

test.describe("college programs", () => {
  test("the three plans, with their season figures", () => {
    expect(COLLEGE_PLANS).toEqual([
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
    ]);
  });

  test("seasonAllowance picks the term's figures", () => {
    expect(seasonAllowance("starter", "spring")).toEqual({
      price: 3000,
      hours: 80,
      matches: 45,
    });
    expect(seasonAllowance("program", "full_year")).toEqual({
      price: 10500,
      hours: 325,
      matches: 180,
    });
    expect(seasonAllowance("elite", "spring").hours).toBe(400);
    expect(seasonAllowance("elite", "full_year").price).toBe(16500);
  });

  test("Rush and Priority are in no plan: one coming-soon line", () => {
    for (const plan of COLLEGE_PLANS) {
      expect(plan.rushIncluded, plan.id).toBe(0);
      expect(plan.priorityHours, plan.id).toBeNull();
      expect(plan.priorityAddon, plan.id).toBe(false);
    }
    expect(RUSH_PRIORITY_COMING_SOON).toBe("Rush and Priority: coming soon");
  });

  test("ids and terms are recognised in the database's spelling", () => {
    expect(isCollegePlanId("program")).toBe(true);
    expect(isCollegePlanId("player")).toBe(false);
    expect(isPlanTerm("spring")).toBe(true);
    expect(isPlanTerm("full_year")).toBe(true);
    // The landing site's spelling is not the column's.
    expect(isPlanTerm("full-year")).toBe(false);
    expect(() => collegePlan("gold" as never)).toThrow();
  });

  test("the migration stamps the same rush counts the module holds", () => {
    // The latest definition of `admin_set_program_plan`.
    const sql = readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261127060000_plans_2027_final_pricing.sql",
      ),
      "utf8",
    );
    for (const plan of COLLEGE_PLANS) {
      expect(sql).toMatch(
        new RegExp(`when '${plan.id}'\\s+then ${plan.rushIncluded}\\b`),
      );
    }
  });

  test("the roster caps: Starter 25, Program 25, Elite 35", () => {
    expect(
      Object.fromEntries(
        COLLEGE_PLANS.map((plan) => [plan.id, plan.rosterCap]),
      ),
    ).toEqual({ starter: 25, program: 25, elite: 35 });
    expect(DEFAULT_ROSTER_SEATS).toBe(25);
    expect(rosterCapLabel(25)).toBe("25 people");
    expect(rosterCapLabel(1)).toBe("1 person");
  });

  test("the migration sets the same roster caps the module holds", () => {
    // The latest definition of `admin_set_program_plan` and of
    // `admin_clear_program_plan`.
    const sql = readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261128060000_plans_2027_roster_caps.sql",
      ),
      "utf8",
    );
    // Each function's own cap list: one `('plan', n)` pair per plan, no more.
    const lists = [
      ...sql.matchAll(/from \(values ([^\n]+)\) as c \(plan_id, cap\);/g),
    ];
    expect(lists, "one cap list in each of the two functions").toHaveLength(2);
    for (const list of lists) {
      const pairs = [...list[1].matchAll(/\('([a-z_]+)', (\d+)\)/g)].map(
        ([, id, cap]) => [id, Number(cap)],
      );
      expect(pairs).toEqual(
        COLLEGE_PLANS.map((plan) => [plan.id, plan.rosterCap]),
      );
    }
    // A team with no plan is measured against the column default.
    expect(sql).toContain(
      `coalesce(max(c.cap) filter (where v_has_plan and c.plan_id = v_cur.plan_id), ${DEFAULT_ROSTER_SEATS})`,
    );
    expect(sql).toContain(`and column_default = '${DEFAULT_ROSTER_SEATS}'`);
    // Clearing a plan sends the seats it gave back to that same default.
    expect(sql).toContain(
      `v_to := case when v_seats = v_cap then ${DEFAULT_ROSTER_SEATS} else v_seats end;`,
    );
    // And it still stamps the rush counts, as the final-pricing body does.
    for (const plan of COLLEGE_PLANS) {
      expect(sql).toMatch(
        new RegExp(`when '${plan.id}'\\s+then ${plan.rushIncluded}\\b`),
      );
    }
  });
});

test.describe("rules across plans", () => {
  test("add-on prices and terms", () => {
    expect(HOURS_PER_MATCH).toBe(1.8);
    expect(AI_EXTRA_HOUR_PRICE).toBe(5);
    expect(VERIFIED_HOUR_PRICE).toBe(35);
    expect(EXTRA_HOUR_VALIDITY_MONTHS).toBe(12);
    expect(RUSH_PRICE).toBe(25);
    expect(PRIORITY_ADDON_PERCENT).toBe(15);
  });

  test("extra hours: every account, at its own rate", () => {
    expect(extraHourRate("free")).toBe("$5 an hour (about $9 per extra match)");
    expect(extraHourRate("player")).toBe(
      "$5 an hour (about $9 per extra match)",
    );
    expect(extraHourRate("player-pro")).toBe(
      "$35 an hour, verified (about $60 per extra match)",
    );
  });

  test("verifying a match: $35 an hour, $30 on top of hours, one hour minimum", () => {
    expect(VERIFY_HOUR_PRICE).toBe(30);
    expect(VERIFIED_HOUR_PRICE).toBe(35);
    expect(VERIFY_MIN_HOURS).toBe(1);
    // The landing site's own example: 2 h 30 m of video is $87.50.
    expect(verifiedMatchCents(2.5 * 3600)).toBe(8750);
    expect(verifiedMatchCents(2.5 * 3600, true)).toBe(7500);
    // By the video's actual length, never less than an hour.
    expect(verifiedMatchCents(0)).toBe(3500);
    expect(verifiedMatchCents(20 * 60)).toBe(3500);
    expect(verifiedMatchCents(20 * 60, true)).toBe(3000);
    expect(verifiedMatchCents(3600)).toBe(3500);
    expect(verifiedMatchCents(1.8 * 3600)).toBe(6300);
    expect(verifiedMatchCents(3 * 3600)).toBe(10500);
    expect(verifiedMatchCents(Number.NaN)).toBe(3500);
  });

  test("Ask limits: a month per person, and one pool a month per team", () => {
    expect(ASK_QUESTIONS_PER_MONTH).toEqual({
      free: 20,
      player: 150,
      "player-pro": 300,
    });
    expect(ASK_TEAM_QUESTIONS_PER_MONTH).toEqual({
      starter: 500,
      program: 1000,
      elite: 2000,
    });
    expect(ASK_AGENT_QUESTION_WEIGHT).toBe(3);
  });

  test("usd writes whole dollars with thousands separators", () => {
    expect(usd(35)).toBe("$35");
    expect(usd(1650)).toBe("$1,650");
    expect(usd(16500)).toBe("$16,500");
  });

  test("aboutMatches estimates at 1.8 hours a match", () => {
    expect(aboutMatches(0)).toBe(0);
    expect(aboutMatches(1)).toBe(1);
    expect(aboutMatches(1.8)).toBe(1);
    expect(aboutMatches(5)).toBe(3);
    expect(aboutMatches(9)).toBe(5);
    expect(aboutMatches(-2)).toBe(0);
  });

  test("matchesPhrase says a half, or whole matches, and nothing under half", () => {
    const H = 3600;
    expect(matchesPhrase(1 * H)).toBe("about half a match");
    expect(matchesPhrase(2 * H)).toBe("about 1 match");
    expect(matchesPhrase(5 * H)).toBe("about 3 matches");
    expect(matchesPhrase(10 * H)).toBe("about 6 matches");
    expect(matchesPhrase(600)).toBeNull();
    expect(matchesPhrase(0)).toBeNull();
    expect(matchesPhrase(-H)).toBeNull();
  });

  test("a row that sells hours counts matches from one whole match up", () => {
    const H = 3600;
    const sold = (hours: number) =>
      matchesPhrase(hours * H, { fromWholeMatch: true });
    // One hour at $35 as "half a match" would say $70 a match, not $60.
    expect(sold(1)).toBeNull();
    expect(sold(2)).toBe("about 1 match");
    expect(sold(5)).toBe("about 3 matches");
    expect(sold(10)).toBe("about 6 matches");
    expect(sold(0)).toBeNull();
  });
});

test.describe("dates", () => {
  test("plans begin at midnight UTC on January 1, 2027", () => {
    expect(PLANS_BEGIN).toBe("2027-01-01");
    expect(plansHaveBegun(new Date("2026-12-31T23:59:59.999Z"))).toBe(false);
    expect(plansHaveBegun(new Date("2027-01-01T00:00:00.000Z"))).toBe(true);
    expect(plansHaveBegun(new Date("2027-06-15T12:00:00Z"))).toBe(true);
    // Still December 31 in UTC, though already January 1 in Sydney.
    expect(plansHaveBegun(new Date("2027-01-01T08:00:00+11:00"))).toBe(false);
    // Already January 1 in UTC, though still December 31 in Los Angeles.
    expect(plansHaveBegun(new Date("2026-12-31T17:00:00-08:00"))).toBe(true);
  });

  test("pilots end by May 31, 2027", () => {
    expect(PILOT_LATEST_END).toBe("2027-05-31");
  });

  test("season defaults", () => {
    expect(SEASON_DEFAULTS).toEqual({
      spring: { starts: "01-01", ends: "05-31", extendableTo: "06-30" },
      full_year: { starts: "08-01", ends: "07-31" },
    });
  });

  test("spring runs January 1 to May 31, extendable to June 30", () => {
    expect(defaultSeasonDates("spring", 2027)).toEqual({
      startsOn: "2027-01-01",
      endsOn: "2027-05-31",
    });
    expect(springExtendedEnd(2027)).toBe("2027-06-30");
  });

  test("a full year runs August 1 to July 31 of the next year", () => {
    expect(defaultSeasonDates("full_year", 2026)).toEqual({
      startsOn: "2026-08-01",
      endsOn: "2027-07-31",
    });
  });

  test("leap years change nothing, and every default is a real day", () => {
    expect(defaultSeasonDates("spring", 2028)).toEqual({
      startsOn: "2028-01-01",
      endsOn: "2028-05-31",
    });
    expect(defaultSeasonDates("full_year", 2027)).toEqual({
      startsOn: "2027-08-01",
      endsOn: "2028-07-31",
    });
    expect(springExtendedEnd(2028)).toBe("2028-06-30");

    for (const year of [2026, 2027, 2028, 2032]) {
      for (const term of ["spring", "full_year"] as const) {
        const { startsOn, endsOn } = defaultSeasonDates(term, year);
        for (const day of [startsOn, endsOn, springExtendedEnd(year)]) {
          // A day that does not exist (Feb 30) would roll over and not
          // round-trip.
          expect(new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10)).toBe(
            day,
          );
        }
        expect(endsOn > startsOn).toBe(true);
      }
    }
  });
});

test.describe("planFor", () => {
  test("a plan on sale reads as itself", () => {
    expect(planFor("free").id).toBe("free");
    expect(planFor("player")).toBe(personalPlan("player"));
    expect(planFor("player-pro")).toBe(personalPlan("player-pro"));
  });

  test("the legacy Lifetime value reads as Free (decision 4)", () => {
    expect(planFor("pro").id).toBe("free");
    expect(isPaidPlan("pro")).toBe(false);
    // The beta's own Settings › Plan still names it until plans go on sale.
    expect(isProPlan("pro")).toBe(true);
  });

  test("unknown, empty and missing values read as Free", () => {
    for (const value of ["gold", "", "Player", "player_pro", null, undefined]) {
      expect(planFor(value).id).toBe("free");
      expect(isPaidPlan(value)).toBe(false);
    }
  });

  test("isPaidPlan is true for the two paid plans only", () => {
    expect(isPaidPlan("player")).toBe(true);
    expect(isPaidPlan("player-pro")).toBe(true);
    expect(isPaidPlan("free")).toBe(false);
  });

  test("the month plans begin is read from PLANS_BEGIN, not typed", () => {
    expect(plansBeginMonth()).toBe("January 2027");
    expect(isProPlan("player")).toBe(false);
    expect(isProPlan(null)).toBe(false);
  });
});

test.describe("programPlanFor", () => {
  test("a team's assigned plan, with its season figures", () => {
    const plan = programPlanFor({
      programPlan: {
        id: "program",
        term: "spring",
        startsOn: "2027-01-01",
        endsOn: "2027-05-31",
      },
    });
    expect(plan).toEqual({
      id: "program",
      term: "spring",
      startsOn: "2027-01-01",
      endsOn: "2027-05-31",
      plan: collegePlan("program"),
      allowance: { price: 7500, hours: 225, matches: 125 },
    });
  });

  test("a full-year plan reads the full-year figures", () => {
    const plan = programPlanFor({
      programPlan: {
        id: "elite",
        term: "full_year",
        startsOn: "2026-08-01",
        endsOn: "2027-07-31",
      },
    });
    expect(plan?.allowance).toEqual({ price: 16500, hours: 550, matches: 305 });
  });

  test("no plan, a personal workspace and an unknown plan are all null", () => {
    expect(programPlanFor({ programPlan: null })).toBeNull();
    expect(programPlanFor({})).toBeNull();
    expect(programPlanFor(null)).toBeNull();
    expect(programPlanFor(undefined)).toBeNull();
    expect(
      programPlanFor({
        programPlan: {
          id: "gold" as never,
          term: "spring",
          startsOn: "2027-01-01",
          endsOn: "2027-05-31",
        },
      }),
    ).toBeNull();
  });
});
