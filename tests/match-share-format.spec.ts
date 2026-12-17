import { expect, test } from "@playwright/test";

import {
  readShareToken,
  realTournamentName,
  sharedMatchPair,
  LINK_KEEPING_ROLES,
  sharedInsightViews,
  sharedMatchWinner,
  sharedVideoAllowed,
  shareScopeLabel,
  withFilmSharePreset,
  withPlaylistShare,
} from "@/lib/data/match-share-format";

/**
 * The public share page's two pure decisions (`match-share-format.ts`):
 *
 *  - who it may say won. The dashboard transform defaults `score.winner` to
 *    player2 when the score cannot say, which printed "Baek def. Moore" on
 *    the public header and link preview for an unscored or level match.
 *  - how it reads the token. `decodeURIComponent` throws on a malformed
 *    escape, which sent a truncated link to the error screen instead of
 *    "That link isn't valid".
 */

test("a score that does not settle it names no winner", () => {
  expect(sharedMatchWinner(null, undefined)).toBeNull();
  expect(sharedMatchWinner({ player1: [], player2: [] }, undefined)).toBeNull();
  // Level sets.
  expect(
    sharedMatchWinner({ player1: [6, 3], player2: [3, 6] }, undefined),
  ).toBeNull();
});

test("a decided score names its winner, a stored winner wins", () => {
  expect(sharedMatchWinner({ player1: [6, 6], player2: [3, 4] }, "Final")).toBe(
    "player1",
  );
  expect(
    sharedMatchWinner({ player1: [4, 6, 5], player2: [6, 4, 7] }, undefined),
  ).toBe("player2");
  // A retirement: the side that stopped leads on sets.
  expect(
    sharedMatchWinner(
      { player1: [6, 2], player2: [3, 1], winner: "player2" },
      "Retired",
    ),
  ).toBe("player2");
});

test("an unfinished match names no winner whatever the sets show", () => {
  expect(
    sharedMatchWinner({ player1: [6, 5], player2: [2, 3] }, "Unfinished"),
  ).toBeNull();
});

test("the pair reads winner first, or vs", () => {
  expect(sharedMatchPair("Moore", "Baek", "player1")).toBe("Moore def. Baek");
  expect(sharedMatchPair("Moore", "Baek", "player2")).toBe("Baek def. Moore");
  expect(sharedMatchPair("Moore", "Baek", null)).toBe("Moore vs Baek");
});

test("a malformed token reads as unknown instead of throwing", () => {
  expect(readShareToken("abc%E0%A4")).toBe("");
  expect(readShareToken("%")).toBe("");
  expect(readShareToken("abc_DEF-123")).toBe("abc_DEF-123");
  expect(readShareToken("a%2Db")).toBe("a-b");
});

test("the Unknown Event placeholder reads as no tournament", () => {
  expect(realTournamentName("Unknown Event")).toBeNull();
  expect(realTournamentName("  ")).toBeNull();
  expect(realTournamentName(null)).toBeNull();
  expect(realTournamentName(" Spring Invitational ")).toBe(
    "Spring Invitational",
  );
});

test("a link's scope is named the same way wherever it is printed", () => {
  expect(shareScopeLabel({ visualizations: false, video: false })).toBe(
    "Statistics only",
  );
  expect(shareScopeLabel({ visualizations: true, video: false })).toBe(
    "No video",
  );
  // The video is the fact worth the line, with or without the charts.
  for (const visualizations of [true, false])
    expect(shareScopeLabel({ visualizations, video: true })).toBe("With video");
});

