import { expect, test } from "@playwright/test";

import type { MatchPoint } from "@/lib/data/match-points-server";
import {
  buildPlayerInsightPrompt,
  buildSeasonEvidence,
  resolvePlayerInsight,
  seasonFigures,
  seasonInsightSignature,
} from "@/lib/data/player-insight";
import { seasonInsightVoice } from "@/lib/data/insight-voice";
import {
  foldSeasonRows,
  foldSeasonTallies,
  type SeasonMatch,
} from "@/lib/data/player-season";
import {
  countedSides,
  type DbPlayerMatchRow,
  type PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import type { H2HStats } from "@/components/dashboard/matches/match-detail/head-to-head-rows";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The season Advantage Intelligence claim on the team player profile
 * (`lib/data/player-insight.ts` and `/api/player-insight`). Pure and offline:
 * the fold is the real one over a two-match fixture, and the route is loaded
 * through `createLoader()` with the workspace, roster, season loader,
 * Supabase and LLM seams as recording fakes.
 *
 * What is pinned, in order: the evidence line is composed from the season
 * fold's own pooled rates and drops a clause the season has no figure for;
 * the cache signature follows the analyzed matches and their figures; the
 * prompt states every row with a figure under the player's name, leaves out
 * the rows with none, lists the citable figures by key, and carries the voice
 * rules — a claim of one sentence, eight words, no digits, third person, and
 * a two-sentence description that cites figures only by key. The resolver
 * fills keys from the fold and drops a description that types a digit or
 * cites a key nobody listed. Then the route: every refusal is JSON
 * through `errorResponse()` and reaches neither the roster nor the model; a
 * body's program id is refused by name, never read; the roster is read for
 * the WORKSPACE's program; nothing analyzed is a 204; the body is the
 * adapter's answer resolved over the season's figures, and the season is
 * loaded with no ball-paths file and no service-role client.
 */

/* ── Fixture: two analyzed matches, the player in each seat once ────────── */

function point(id: string, wonByPlayer1: boolean): MatchPoint {
  return {
    id,
    pointNumber: 1,
    setNumber: 1,
    gameNumber: 1,
    setScore: "0-0",
    gameScore: "0-0",
    pointScore: "0-0",
    resultType: "Forehand Winner",
    eventType: "",
    description: "",
    player: wonByPlayer1 ? "player1" : "player2",
    wonByPlayer1,
    serverIsPlayer1: true,
    isBreakPoint: false,
    isSetPoint: false,
    isMatchPoint: false,
    rallyLength: 0,
    duration: null,
    videoTime: 10,
    saved: false,
    savedBy: [],
    shots: [],
    secondShotResult: null,
  };
}

function match(o: {
  id: string;
  date: string;
  opponent: string;
  isPlayer1: boolean;
  points: MatchPoint[];
  you: Partial<H2HStats>;
  opp: Partial<H2HStats>;
}): SeasonMatch {
  return {
    matchId: o.id,
    date: o.date,
    opponent: o.opponent,
    points: o.points,
    isPlayer1: o.isPlayer1,
    isDerived: false,
    errorSplitJudged: false,
    lobKeys: null,
    youStats: { fractions: {}, ...o.you },
    oppStats: { fractions: {}, ...o.opp },
  };
}

/** Seat 1 v Smith: 2 of 3 points, 40/80 published, first serve 30/50. */
const MATCH_A = match({
  id: "m-a",
  date: "2026-02-01",
  opponent: "Smith",
  isPlayer1: true,
  points: [point("a1", true), point("a2", true), point("a3", false)],
  you: {
    aces: 3,
    totalPointsWon: 40,
    totalPoints: 80,
    fractions: { firstServeInPct: { made: 30, attempts: 50 } },
  },
  opp: {
    aces: 1,
    totalPointsWon: 40,
    totalPoints: 80,
    fractions: { firstServeInPct: { made: 29, attempts: 50 } },
  },
});

/** Seat 2 v Jones: 1 of 4 points, 50/90 published, first serve 35/60. */
const MATCH_B = match({
  id: "m-b",
  date: "2026-03-01",
  opponent: "Jones",
  isPlayer1: false,
  points: [
    point("b1", true),
    point("b2", true),
    point("b3", false),
    point("b4", true),
  ],
  you: {
    aces: 5,
    totalPointsWon: 50,
    totalPoints: 90,
    fractions: { firstServeInPct: { made: 35, attempts: 60 } },
  },
  opp: {
    aces: 2,
    totalPointsWon: 40,
    totalPoints: 90,
    fractions: { firstServeInPct: { made: 36, attempts: 60 } },
  },
});

function season(matches: SeasonMatch[], matchesPlayed = matches.length + 1) {
  return {
    analyzed: matches.length,
    matchesPlayed,
    opponentsCount: matches.length,
    groups: foldSeasonRows(matches),
    tallies: foldSeasonTallies(matches),
    perMatch: matches,
  };
}

const SEASON = season([MATCH_A, MATCH_B]);

/* ── Evidence ───────────────────────────────────────────────────────────── */

test.describe("buildSeasonEvidence", () => {
  test("the analyzed count, then pooled points won and first serve", () => {
    const evidence = buildSeasonEvidence(SEASON);
    expect(evidence).not.toBeNull();
    // 90/170 points and 65/110 first serves — pooled, not a mean of 50%/56%
    // and 60%/58%.
    expect(evidence!.text).toBe(
      "2 analyzed · points won 53% · first serve 59%",
    );
    expect(evidence!.parts.filter((p) => p.tabular).map((p) => p.text)).toEqual(
      ["2", "53%", "59%"],
    );
    expect(evidence!.parts.map((p) => p.text).join("")).toBe(evidence!.text);
  });

  test("null with nothing analyzed", () => {
    expect(buildSeasonEvidence(season([]))).toBeNull();
  });

  test("a row the season has no figure for drops its clause", () => {
    const noFirstServe = season([
      { ...MATCH_A, youStats: { ...MATCH_A.youStats, fractions: {} } },
      { ...MATCH_B, youStats: { ...MATCH_B.youStats, fractions: {} } },
    ]);
    expect(buildSeasonEvidence(noFirstServe)!.text).toBe(
      "2 analyzed · points won 53%",
    );
  });
});

/* ── Signature ──────────────────────────────────────────────────────────── */

test.describe("seasonInsightSignature", () => {
  test("stable for the same season, changed by a match or a figure", () => {
    const base = seasonInsightSignature(SEASON);
    expect(seasonInsightSignature(season([MATCH_A, MATCH_B]))).toBe(base);
    expect(base).toContain("m-a,m-b");
    expect(base).toContain("points won 53%");

    expect(seasonInsightSignature(season([MATCH_A]))).not.toBe(base);
    const rederived = season([
      MATCH_A,
      {
        ...MATCH_B,
        youStats: { ...MATCH_B.youStats!, totalPointsWon: 60 },
      },
    ]);
    expect(seasonInsightSignature(rederived)).not.toBe(base);
    expect(seasonInsightSignature(season([]))).toBe("0::");
  });
});

/* ── Prompt ─────────────────────────────────────────────────────────────── */

test.describe("buildPlayerInsightPrompt", () => {
  const prompt = buildPlayerInsightPrompt({
    name: "Maya Chen",
    firstName: "Maya",
    matchesPlayed: 3,
    analyzed: 2,
    groups: SEASON.groups,
    tallies: SEASON.tallies,
  });

  test("an opponent's card is written for the people about to play them", () => {
    const opponent = buildPlayerInsightPrompt({
      name: "Maya Chen",
      firstName: "Maya",
      matchesPlayed: 3,
      analyzed: 2,
      groups: SEASON.groups,
      tallies: SEASON.tallies,
      subject: "opponent",
    });
    expect(opponent).toContain("Maya is NOT on the reader's team");
    expect(opponent).toContain("what that means for playing against Maya");
    expect(opponent).not.toContain("training or match play");
    // Every other rule, figure and key is the roster player's.
    const rules = (text: string) => text.slice(text.indexOf("The rules below"));
    expect(rules(opponent)).toBe(rules(prompt));
    expect(prompt).not.toContain("NOT on the reader's team");
  });

  test("names the player and the sample", () => {
    expect(prompt).toContain("Player: Maya Chen");
    expect(prompt).toContain("Matches recorded: 3");
    expect(prompt).toContain(
      "Matches analyzed (every figure below comes from these): 2",
    );
    // Oldest first, each match's share from its own seat: 2 of 3 as player
    // one, 1 of 4 as player two.
    expect(prompt).toContain(
      "Points won per analyzed match (oldest → newest): 67% v Smith, 25% v Jones",
    );
  });

  test("Matches recorded and every tally leave practice out", () => {
    // A practice set against a teammate, analyzed like any match and lopsided
    // enough to move every figure if it were counted.
    const PRACTICE = match({
      id: "m-p",
      date: "2026-04-01",
      opponent: "Okafor",
      isPlayer1: false,
      points: [point("p1", false), point("p2", false), point("p3", false)],
      you: { aces: 20, totalPointsWon: 90, totalPoints: 100 },
      opp: { aces: 0, totalPointsWon: 10, totalPoints: 100 },
    });
    const analyzedById = new Map(
      [MATCH_A, MATCH_B, PRACTICE].map((m) => [m.matchId, m]),
    );
    const side = (
      id: string,
      match_type: string | null,
      isPlayer1 = true,
    ): PlayerMatchSide => ({
      match: { id, match_type } as DbPlayerMatchRow,
      isPlayer1,
    });
    // What `loadPlayerSeason` does with a player's sides before it counts or
    // folds anything (`countedSides`), then the prompt `/api/player-insight`
    // builds from the result. `tests/player-season-loader.spec.ts` runs the
    // same comparison through the loader's own reads.
    const promptOver = (sides: PlayerMatchSide[]) => {
      const counted = countedSides(sides);
      const folded = season(
        counted.flatMap((s) => analyzedById.get(s.match.id) ?? []),
        counted.length,
      );
      return buildPlayerInsightPrompt({
        name: "Maya Chen",
        firstName: "Maya",
        matchesPlayed: folded.matchesPlayed,
        analyzed: folded.analyzed,
        groups: folded.groups,
        tallies: folded.tallies,
      });
    };

    const recorded = [
      side("m-a", "Tournament"),
      side("m-b", "Dual Match", false),
      side("m-c", "Singles"),
    ];
    const withPractice = promptOver([
      ...recorded,
      side("m-p", "Practice", false),
      side("m-q", " practice "),
    ]);

    expect(withPractice).toBe(promptOver(recorded));
    expect(withPractice).toBe(prompt);
    expect(withPractice).toContain("Matches recorded: 3");
    expect(withPractice).toContain(
      "Matches analyzed (every figure below comes from these): 2",
    );
    expect(withPractice).not.toContain("Okafor");
    expect(withPractice).toContain("  - Aces: Maya 4.0, opponents 1.5");
  });

  test("states the rows with a figure under the player's name, counts per match and rates pooled", () => {
    expect(prompt).toContain("  - Aces: Maya 4.0, opponents 1.5 (per match)");
    expect(prompt).toContain("  - First serve in: Maya 59%, opponents 59%");
    expect(prompt).toContain("  - Total points won: Maya 53%, opponents 47%");
    // The group titles frame the rows.
    expect(prompt).toContain("\nServe\n");
    expect(prompt).toContain("\nPoints\n");
  });

  test("leaves out the rows with no figure on either side", () => {
    // No ball-paths file, so the lob rows are unknown; no published serve
    // fractions beyond first serve in, so those rows are dashes too.
    expect(prompt).not.toContain("Lob points won");
    expect(prompt).not.toContain("Passed the net player");
    expect(prompt).not.toContain("Break points saved");
    expect(prompt).not.toContain("Double faults");
  });

  test("does not call all-time figures a season", () => {
    // The fold covers every recorded match, not one academic season.
    expect(prompt).not.toContain("this season");
    expect(prompt).not.toContain("Maya's season");
    expect(prompt).not.toContain("Season figures");
    expect(prompt).toContain("Figures over every analyzed match on record");
    expect(prompt).toContain("never present them as a single season's");
  });

  test("carries the voice rules: one sentence, eight words, no digits, third person", () => {
    for (const rule of [
      "ONE sentence, at most 8 words",
      "falsifiable CLAIM",
      "NO digits, percentages, counts or ordinals",
      "About Maya, in the third person, present tense",
      "never a gendered pronoun",
      "No greeting, no markdown",
      "NO exclamation marks",
      "If the sample is thin",
      "LINE 2 — the description: exactly two sentences on the SAME subject",
      'write "{F3}", never the number beside it',
      "Return the two lines alone, separated by a single line break",
    ])
      expect(prompt, rule).toContain(rule);
    expect(prompt).toContain("deciding Maya's losses.");
  });

  test("lists every citable figure by key, the player's side before the opponents'", () => {
    expect(prompt).toContain("  {F1} Matches analyzed: 2");
    expect(prompt).toContain("{F2} Serve · Aces — Maya (per match): 4.0");
    expect(prompt).toContain(
      "{F3} Serve · Aces — their opponents' own figure (per match): 1.5",
    );
    expect(prompt).toContain("Points · Total points won — Maya: 53%");
  });
});

/* ── Prompt: the self subject ───────────────────────────────────────────── */

test.describe("buildPlayerInsightPrompt — the self subject", () => {
  // The name is handed in to prove it is never read: the route passes none.
  const self = buildPlayerInsightPrompt({
    name: "Maya Chen",
    firstName: "Maya",
    matchesPlayed: 3,
    analyzed: 2,
    groups: SEASON.groups,
    tallies: SEASON.tallies,
    subject: "self",
  });

  test("the voice is the one insight-voice.ts picks: player for self, observer otherwise", () => {
    expect(seasonInsightVoice("self")).toBe("player");
    expect(seasonInsightVoice("player")).toBe("observer");
    expect(seasonInsightVoice("opponent")).toBe("observer");
    expect(seasonInsightVoice()).toBe("observer");
  });

  test("instructs the second person, and never the third", () => {
    expect(self).toContain(
      'Spoken TO the reader, in the second person, present tense: "You…", "your".',
    );
    expect(self).toContain("Never a name");
    expect(self).toContain("never the third person about them");
    expect(self).toContain('Good: "Second serves are deciding your losses."');
    expect(self).toContain(
      "The page is read by that player and nobody else, and the card speaks to them directly.",
    );
    // The observer voice's rule is not in it.
    expect(self).not.toContain("in the third person, present tense");
    expect(self).not.toContain("coaching staff");
  });

  test("every row and figure label reads You, and the name is nowhere", () => {
    expect(self).not.toContain("Maya");
    expect(self).not.toContain("Chen");
    expect(self).toContain('Player: the reader, addressed as "you"');
    expect(self).toContain("  - Aces: You 4.0, opponents 1.5 (per match)");
    expect(self).toContain("  - First serve in: You 59%, opponents 59%");
    expect(self).toContain("  - Total points won: You 53%, opponents 47%");
    expect(self).toContain("{F2} Serve · Aces — You (per match): 4.0");
    expect(self).toContain(
      "{F3} Serve · Aces — your opponents' own figure (per match): 1.5",
    );
    expect(self).toContain("Points · Total points won — You: 53%");
    expect(self).not.toContain("their opponents' own figure");
  });

  test("keeps the sample, the keys and the product's rules", () => {
    expect(self).toContain("Matches recorded: 3");
    expect(self).toContain(
      "Points won per analyzed match (oldest → newest): 67% v Smith, 25% v Jones",
    );
    for (const rule of [
      "ONE sentence, at most 8 words",
      "falsifiable CLAIM",
      "NO digits, percentages, counts or ordinals",
      "No greeting, no markdown",
      "NO exclamation marks",
      "If the sample is thin",
      "LINE 2 — the description: exactly two sentences on the SAME subject",
      'write "{F3}", never the number beside it',
      "Return the two lines alone, separated by a single line break",
      "never present them as a single season's",
    ])
      expect(self, rule).toContain(rule);
    // The same keys in the same order as the observer voice, so one resolver
    // reads either answer.
    const you = seasonFigures(2, SEASON.groups, "", "player");
    const named = seasonFigures(2, SEASON.groups, "Maya");
    expect(you.map((f) => [f.key, f.display])).toEqual(
      named.map((f) => [f.key, f.display]),
    );
    expect(you.every((f) => !f.label.includes("Maya"))).toBe(true);
  });
});

/* ── Reading the answer ─────────────────────────────────────────────────── */

test.describe("resolvePlayerInsight", () => {
  const figures = seasonFigures(SEASON.analyzed, SEASON.groups, "Maya");
  const key = (label: string) => figures.find((f) => f.label === label)!.key;
  const won = key("Points · Total points won — Maya");
  const lost = key("Points · Total points won — their opponents' own figure");

  test("fills each key with the fold's display text, set tabular", () => {
    const insight = resolvePlayerInsight(
      `Maya wins the long exchanges.\nMaya takes {${won}} of points to the opponents' {${lost}}. Longer rallies favour building points from the baseline.`,
      figures,
    );
    expect(insight!.claim).toBe("Maya wins the long exchanges.");
    expect(insight!.description!.map((p) => p.text).join("")).toBe(
      "Maya takes 53% of points to the opponents' 47%. Longer rallies favour building points from the baseline.",
    );
    expect(
      insight!.description!.filter((p) => p.tabular).map((p) => p.text),
    ).toEqual(["53%", "47%"]);
  });

  test("drops a description that types a digit, cites an unknown key or cites none", () => {
    for (const description of [
      "Maya takes 53% of points. Keep rallies long.",
      "Maya takes {F999} of points. Keep rallies long.",
      "Maya takes most points. Keep rallies long.",
      `Maya takes {${won}} of points! Keep rallies long.`,
    ]) {
      const insight = resolvePlayerInsight(
        `Maya wins the long exchanges.\n${description}`,
        figures,
      );
      expect(insight, description).toEqual({
        claim: "Maya wins the long exchanges.",
        description: null,
      });
    }
  });

  test("a one-line answer splits at its first sentence", () => {
    const insight = resolvePlayerInsight(
      `Maya wins the long exchanges. Maya takes {${won}} of points to the opponents' {${lost}}. Longer rallies favour their baseline game.`,
      figures,
    );
    expect(insight!.claim).toBe("Maya wins the long exchanges.");
    expect(insight!.description!.map((p) => p.text).join("")).toBe(
      "Maya takes 53% of points to the opponents' 47%. Longer rallies favour their baseline game.",
    );
  });

  test("no claim when it is empty or types a figure; labels and quotes are stripped", () => {
    expect(resolvePlayerInsight("", figures)).toBeNull();
    expect(
      resolvePlayerInsight("Maya wins 53% of points.", figures),
    ).toBeNull();
    expect(resolvePlayerInsight(`Maya wins {${won}}.`, figures)).toBeNull();
    expect(
      resolvePlayerInsight('Claim: "Maya wins the long exchanges."', figures),
    ).toEqual({ claim: "Maya wins the long exchanges.", description: null });
  });
});

/* ── The route ──────────────────────────────────────────────────────────── */

const PROGRAM = "11111111-1111-4111-8111-111111111111";
const PLAYER = "7c1f2e3d-4b5a-4c6d-8e7f-9a0b1c2d3e4f";

const TEAM_WORKSPACE = {
  viewer: { id: "u-coach" },
  active: { kind: "team", id: PROGRAM, name: "Tech" },
  available: [],
};

const SIDES = {
  roster: {
    player_id: PLAYER,
    profile_id: PLAYER,
    user_id: null,
    display_name: "Maya Chen",
    email: null,
    role: "player",
    class_year: null,
    lineup_spot: 1,
    managed_by: "staff",
  },
  own: [{ match: { id: "m-a" }, isPlayer1: true }],
};

interface Calls {
  sides: unknown[][];
  season: {
    sides: unknown;
    deps: { loadBallPathsBody: (matchId: string) => Promise<unknown> };
  }[];
  llm: unknown[][];
  admin: number;
}

function newCalls(): Calls {
  return { sides: [], season: [], llm: [], admin: 0 };
}

function loadRoute(
  scenario: {
    workspace: unknown;
    sides?: unknown;
    season?: unknown;
    llm?: "stream" | "throw";
  },
  calls: Calls,
  extraStubs: Record<string, unknown> = {},
) {
  const refuseAdmin = () => {
    calls.admin += 1;
    throw new Error("the service-role client must not be built");
  };
  const loader = createLoader({
    stubs: {
      "@/lib/workspace/active-workspace-server": {
        getWorkspaceContext: async () => scenario.workspace,
      },
      "@/lib/data/player-profile-server": {
        getPlayerMatchSides: async (...args: unknown[]) => {
          calls.sides.push(args);
          return scenario.sides ?? null;
        },
      },
      "@/lib/data/player-season-server": {
        loadPlayerSeason: async (
          _client: unknown,
          sides: unknown,
          deps: Calls["season"][number]["deps"],
        ) => {
          calls.season.push({ sides, deps });
          return scenario.season;
        },
        // No points cache in a spec: every read goes to the loader stub.
        requestCaching: async () => null,
        requestPersonalCaching: async () => null,
      },
      "@/lib/supabase/server": { createClient: async () => ({}) },
      "@/lib/supabase/admin": {
        createAdminClient: refuseAdmin,
        lazyAdminClient: refuseAdmin,
      },
      "@/lib/llm/adapter": {
        createLLMObservabilityContext: (viewerId: string) => ({ viewerId }),
        getLLMStream: async (...args: unknown[]) => {
          calls.llm.push(args);
          if (scenario.llm === "throw") throw new Error("no provider");
          return (async function* () {
            yield "Second serves are ";
            yield "deciding Maya's losses.\nAcross {F1} ";
            yield "analyzed matches the second serve sits short. Second serves need more depth.";
          })();
        },
      },
      ...extraStubs,
    },
    globals: {
      Response,
      Request,
      Headers,
      ReadableStream,
      TextEncoder,
      TextDecoder,
      URL,
      AbortController,
    },
  });
  return (
    loader.load("src/app/api/player-insight/route.ts") as {
      POST: (request: Request) => Promise<Response>;
    }
  ).POST;
}

function post(
  body: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
) {
  return new Request("http://localhost/api/player-insight", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test.describe("/api/player-insight", () => {
  test("no session → 401 unauthenticated, no roster read, no model call", async () => {
    const calls = newCalls();
    const POST = loadRoute({ workspace: null }, calls);
    const res = await POST(post({ playerId: PLAYER }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: "Sign in to continue.",
      code: "unauthenticated",
    });
    expect(calls.sides).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("a personal workspace → 404 not_a_program", async () => {
    const calls = newCalls();
    const POST = loadRoute(
      {
        workspace: {
          viewer: { id: "u-1" },
          active: { kind: "personal", id: "u-1", name: "Me" },
        },
      },
      calls,
    );
    const res = await POST(post({ playerId: PLAYER }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_a_program" });
    expect(calls.sides).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("a bad body → 400 invalid_request before the roster is read", async () => {
    const calls = newCalls();
    const POST = loadRoute({ workspace: TEAM_WORKSPACE }, calls);

    const noId = await POST(post({}));
    expect(noId.status).toBe(400);
    expect(await noId.json()).toMatchObject({
      code: "invalid_request",
      detail: "player_id_type",
    });

    const notUuid = await POST(post({ playerId: "maya" }));
    expect(notUuid.status).toBe(400);
    expect(await notUuid.json()).toMatchObject({
      detail: "player_id_not_uuid",
    });

    // A program id in the body is refused by name, never read.
    const programId = await POST(
      post({
        playerId: PLAYER,
        programId: "22222222-2222-4222-8222-222222222222",
      }),
    );
    expect(programId.status).toBe(400);
    expect(await programId.json()).toMatchObject({
      detail: "unexpected_field:programId",
    });

    const notJson = await POST(
      post("playerId=" + PLAYER, { "content-type": "text/plain" }),
    );
    expect(notJson.status).toBe(400);

    expect(calls.sides).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("not on the active program's roster → 404 player_not_found; the roster is the workspace's", async () => {
    const calls = newCalls();
    const POST = loadRoute({ workspace: TEAM_WORKSPACE, sides: null }, calls);
    const res = await POST(post({ playerId: PLAYER.toUpperCase() }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      error: "This player is not on the roster.",
      code: "player_not_found",
    });
    // The program from the workspace cookie, the id lower-cased.
    expect(calls.sides).toEqual([[PROGRAM, PLAYER]]);
    expect(calls.season).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("nothing analyzed → 204, no model call", async () => {
    const calls = newCalls();
    const POST = loadRoute(
      { workspace: TEAM_WORKSPACE, sides: SIDES, season: season([], 1) },
      calls,
    );
    const res = await POST(post({ playerId: PLAYER }));
    expect(res.status).toBe(204);
    expect(calls.llm).toEqual([]);
  });

  test("an analyzed season → the claim and its description as JSON, figures filled in, with no file read and no service role", async () => {
    const calls = newCalls();
    const POST = loadRoute(
      { workspace: TEAM_WORKSPACE, sides: SIDES, season: SEASON },
      calls,
    );
    const res = await POST(post({ playerId: PLAYER }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body.claim).toBe("Second serves are deciding Maya's losses.");
    expect(body.description).toEqual([
      { text: "Across " },
      { text: "2", tabular: true },
      {
        text: " analyzed matches the second serve sits short. Second serves need more depth.",
      },
    ]);

    // The season was loaded over the roster's own matches, and its one
    // service-role dependency was answered with "no file" for every match.
    expect(calls.season).toHaveLength(1);
    // The roster's own matches, every one: this viewer is staff
    // (`sidesPlayersMaySee` hands a staff viewer the whole list).
    expect(calls.season[0].sides).toEqual(SIDES.own);
    await expect(
      calls.season[0].deps.loadBallPathsBody("m-a"),
    ).resolves.toEqual({ ok: true, value: null });
    expect(calls.admin).toBe(0);

    // One model call: the real prompt over the season, the viewer's trace,
    // the route's span.
    expect(calls.llm).toHaveLength(1);
    const [prompt, messages, context, options] = calls.llm[0] as [
      string,
      { role: string; content: string }[],
      unknown,
      unknown,
    ];
    expect(prompt).toContain("Player: Maya Chen");
    expect(prompt).toContain("  - Total points won: Maya 53%, opponents 47%");
    expect(prompt).toContain("NO digits");
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    expect(context).toEqual({ viewerId: "u-coach" });
    expect(options).toEqual({ span: "player.insight" });
  });

  test("the same season asked again → the claim as it was written, with no second model call", async () => {
    const calls = newCalls();
    const POST = loadRoute(
      { workspace: TEAM_WORKSPACE, sides: SIDES, season: SEASON },
      calls,
    );
    const first = await (await POST(post({ playerId: PLAYER }))).json();
    const again = await POST(post({ playerId: PLAYER }));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    // The season is read both times (its signature is the key); the model
    // is asked once.
    expect(calls.season).toHaveLength(2);
    expect(calls.llm).toHaveLength(1);
  });

  test("the adapter failing to open → 500 internal_error", async () => {
    const calls = newCalls();
    const POST = loadRoute(
      { workspace: TEAM_WORKSPACE, sides: SIDES, season: SEASON, llm: "throw" },
      calls,
    );
    const res = await POST(post({ playerId: PLAYER }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      code: "internal_error",
      detail: "stream_open",
    });
  });
});

/* ── The route: the self subject ────────────────────────────────────────── */

const PERSONAL_WORKSPACE = {
  viewer: { id: "u-me" },
  active: { kind: "personal", id: "u-me", name: "Me" },
  available: [],
};

/** What `readPersonalMatchSides` answers: the viewer's own matches and seats. */
const PERSONAL_SIDES = [{ match: { id: "m-a" }, isPlayer1: false }];

interface SelfCalls {
  ids: number;
  sides: unknown[][];
  season: {
    sides: unknown;
    deps: { loadBallPathsBody: (matchId: string) => Promise<unknown> };
  }[];
}

function loadSelfRoute(
  scenario: { workspace: unknown; season?: unknown },
  calls: Calls,
  self: SelfCalls,
) {
  return loadRoute(scenario, calls, {
    "@/lib/data/player-identity-server": {
      getMyPlayerIdsOrThrow: async () => {
        self.ids += 1;
        return ["u-me", "profile-me"];
      },
    },
    "@/lib/data/personal-season-server": {
      readPersonalMatchSides: async (_client: unknown, ...args: unknown[]) => {
        self.sides.push(args);
        return PERSONAL_SIDES;
      },
      loadPersonalSeason: async (
        _client: unknown,
        sides: unknown,
        deps: SelfCalls["season"][number]["deps"],
      ) => {
        self.season.push({ sides, deps });
        return scenario.season;
      },
    },
  });
}

test.describe("/api/player-insight — { self: true }", () => {
  test("a personal workspace → the viewer's own season, spoken to them, with no roster, no file read and no service role", async () => {
    const calls = newCalls();
    const self: SelfCalls = { ids: 0, sides: [], season: [] };
    const POST = loadSelfRoute(
      { workspace: PERSONAL_WORKSPACE, season: SEASON },
      calls,
      self,
    );
    const res = await POST(post({ self: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.claim).toBe("Second serves are deciding Maya's losses.");
    expect(body.description).toEqual([
      { text: "Across " },
      { text: "2", tabular: true },
      {
        text: " analyzed matches the second serve sits short. Second serves need more depth.",
      },
    ]);

    // T1's loader, for the session's viewer and their `my_player_ids()` — no
    // id came from the body, and no roster or team season was read.
    expect(self.ids).toBe(1);
    expect(self.sides).toEqual([["u-me", ["u-me", "profile-me"]]]);
    expect(self.season).toHaveLength(1);
    expect(self.season[0].sides).toBe(PERSONAL_SIDES);
    expect(calls.sides).toEqual([]);
    expect(calls.season).toEqual([]);
    // The route's NO_BALL_PATHS: "no file" for every match, no service role.
    await expect(self.season[0].deps.loadBallPathsBody("m-a")).resolves.toEqual(
      { ok: true, value: null },
    );
    expect(calls.admin).toBe(0);

    // One model call, with the player-voice prompt: second person, "You".
    expect(calls.llm).toHaveLength(1);
    const [prompt, , context] = calls.llm[0] as [string, unknown, unknown];
    expect(prompt).toContain("in the second person, present tense");
    expect(prompt).toContain("  - Total points won: You 53%, opponents 47%");
    expect(prompt).toContain("Points · Total points won — You: 53%");
    expect(prompt).not.toContain("in the third person");
    expect(prompt).not.toContain("Player: Maya");
    expect(context).toEqual({ viewerId: "u-me" });
  });

  test("a team workspace answers it too, from the personal season", async () => {
    const calls = newCalls();
    const self: SelfCalls = { ids: 0, sides: [], season: [] };
    const POST = loadSelfRoute(
      { workspace: TEAM_WORKSPACE, season: SEASON },
      calls,
      self,
    );
    const res = await POST(post({ self: true }));
    expect(res.status).toBe(200);
    expect(self.sides).toEqual([["u-coach", ["u-me", "profile-me"]]]);
    expect(calls.sides).toEqual([]);
    expect(calls.season).toEqual([]);
  });

  test("exclusive with playerId and opponentId, only ever true, and no id beside it", async () => {
    for (const workspace of [PERSONAL_WORKSPACE, TEAM_WORKSPACE]) {
      const calls = newCalls();
      const self: SelfCalls = { ids: 0, sides: [], season: [] };
      const POST = loadSelfRoute({ workspace, season: SEASON }, calls, self);

      for (const two of [
        { self: true, playerId: PLAYER },
        { self: true, opponentId: "abc-123" },
      ]) {
        const res = await POST(post(two));
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({
          code: "invalid_request",
          detail: "two_subjects",
        });
      }

      const notTrue = await POST(post({ self: false }));
      expect(notTrue.status).toBe(400);
      expect(await notTrue.json()).toMatchObject({
        code: "invalid_request",
        detail: "self_type",
      });

      // An id for the viewer is refused by name, never read.
      const withId = await POST(post({ self: true, viewerId: "u-other" }));
      expect(withId.status).toBe(400);
      expect(await withId.json()).toMatchObject({
        code: "invalid_request",
        detail: "unexpected_field:viewerId",
      });

      expect(self.sides).toEqual([]);
      expect(self.season).toEqual([]);
      expect(calls.sides).toEqual([]);
      expect(calls.llm).toEqual([]);
    }
  });

  test("no session → 401; nothing analyzed → 204; neither calls the model", async () => {
    const calls = newCalls();
    const self: SelfCalls = { ids: 0, sides: [], season: [] };
    const signedOut = loadSelfRoute({ workspace: null }, calls, self);
    const refused = await signedOut(post({ self: true }));
    expect(refused.status).toBe(401);
    expect(await refused.json()).toMatchObject({ code: "unauthenticated" });
    expect(self.sides).toEqual([]);

    const empty = loadSelfRoute(
      { workspace: PERSONAL_WORKSPACE, season: season([], 0) },
      calls,
      self,
    );
    expect((await empty(post({ self: true }))).status).toBe(204);
    expect(calls.llm).toEqual([]);
  });

  test("the other subjects are refused in a personal workspace as before, valid or not", async () => {
    const calls = newCalls();
    const self: SelfCalls = { ids: 0, sides: [], season: [] };
    const POST = loadSelfRoute(
      { workspace: PERSONAL_WORKSPACE, season: SEASON },
      calls,
      self,
    );
    for (const body of [{ playerId: PLAYER }, { playerId: "maya" }, {}]) {
      const res = await POST(post(body));
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({
        error: "Switch to a team workspace to read a player's season.",
        code: "not_a_program",
      });
    }
    expect(self.season).toEqual([]);
    expect(calls.llm).toEqual([]);
  });
});

test.describe("/api/player-insight — an opponent in a personal workspace", () => {
  const load = (calls: Calls, profile: unknown, asked: unknown[][]) =>
    loadRoute({ workspace: PERSONAL_WORKSPACE }, calls, {
      "@/lib/data/personal-opponent-profile-server": {
        getPersonalOpponentProfile: async (...args: unknown[]) => {
          asked.push(args);
          return profile;
        },
      },
      "@/lib/data/opponent-profile-server": {
        getOpponentProfile: async () => {
          throw new Error("no team list in a personal workspace");
        },
      },
      "@/lib/data/scouted-player-server": {
        loadSidesSeason: async () => SEASON,
      },
    });

  test("is resolved among the viewer's own matches, and written for one reader", async () => {
    const calls = newCalls();
    const asked: unknown[][] = [];
    const POST = load(
      calls,
      { name: "Maya Ortiz", firstName: "Maya", sides: [], opponentsCount: 1 },
      asked,
    );
    const res = await POST(post({ opponentId: "o-abc123" }));
    expect(res.status).toBe(200);
    expect(asked).toEqual([["u-me", "o-abc123"]]);
    const prompt = String((calls.llm[0] as unknown[])[0]);
    expect(prompt).toContain("The page is read by one player");
    expect(prompt).not.toContain("reader's team");
    expect(calls.admin).toBe(0);
  });

  test("nobody by that id is a 404, with no model call", async () => {
    const calls = newCalls();
    const res = await load(calls, null, [])(post({ opponentId: "o-nobody" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "player_not_found" });
    expect(calls.llm).toEqual([]);
  });
});

/* ── Prompt: the team subject ───────────────────────────────────────────── */

test.describe("buildPlayerInsightPrompt — the team subject", () => {
  const team = buildPlayerInsightPrompt({
    name: "Tech",
    firstName: "Tech",
    matchesPlayed: 3,
    analyzed: 2,
    groups: SEASON.groups,
    tallies: SEASON.tallies,
    subject: "team",
  });

  test("the voice is the observer one insight-voice.ts picks for a team", () => {
    expect(seasonInsightVoice("team")).toBe("observer");
  });

  test("is about the program by name, against opponents", () => {
    expect(team).toContain("Program: Tech");
    expect(team).toContain("The card is about the program as a whole, Tech");
    expect(team).toContain("  - Aces: Tech 4.0, opponents 1.5 (per match)");
    expect(team).toContain("  - First serve in: Tech 59%, opponents 59%");
    expect(team).toContain("  - Total points won: Tech 53%, opponents 47%");
    expect(team).toContain("{F2} Serve · Aces — Tech (per match): 4.0");
    expect(team).toContain("Points · Total points won — Tech: 53%");
    expect(team).toContain("their opponents' own figure");
    expect(team).toContain('the other side "opponents"');
    expect(team).toContain("About Tech, in the third person, present tense.");
    // A program, not a player, and no player's name.
    expect(team).not.toContain("Player:");
    expect(team).not.toContain("Maya");
  });

  test("says a count is per singles match and a rate pooled", () => {
    expect(team).toContain("Singles matches recorded: 3");
    expect(team).toContain(
      "Singles matches analyzed (every figure below comes from these): 2",
    );
    expect(team).toContain(
      "A count is the average per singles match, never a team total; a rate is pooled over every point of every analyzed match, whoever on the team played it.",
    );
    expect(team).toContain("not a dual meet");
    expect(team).toContain(
      'Cite a count figure as an average per singles match ("{F5} aces per match")',
    );
  });

  test('never addresses the reader as "you"', () => {
    // The one place the word appears is the rule that forbids it.
    const rule = 'no "you" or "your" anywhere';
    expect(team).toContain(`Never address the\n  reader: ${rule}`);
    expect(team.replace(rule, "")).not.toMatch(/\byou(r|rs)?\b/i);
    expect(team).not.toContain("in the second person");
    expect(team).not.toContain("the reader, addressed as");
  });

  test("keeps the keys and the product's rules", () => {
    for (const rule of [
      "The claim is ONE sentence, at most 8 words.",
      "NO digits, percentages, counts or ordinals",
      "NO exclamation marks.",
      "never present them as a single season's",
      "a claim\n  drawn from one or two matches must read as provisional",
    ]) {
      expect(team, rule).toContain(rule);
    }
    // The same keys, in the same order, as the observer figures.
    expect(team).toContain("{F1} Matches analyzed: 2");
  });
});

/* ── The route: the team subject ────────────────────────────────────────── */

/** What `readTeamMatchSides` answers: the team's counted sides, seat one. */
const TEAM_SIDES = [{ match: { id: "m-a" }, isPlayer1: true }];

function loadTeamRoute(
  scenario: { workspace: unknown; season?: unknown },
  calls: Calls,
  team: unknown[][],
) {
  return loadRoute(scenario, calls, {
    "@/lib/data/team-season-server": {
      readTeamMatchSides: async (_client: unknown, ...args: unknown[]) => {
        team.push(args);
        return { sides: TEAM_SIDES, rosterPlayers: 6 };
      },
      // The rule itself is `team-season-players-see.spec.ts`'s; here every
      // side is one this viewer may see.
      sidesPlayersMaySee: async (
        _client: unknown,
        _programId: unknown,
        _role: unknown,
        _view: unknown,
        sides: unknown,
      ) => sides,
    },
  });
}

test.describe("/api/player-insight — { team: true }", () => {
  test("a team workspace → the workspace program's season, about the program, with no file read and no service role", async () => {
    const calls = newCalls();
    const team: unknown[][] = [];
    const POST = loadTeamRoute(
      { workspace: TEAM_WORKSPACE, season: SEASON },
      calls,
      team,
    );
    const res = await POST(post({ team: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.description).toEqual([
      { text: "Across " },
      { text: "2", tabular: true },
      {
        text: " analyzed matches the second serve sits short. Second serves need more depth.",
      },
    ]);

    // T4's sides reader, for the WORKSPACE's program and nothing else — no
    // roster player was resolved.
    expect(team).toEqual([[PROGRAM]]);
    expect(calls.sides).toEqual([]);
    expect(calls.season).toHaveLength(1);
    expect(calls.season[0].sides).toBe(TEAM_SIDES);
    // The route's NO_BALL_PATHS: "no file" for every match, no service role.
    await expect(
      calls.season[0].deps.loadBallPathsBody("m-a"),
    ).resolves.toEqual({ ok: true, value: null });
    expect(calls.admin).toBe(0);

    // One model call, with the team prompt under the workspace's name.
    expect(calls.llm).toHaveLength(1);
    const [prompt, messages, context] = calls.llm[0] as [
      string,
      unknown,
      unknown,
    ];
    expect(prompt).toContain("Program: Tech");
    expect(prompt).toContain("  - Total points won: Tech 53%, opponents 47%");
    expect(prompt).not.toContain("in the second person");
    expect(messages).toEqual([
      { role: "user", content: "Generate this team's season insight." },
    ]);
    expect(context).toEqual({ viewerId: "u-coach" });
  });

  test("a personal workspace → 404 not_a_program, nothing read", async () => {
    const calls = newCalls();
    const team: unknown[][] = [];
    const POST = loadTeamRoute({ workspace: PERSONAL_WORKSPACE }, calls, team);
    const res = await POST(post({ team: true }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_a_program" });
    expect(team).toEqual([]);
    expect(calls.season).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("exclusive with every other subject, only ever true, and no program id beside it", async () => {
    const calls = newCalls();
    const team: unknown[][] = [];
    const POST = loadTeamRoute(
      { workspace: TEAM_WORKSPACE, season: SEASON },
      calls,
      team,
    );
    for (const body of [
      { team: true, playerId: PLAYER },
      { team: true, opponentId: "abc-123" },
      { team: true, self: true },
    ]) {
      const res = await POST(post(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({
        code: "invalid_request",
        detail: "two_subjects",
      });
    }
    const notTrue = await POST(post({ team: false }));
    expect(notTrue.status).toBe(400);
    expect(await notTrue.json()).toMatchObject({ detail: "team_type" });

    const withId = await POST(post({ team: true, programId: PROGRAM }));
    expect(withId.status).toBe(400);
    expect(await withId.json()).toMatchObject({
      detail: "unexpected_field:programId",
    });

    expect(team).toEqual([]);
    expect(calls.season).toEqual([]);
    expect(calls.llm).toEqual([]);
  });

  test("nothing analyzed → 204, no model call", async () => {
    const calls = newCalls();
    const POST = loadTeamRoute(
      { workspace: TEAM_WORKSPACE, season: { ...SEASON, analyzed: 0 } },
      calls,
      [],
    );
    expect((await POST(post({ team: true }))).status).toBe(204);
    expect(calls.llm).toEqual([]);
  });
});
