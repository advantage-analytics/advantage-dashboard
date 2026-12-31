import { expect, test } from "@playwright/test";

import {
  PILOT_NOTICE_APPROVED,
  plans2027NoticeEmail,
  plans2027PilotNoticeEmail,
} from "@/lib/services/email";
import {
  isTestAddress,
  noticeDedupeKey,
  selectNoticeRecipients,
} from "@/lib/services/plans-2027/notice-recipients";
import { plansNoticeShowing } from "@/lib/services/plans-2027/notice-window";

/**
 * Stage 0 of docs/plans/2027-pricing.md — the December notice. Offline: the
 * template and the recipient selection are pure, and nothing here sends.
 *
 * The general notice's copy is the wording Cj approved on 2026-11-26, as
 * rewritten with his approval on 2026-12-04 and again on 2026-12-16 for the January 2027 lineup. A
 * failure here means the email changed; get his yes before updating the pin.
 */

const SITE = "https://app.example.test";

test.beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = SITE;
});

test.describe("general notice", () => {
  const msg = () => plans2027NoticeEmail({ to: "player@school.edu" });

  test("subject, preheader, tag", () => {
    const m = msg();
    expect(m.to).toBe("player@school.edu");
    expect(m.subject).toBe("Free beta hours end December 31");
    expect(m.tags).toEqual({ type: "plans_2027_notice" });
    // The preheader is set (the inbox would otherwise preview the eyebrow).
    expect(m.html).toContain(
      "Everything you&#39;ve uploaded stays, and your next match is on us.",
    );
  });

  test("eyebrow, heading and the two emphasised spans", () => {
    const html = msg().html;
    expect(html).toContain("PLANS FROM JANUARY 1");
    expect(html).toContain(">Free beta hours end December 31</h1>");
    expect(html).toMatch(
      /<b [^>]*>Everything you&#39;ve already uploaded stays<\/b>/,
    );
    expect(html).toMatch(
      /<b [^>]*>one match free, up to 2 hours of video<\/b>/,
    );
  });

  test("the text part carries the whole approved copy", () => {
    const text = msg().text;
    expect(text.split("\n")[0]).toBe("Free beta hours end December 31");
    expect(text).toContain(
      "From January 1, analyzing a new match needs a plan. Your next one is on us: one match free, up to 2 hours of video.",
    );
    expect(text).toContain(
      "Everything you've already uploaded stays: your matches, reports and film. SwingVision imports stay free.",
    );
    expect(text).toContain(
      "Thank you for being part of the beta. Want a person to check every point? Player Verified checks every match, or you can have a single match verified without a plan.",
    );
    expect(text).toContain("Player: $49 a month · 10h of match video");
    expect(text).toContain("Player Verified: $299 a month · 10 verified hours");
    expect(text).toContain(
      "One verified match: $35 an hour of video · no plan",
    );
    expect(text).toContain(`Choose a plan:\n${SITE}/dashboard/settings/plan`);
    expect(text).toContain(
      "You're getting this because you're part of the Advantage beta. Nothing is charged until you choose a plan.",
    );
  });

  test("the button goes to Settings › Plan on the email origin", () => {
    expect(msg().html).toContain(`href="${SITE}/dashboard/settings/plan"`);
  });
});

test.describe("pilot notice (approved 2026-12-23)", () => {
  const TEAM = "Babson College Men's Tennis";
  const pilot = (pilotMonthlyHours: number | null = 30) =>
    plans2027PilotNoticeEmail({
      to: "coach@school.edu",
      programName: TEAM,
      programId: "p1",
      pilotEndsOn: "2027-05-31",
      pilotMonthlyHours,
    });

  test("is approved to send", () => {
    expect(PILOT_NOTICE_APPROVED).toBe(true);
  });

  test("says word for word what Cj approved", () => {
    const m = pilot();
    expect(m.subject).toBe("Your team's pilot continues until May 31");
    expect(m.tags).toEqual({ type: "plans_2027_pilot_notice" });
    for (const line of [
      "Your team's pilot continues until May 31, 2027",
      `Free beta hours end December 31, but not for ${TEAM}. Your team can keep analyzing matches at no charge. There's nothing you need to do.`,
      "Your personal workspace is separate. From January 1, your first match there is free, up to 2 hours of video. After that, analyzing a match needs a plan, extra hours or a verified match. Everything you've already uploaded stays.",
      `Team: ${TEAM}`,
      "Hours: 30 a month from January 1, shared by the team",
      "Pilot ends: May 31, 2027",
      "After the pilot: Choose a season plan",
      `You're getting this because you help run ${TEAM} on Advantage. Your program won't be charged unless it chooses a plan.`,
    ])
      expect(m.text).toContain(line);
    expect(m.text).not.toContain("75");
    expect(pilot(null).text).toContain("Hours: 75 a month from January 1");
    expect(m.html).toContain("View your team");
    expect(m.html).toContain("there&#39;s nothing you need to do.");
    expect(m.text).toContain(`${SITE}/dashboard/settings/teams/p1`);
  });
});

