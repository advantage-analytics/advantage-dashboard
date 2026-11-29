import { expect, test } from "@playwright/test";
import type { RosterPlayerOption } from "@/lib/data/roster-shared";
import { DEFAULT_FORM_DATA } from "@/components/dashboard/matches/new-match-wizard/types";
import { resolveRosterSubject } from "@/lib/wizard/roster-subject";
import { linkScoutingSubject } from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import {
  SCOUTING_UPLOAD_HREF,
  classifyNewMatchVisit,
} from "@/lib/matches/new-match-visit";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createLoader } from "./fixtures/vm-modules";
import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";

// Who the wizard's For field opens on when a team draft resumes or a
// `?player=` link names someone. Pure; no browser, no database.

function row(
  playerId: string,
  name: string,
  userId: string | null = null,
): RosterPlayerOption {
  return {
    playerId,
    userId,
    name,
    ladderPosition: null,
    classYear: null,
    email: null,
  } as RosterPlayerOption;
}

const AVERY = row("p-avery", "Avery Zzseed", "u-avery");
const RILEY = row("p-riley", "Riley Marsh");
const ROSTER = [AVERY, RILEY];

const draft = (over: {
  subject?: { kind: "roster"; playerId: string; name: string } | null;
  playerName?: string;
  preset?: unknown;
}) => ({
  subject: over.subject,
  formData: { ...DEFAULT_FORM_DATA, playerName: over.playerName ?? "" },
  preset: (over.preset ?? null) as never,
});

const subjectOf = (r: RosterPlayerOption) => ({
  kind: "roster" as const,
  playerId: r.playerId,
  name: r.name,
});

test.describe("resolveRosterSubject", () => {
  test("the link outranks the draft", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        linkPlayerId: "p-riley",
        draft: draft({ subject: subjectOf(AVERY) }),
      }),
    ).toEqual(subjectOf(RILEY));
  });

  test("a link that misses falls through to the draft's own player", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        linkPlayerId: "gone",
        draft: draft({ subject: subjectOf(AVERY) }),
      }),
    ).toEqual(subjectOf(AVERY));
  });

  test("ids match in both eras and resolve to the roster's own id and name", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({
          subject: { kind: "roster", playerId: "u-avery", name: "Old Name" },
        }),
      }),
    ).toEqual(subjectOf(AVERY));
  });

  test("an older draft with no saved id resolves by a unique exact name", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({ playerName: "Avery Zzseed" }),
      }),
    ).toEqual(subjectOf(AVERY));
    // Surrounding whitespace is not a different name.
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({ playerName: "  Riley Marsh " }),
      }),
    ).toEqual(subjectOf(RILEY));
  });

  test("a name two players share resolves to nobody", () => {
    const twins = [...ROSTER, row("p-avery-2", "Avery Zzseed")];
    expect(
      resolveRosterSubject(twins, {
        draft: draft({ playerName: "Avery Zzseed" }),
      }),
    ).toBeNull();
  });

  test("a name is never a near match", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({ playerName: "avery zzseed" }),
      }),
    ).toBeNull();
    expect(
      resolveRosterSubject(ROSTER, { draft: draft({ playerName: "Avery" }) }),
    ).toBeNull();
  });

  test("a new draft saved with no answer is never resolved by name", () => {
    // `null` is "asked, not answered"; the name may be an export's account
    // holder. Only a row that predates the field (`undefined`) is guessed.
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({ subject: null, playerName: "Avery Zzseed" }),
      }),
    ).toBeNull();
  });

  test("a saved id that misses never falls back to the name", () => {
    // The player left; someone else carrying the name must not stand in.
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({
          subject: { kind: "roster", playerId: "gone", name: "Avery Zzseed" },
          playerName: "Avery Zzseed",
        }),
      }),
    ).toBeNull();
  });

  test("a preset draft is never resolved by name", () => {
    expect(
      resolveRosterSubject(ROSTER, {
        draft: draft({ playerName: "Avery Zzseed", preset: { entryId: "e" } }),
      }),
    ).toBeNull();
  });

  test("nothing to look up resolves to nobody", () => {
    expect(resolveRosterSubject(ROSTER, {})).toBeNull();
    expect(
      resolveRosterSubject(ROSTER, { draft: draft({ playerName: "" }) }),
    ).toBeNull();
  });
});

