import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import {
  pilotHoursNotice,
  planHoursView,
  planStandingFor,
} from "@/lib/billing/plan-copy";
import { pilotHoursOf, withPilotHours } from "@/lib/billing/plan-fields";
import {
  pastFreeWarning,
  pilotTeamName,
  schoolPilotStatus,
  sortSchoolPilots,
  type SchoolPilotRow,
} from "@/lib/data/school-pilots-view";
import {
  allowanceFor,
  type AllowanceWorkspace,
} from "@/lib/services/splitstep/allowance";
import {
  capRefusalMessage,
  monthlyCapSecondsFor,
} from "@/lib/services/splitstep/quota";

/**
 * A school pilot's own hours a month: when they start to count, what the cap
 * is on both sides of January 1, 2027 (UTC), and what the admin list and the
 * team's own page say about them. Pure; no database, no browser. The schools
 * are made up.
 */

const H = 3600;
const LAST_BETA_INSTANT = new Date("2026-12-31T23:59:59.999Z");
const FIRST_PLAN_INSTANT = new Date("2027-01-01T00:00:00.000Z");
const MARCH_10 = new Date("2027-03-10T09:00:00Z");

const pilot = (fields: Partial<AllowanceWorkspace> = {}): AllowanceWorkspace =>
  ({
    kind: "team",
    orgType: "college",
    pilotEligible: true,
    pilotEndsOn: "2027-05-31",
    pilotEndedAt: null,
    pilotMonthlyHours: 30,
    ...fields,
  }) as AllowanceWorkspace;

test.describe("the cap", () => {
  test("is 75 to the last instant of December and the team's own from January 1 UTC", () => {
    expect(allowanceFor(pilot(), LAST_BETA_INSTANT)).toMatchObject({
      kind: "beta",
      capSeconds: 75 * H,
    });
    expect(allowanceFor(pilot(), FIRST_PLAN_INSTANT)).toMatchObject({
      kind: "pilot",
      capSeconds: 30 * H,
    });
  });

  test("is 75 when no hours are set, and never above it", () => {
    for (const pilotMonthlyHours of [null, undefined, 75, 400]) {
      expect(
        allowanceFor(pilot({ pilotMonthlyHours }), MARCH_10).capSeconds,
      ).toBe(75 * H);
    }
  });

  test("the figure uploads are checked against is the same one", () => {
    expect(monthlyCapSecondsFor(pilot(), MARCH_10)).toBe(30 * H);
  });

  test("an ended, lapsed or revoked pilot draws nothing, whatever its hours", () => {
    for (const over of [
      { pilotEndedAt: "2027-02-01T00:00:00Z" },
      { pilotEndsOn: "2027-03-09" },
      { pilotEligible: false },
    ]) {
      expect(allowanceFor(pilot(over), MARCH_10)).toMatchObject({
        kind: "none",
        capSeconds: 0,
      });
    }
    // The last day is inclusive.
    expect(
      allowanceFor(pilot({ pilotEndsOn: "2027-03-10" }), MARCH_10).capSeconds,
    ).toBe(30 * H);
  });

  test("a season plan outranks the pilot's hours", () => {
    const plan = {
      id: "starter",
      term: "spring",
      startsOn: "2027-01-01",
      endsOn: "2027-05-31",
    } as const;
    expect(allowanceFor(pilot({ programPlan: plan }), MARCH_10).kind).toBe(
      "season",
    );
  });
});

test.describe("lowering the cap below what is used", () => {
  const input = {
    standing: planStandingFor(pilot({ pilotMonthlyHours: 10 }), MARCH_10),
    usedSeconds: 14 * H,
    capSeconds: 10 * H,
  };

  test("leaves none, never a negative figure, and says when hours come back", () => {
    expect(pilotHoursNotice(input)).toEqual({
      tone: "spent",
      text: "No hours left. New uploads wait until Apr 1.",
    });
    expect(JSON.stringify(planHoursView(input))).not.toContain("-4");
  });

  test("the upload refusal names the lower cap, not 75", () => {
    const refusal = JSON.stringify(
      capRefusalMessage({
        allowance: allowanceFor(pilot({ pilotMonthlyHours: 10 }), MARCH_10),
        usedSeconds: 14 * H,
        requestedSeconds: 2 * H,
      } as unknown as Parameters<typeof capRefusalMessage>[0]),
    );
    expect(refusal).not.toContain("75");
  });
});

test.describe("the notice on the team's own page", () => {
  const notice = (usedHours: number, over = {}, now = MARCH_10) =>
    pilotHoursNotice({
      standing: planStandingFor(pilot(over), now),
      usedSeconds: usedHours * H,
      capSeconds: 30 * H,
    });

  test("starts at 80% and changes at 100%", () => {
    expect(notice(23.9)).toBeNull();
    expect(notice(24)).toEqual({
      tone: "low",
      text: "80% of this month's hours used.",
    });
    expect(notice(29.9)?.text).toBe("99% of this month's hours used.");
    expect(notice(30)?.tone).toBe("spent");
  });

  test("promises no more hours in the pilot's last month", () => {
    for (const pilotEndsOn of ["2027-03-20", "2027-03-31"]) {
      expect(notice(30, { pilotEndsOn })?.text).toBe(
        "No hours left, and the pilot ends this month.",
      );
    }
    expect(notice(30, { pilotEndsOn: "2027-04-01" })?.text).toContain("Apr 1");
  });

  test("is only for a running pilot, from January 1", () => {
    expect(notice(30, {}, LAST_BETA_INSTANT)).toBeNull();
    expect(notice(30, { pilotEligible: false })).toBeNull();
  });
});