test.describe("recipients", () => {
  const PILOT = "pilot-team";
  const base = {
    pilotProgramIds: [PILOT, "missing-team"],
    pilotNoticeReady: true,
    accounts: [
      { id: "u1", email: "a@school.edu", confirmed: true, banned: false },
      { id: "u2", email: "b@school.edu", confirmed: false, banned: false },
      { id: "u3", email: "c@example.com", confirmed: true, banned: false },
      { id: "coach", email: "coach@pilot.edu", confirmed: true, banned: false },
      { id: "player", email: "p@pilot.edu", confirmed: true, banned: false },
      { id: "owner", email: "o@club.com", confirmed: true, banned: false },
      { id: "u7", email: "x@school.edu", confirmed: true, banned: true },
    ],
    memberships: [
      { programId: PILOT, userId: "coach", role: "coach" },
      { programId: PILOT, userId: "player", role: "player" },
    ],
    programs: [
      {
        id: PILOT,
        name: "Pilot U",
        ownerUserId: "coach",
        pilotEndsOn: "2027-03-31",
        pilotMonthlyHours: 30,
      },
      {
        id: "club",
        name: "Club",
        ownerUserId: "owner",
        pilotEndsOn: null,
        pilotMonthlyHours: null,
      },
    ],
  };

  test("pilot coaches get the pilot wording only, once per team", () => {
    const r = selectNoticeRecipients(base);
    expect(r.pilot.map((p) => p.userId)).toEqual(["coach"]);
    expect(r.pilot[0].pilotMonthlyHours).toBe(30);
    expect(r.general.map((g) => g.userId).sort()).toEqual([
      "owner",
      "player",
      "u1",
    ]);
    expect(r.teamOwners.map((o) => o.userId)).toEqual(["owner"]);
    expect(r.missingPilotPrograms).toEqual(["missing-team"]);
    expect(r.skipped.map((s) => [s.userId, s.reason]).sort()).toEqual([
      ["u2", "unconfirmed"],
      ["u3", "test"],
      ["u7", "banned"],
    ]);
  });

  test("a pilot coach whose pilot mail can't go gets the general notice", () => {
    const unapproved = selectNoticeRecipients({
      ...base,
      pilotNoticeReady: false,
    });
    expect(unapproved.pilot).toEqual([]);
    expect(unapproved.pilotHeld.map((p) => p.userId)).toEqual(["coach"]);
    expect(unapproved.general.map((g) => g.userId)).toContain("coach");

    const noEndDate = selectNoticeRecipients({
      ...base,
      programs: base.programs.map((p) => ({ ...p, pilotEndsOn: null })),
    });
    expect(noEndDate.pilot).toEqual([]);
    expect(noEndDate.general.map((g) => g.userId)).toContain("coach");
  });

  test("a pilot team on hold mails its coach neither wording", () => {
    const r = selectNoticeRecipients({ ...base, holdProgramIds: [PILOT] });
    expect(r.pilot).toEqual([]);
    expect(r.pilotHeld).toEqual([]);
    expect(r.onHold.map((p) => [p.programId, p.userId])).toEqual([
      [PILOT, "coach"],
    ]);
    // Not the general notice either: it says a plan is needed.
    expect(r.general.map((g) => g.userId)).not.toContain("coach");
    // The team's players still hear about their own workspace.
    expect(r.general.map((g) => g.userId)).toContain("player");
  });

  test("a coach of one held and one live pilot team gets the live one", () => {
    const OTHER = "other-pilot";
    const r = selectNoticeRecipients({
      ...base,
      pilotProgramIds: [PILOT, OTHER],
      holdProgramIds: [PILOT],
      memberships: [
        ...base.memberships,
        { programId: OTHER, userId: "coach", role: "coach" },
      ],
      programs: [
        ...base.programs,
        {
          id: OTHER,
          name: "Other U",
          ownerUserId: null,
          pilotEndsOn: "2027-05-31",
          pilotMonthlyHours: 50,
        },
      ],
    });
    expect(r.pilot.map((p) => p.programId)).toEqual([OTHER]);
    expect(r.onHold.map((p) => p.programId)).toEqual([PILOT]);
    expect(r.general.map((g) => g.userId)).not.toContain("coach");
  });

  test("excluded addresses are skipped as test accounts", () => {
    const r = selectNoticeRecipients({
      ...base,
      excludeEmails: ["A@school.edu"],
    });
    expect(r.general.map((g) => g.userId)).not.toContain("u1");
  });

  test("test domains and dedupe keys", () => {
    expect(isTestAddress("x@sub.example.com")).toBe(true);
    expect(isTestAddress("x@foo.test")).toBe(true);
    expect(isTestAddress("x@ucla.edu")).toBe(false);
    expect(noticeDedupeKey({ userId: "u", email: "e" })).toBe(
      "plans_2027_notice:u",
    );
    expect(
      noticeDedupeKey({
        userId: "u",
        email: "e",
        programId: "p",
        programName: "P",
        pilotEndsOn: null,
        pilotMonthlyHours: null,
      }),
    ).toBe("plans_2027_pilot_notice:p:u");
  });
});

test("the Home strip shows in December 2026 only (UTC)", () => {
  const at = (iso: string) => plansNoticeShowing(new Date(iso));
  expect(at("2026-11-30T23:59:59Z")).toBe(false);
  expect(at("2026-12-01T00:00:00Z")).toBe(true);
  expect(at("2026-12-31T23:59:59Z")).toBe(true);
  expect(at("2027-01-01T00:00:00Z")).toBe(false);
});