// `?subject=scouting` — what "Upload scouting film" links to. It answers the
// For field with Scouting for the viewers the For menu offers it to, and is
// ignored for everyone else.
test.describe("the ?subject=scouting link", () => {
  const STAFF = [
    { kind: "team", role: "owner" },
    { kind: "team", role: "coach" },
    { kind: "team", role: "staff" },
  ] as const;
  const NOT_OFFERED = [
    { kind: "team", role: "player" },
    { kind: "personal", role: "owner" },
  ] as const;

  const LINK = { linkSubject: "scouting" };

  /** `rosterSubjectFor` over a fixed roster — the roster read is the only IO. */
  let rosterReads = 0;
  const { rosterSubjectFor } = createLoader({
    stubs: {
      "@/lib/data/roster-server": {
        getRosterPlayerOptions: async () => {
          rosterReads++;
          return ROSTER;
        },
      },
    },
  }).load("src/lib/data/roster-subject-server.ts") as {
    rosterSubjectFor: typeof import("@/lib/data/roster-subject-server").rosterSubjectFor;
  };

  test("the link the app builds carries the parameter the page reads", () => {
    const url = new URL(SCOUTING_UPLOAD_HREF, "https://example.test");
    expect(url.pathname).toBe("/dashboard/matches/new");
    expect(url.searchParams.get("subject")).toBe("scouting");
    const page = readFileSync(
      resolve("src/app/dashboard/matches/new/page.tsx"),
      "utf8",
    );
    expect(page).toContain(
      "const { draft: draftId, source, player, match, subject } = params;",
    );
  });

  test("seeds scouting for owner, coach and staff of a team, and nobody else", () => {
    for (const workspace of STAFF)
      expect(
        linkScoutingSubject("scouting", workspace),
        workspace.role,
      ).toEqual({ kind: "scouting" });
    for (const workspace of NOT_OFFERED)
      expect(
        linkScoutingSubject("scouting", workspace),
        `${workspace.kind} ${workspace.role}`,
      ).toBeNull();
  });

  test("only the exact word counts", () => {
    const coach = STAFF[1];
    for (const value of ["", "Scouting", "scouting ", "self", "roster", "1"])
      expect(linkScoutingSubject(value, coach), value).toBeNull();
    expect(linkScoutingSubject(undefined, coach)).toBeNull();
    expect(linkScoutingSubject(null, coach)).toBeNull();
  });

  test("opens the wizard on Scouting without reading the roster", async () => {
    rosterReads = 0;
    expect(await rosterSubjectFor("team-a", LINK, STAFF[1])).toEqual({
      kind: "scouting",
    });
    expect(rosterReads).toBe(0);
    // Not offered, or no parameter: the picker asks, as before.
    expect(await rosterSubjectFor("team-a", LINK, NOT_OFFERED[0])).toBeNull();
    expect(await rosterSubjectFor("team-a", {}, STAFF[1])).toBeNull();
    expect(
      await rosterSubjectFor("team-a", { linkSubject: "other" }, STAFF[1]),
    ).toBeNull();
    // No workspace handed in is no offer.
    expect(await rosterSubjectFor("team-a", LINK, undefined)).toBeNull();
  });

  test("a ?player= link that names someone on the roster outranks it; a miss falls back to it", async () => {
    expect(
      await rosterSubjectFor(
        "team-a",
        { ...LINK, linkPlayerId: "p-riley" },
        STAFF[1],
      ),
    ).toEqual(subjectOf(RILEY));
    expect(
      await rosterSubjectFor(
        "team-a",
        { ...LINK, linkPlayerId: "gone" },
        STAFF[1],
      ),
    ).toEqual({ kind: "scouting" });
  });

  test("a resumed draft switches it off: its answers were given for its own subject", async () => {
    expect(
      await rosterSubjectFor(
        "team-a",
        { ...LINK, draft: draft({ subject: subjectOf(AVERY) }) },
        STAFF[1],
      ),
    ).toEqual(subjectOf(AVERY));
    // A draft with no answer resumes on the picker, not on Scouting.
    expect(
      await rosterSubjectFor(
        "team-a",
        { ...LINK, draft: draft({ subject: null }) },
        STAFF[1],
      ),
    ).toBeNull();
  });

  test("it never changes how the visit is classified: attach and refuse still win", () => {
    expect(classifyNewMatchVisit({ subject: "scouting" })).toEqual({
      kind: "create",
    });
    expect(
      classifyNewMatchVisit({
        subject: "scouting",
        videoFor: "m-1",
        mode: "add",
      }),
    ).toEqual({ kind: "attach", matchId: "m-1", mode: "add" });
    expect(classifyNewMatchVisit({ subject: "scouting", mode: "add" })).toEqual(
      { kind: "refuse" },
    );
    expect(
      classifyNewMatchVisit({
        subject: "scouting",
        videoFor: "m-1",
        player: "p-1",
      }),
    ).toEqual({ kind: "refuse" });
    // The page decides the visit, and `?match=`, before the subject is read.
    const page = readFileSync(
      resolve("src/app/dashboard/matches/new/page.tsx"),
      "utf8",
    );
    const seeded = page.indexOf("rosterSubjectFor(");
    expect(page.indexOf("classifyNewMatchVisit(params)")).toBeLessThan(seeded);
    expect(page.indexOf("if (match) {")).toBeLessThan(seeded);
  });

  test("the wizard opens on step 1 with Scouting chosen and seat one blank", async () => {
    const h = uploadWizardHarness({
      team: true,
      props: { initialSubject: { kind: "scouting" } },
    });
    await h.flush();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    // A link answers a question on step 1; it never skips the step.
    expect(h.current.step).toBe("provider");
    expect(h.current.formData.playerName).toBe("");
  });
});