test("the video stays on a link only while whoever added it may still share it", () => {
  const sharer = "11111111-2222-4333-8444-555555555555";
  const program = "99999999-2222-4333-8444-555555555555";
  const base = {
    sharerId: sharer,
    programId: program as string | null,
    sharerRole: null as string | null,
    sharerOnMatch: false,
    playersCanShareVideo: false,
    sharerIsAdmin: false,
    scouting: false,
  };

  // A personal match: its uploader or a seated player, and nobody else.
  expect(
    sharedVideoAllowed({ ...base, programId: null, sharerOnMatch: true }),
  ).toBe(true);
  expect(sharedVideoAllowed({ ...base, programId: null })).toBe(false);
  // A role means nothing without a program to hold it on.
  expect(
    sharedVideoAllowed({ ...base, programId: null, sharerRole: "owner" }),
  ).toBe(false);

  // A team match: staff always, in any of the three staff roles, seated or not.
  for (const sharerRole of ["owner", "coach", "staff"])
    expect(sharedVideoAllowed({ ...base, sharerRole })).toBe(true);

  // A player on the match, only while the program lets players share video —
  // so turning the setting off takes the video off the links players made.
  const player = { ...base, sharerRole: "player", sharerOnMatch: true };
  expect(sharedVideoAllowed({ ...player, playersCanShareVideo: true })).toBe(
    true,
  );
  expect(sharedVideoAllowed(player)).toBe(false);

  // The setting does not help someone who can no longer share the match at
  // all: a teammate with no seat on it, or a former member.
  expect(
    sharedVideoAllowed({
      ...base,
      sharerRole: "player",
      playersCanShareVideo: true,
    }),
  ).toBe(false);
  expect(sharedVideoAllowed({ ...base, playersCanShareVideo: true })).toBe(
    false,
  );
  // A coach who left the staff, with the setting off.
  expect(sharedVideoAllowed({ ...base, sharerOnMatch: true })).toBe(false);

  // A platform admin who uploaded the match for a program they never joined.
  expect(
    sharedVideoAllowed({ ...base, sharerOnMatch: true, sharerIsAdmin: true }),
  ).toBe(true);
  // The flag is not a pass to a match they have nothing to do with.
  expect(sharedVideoAllowed({ ...base, sharerIsAdmin: true })).toBe(false);
  expect(
    sharedVideoAllowed({ ...base, programId: null, sharerIsAdmin: true }),
  ).toBe(false);

  // A program's scouting film: its staff, and nobody on the strength of having
  // uploaded it. An admin or a coach who left the staff included.
  const film = { ...base, scouting: true, sharerOnMatch: true };
  for (const sharerRole of ["owner", "coach", "staff"])
    expect(sharedVideoAllowed({ ...film, sharerRole })).toBe(true);
  for (const sharerRole of ["player", null]) {
    expect(sharedVideoAllowed({ ...film, sharerRole })).toBe(false);
    expect(
      sharedVideoAllowed({
        ...film,
        sharerRole,
        sharerIsAdmin: true,
        playersCanShareVideo: true,
      }),
    ).toBe(false);
  }
  // With no program it is its creator's own.
  expect(sharedVideoAllowed({ ...film, programId: null })).toBe(true);

  // Nobody on record — the account is gone — can vouch for nothing.
  for (const programId of [null, program])
    expect(
      sharedVideoAllowed({
        ...base,
        sharerId: null,
        programId,
        sharerRole: "owner",
        sharerOnMatch: true,
        playersCanShareVideo: true,
      }),
    ).toBe(false);
});

test("an open playlist rides on the shared URL as ?pl=, the way the film preset does", () => {
  expect(withPlaylistShare("https://app.example/m/abc123", "pl-1")).toBe(
    "https://app.example/m/abc123?tab=film&pl=pl-1",
  );
  // Whatever the URL already carried — a film preset's point set — is kept.
  expect(
    withPlaylistShare(
      withFilmSharePreset("https://app.example/m/abc123#top", {
        filters: null,
        points: "3,7",
      }),
      "pl-1",
    ),
  ).toBe("https://app.example/m/abc123?tab=film&pn=3%2C7&pl=pl-1#top");
});

test("a held match has no link, and only staff links keep their own choices", () => {
  const both = { statistics: true, visualizations: true };
  const base = {
    held: false,
    matchProgramId: "team",
    playersSeeInsights: true,
    overrides: null,
    link: both,
  };
  // Held: no link at all, whoever made it.
  expect(
    sharedInsightViews({ ...base, held: true, sharerKeepsLink: true }),
  ).toBe(null);
  // Staff (or an admin) keep the link's own choices, even where players are
  // kept out.
  expect(
    sharedInsightViews({
      ...base,
      sharerKeepsLink: true,
      playersSeeInsights: false,
    }),
  ).toEqual(both);
  // Anyone else, a player or a former member: the team hides Statistics, so
  // the link drops it too.
  expect(
    sharedInsightViews({
      ...base,
      sharerKeepsLink: false,
      playersSeeInsights: false,
      overrides: { statistics: null, visualizations: true },
    }),
  ).toEqual({ statistics: false, visualizations: true });
  // This match alone hides Visualizations from players.
  expect(
    sharedInsightViews({
      ...base,
      sharerKeepsLink: false,
      overrides: { statistics: null, visualizations: false },
    }),
  ).toEqual({ statistics: true, visualizations: false });
  // Never more than the link itself asked for.
  expect(
    sharedInsightViews({
      ...base,
      sharerKeepsLink: false,
      link: { statistics: false, visualizations: false },
    }),
  ).toEqual({ statistics: false, visualizations: false });
  // A personal match has no team to say otherwise.
  expect(
    sharedInsightViews({
      ...base,
      matchProgramId: null,
      sharerKeepsLink: false,
      playersSeeInsights: false,
    }),
  ).toEqual(both);
  // Only owners, coaches and staff keep their links' choices by role.
  expect([...LINK_KEEPING_ROLES].sort()).toEqual(["coach", "owner", "staff"]);
});