test.describe("reading the hours", () => {
  test("takes either shape PostgREST embeds, and none as null", () => {
    expect(pilotHoursOf({ monthly_hours: 30 })).toBe(30);
    expect(pilotHoursOf([{ monthly_hours: 30 }])).toBe(30);
    expect(pilotHoursOf([])).toBeNull();
    expect(pilotHoursOf(null)).toBeNull();
  });

  test("retries without them only when the table is not there yet", async () => {
    const asked: string[] = [];
    const run = (code: string) => {
      asked.length = 0;
      return withPilotHours(async (embed) => {
        asked.push(embed);
        return { error: embed ? { code } : null };
      });
    };
    expect((await run("PGRST200")).error).toBeNull();
    expect(asked).toHaveLength(2);
    // A real failure must not pass for "no hours set", which is 75.
    expect((await run("57014")).error).toEqual({ code: "57014" });
    expect(asked).toHaveLength(1);
  });

  test("every place that builds a team's allowance reads them", () => {
    const root = resolve(__dirname, "..", "src");
    const missing = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("app/design"))
      .filter((file) => {
        const source = readFileSync(join(root, file), "utf8");
        // `pilotEndedAt: <row>.pilot_ended_at` is a database row becoming one.
        return (
          /pilotEndedAt: [\w.]+\.pilot_ended_at/.test(source) &&
          !source.includes("pilotMonthlyHours: pilotHoursOf(")
        );
      });
    expect(missing).toEqual([]);
  });
});

test.describe("the admin list", () => {
  const TODAY = "2027-02-10";
  const row = (over: Partial<SchoolPilotRow> = {}): SchoolPilotRow => ({
    programId: "p",
    schoolName: "Harbor College",
    squad: "Men's",
    crestUrl: null,
    usedSeconds: 0,
    capSeconds: 30 * H,
    pilotHours: 30,
    startedOn: "2026-09-01",
    endsOn: "2027-05-31",
    ended: false,
    freeUntil: null,
    lastUploadOn: "2027-02-01",
    note: "",
    ...over,
  });

  test("gives each pilot one status", () => {
    for (const [over, status] of [
      [{}, "active"],
      [{ endsOn: "2027-02-24" }, "ending"],
      [{ endsOn: "2027-02-25" }, "active"],
      [{ endsOn: "2027-02-09" }, "ended"],
      [{ ended: true }, "ended"],
      [{ lastUploadOn: "2027-01-10" }, "quiet"],
      [{ lastUploadOn: "2027-01-11" }, "active"],
      // A recent start does not hide uploads that stopped before it.
      [{ lastUploadOn: "2027-01-10", startedOn: "2027-02-08" }, "quiet"],
      [{ lastUploadOn: null }, "quiet"],
      // Begun this week: nobody has had 30 days to upload.
      [{ lastUploadOn: null, startedOn: "2027-02-08" }, "active"],
    ] as const) {
      expect(schoolPilotStatus(row(over), TODAY), JSON.stringify(over)).toBe(
        status,
      );
    }
  });

  test("puts what needs attention first and ended pilots last", () => {
    const order = sortSchoolPilots(
      [
        row({ programId: "ended", ended: true }),
        row({ programId: "fine" }),
        row({ programId: "ending", endsOn: "2027-02-15" }),
      ],
      TODAY,
    ).map((r) => r.programId);
    expect(order[0]).toBe("ending");
    expect(order.at(-1)).toBe("ended");
  });

  test("warns only when the pilot runs past its free-until date", () => {
    expect(pastFreeWarning("2027-05-31", "2027-03-31")).toBeTruthy();
    expect(pastFreeWarning("2027-03-31", "2027-03-31")).toBeNull();
    expect(pastFreeWarning("2027-05-31", null)).toBeNull();
  });

  test("names a team with no squad without a stray comma", () => {
    expect(pilotTeamName(row({ squad: "" }))).toBe("Harbor College");
  });
});

test("nothing outside the admin pages reads the free-until date", () => {
  const root = resolve(__dirname, "..", "src");
  const readers = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) =>
      /freeUntil|free_until|program_pilot_admin/.test(
        readFileSync(join(root, file), "utf8"),
      ),
    )
    .filter(
      (file) =>
        !/^(components\/admin|app\/design\/pilots|lib\/data\/(school-pilots|admin-team)-|lib\/services\/programs\/admin-)/.test(
          file,
        ),
    );
  expect(readers).toEqual([]);
});
