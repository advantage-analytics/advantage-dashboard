import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import ts from "typescript";

import { summarize } from "@/lib/data/home-feed-server";
import type { DisplayMatch } from "@/lib/data/matches-list-types";
import type { MatchAnalysis } from "@/lib/data/match-analysis";
import * as opponents from "@/lib/data/opponents-server";
import * as person from "@/lib/data/person-name";
import * as roster from "@/lib/data/roster-ids";
import { rosterMatchIds } from "@/lib/data/roster-ids";
import { anySentMatch } from "@/lib/data/setup-progress-server";
import {
  teamSeasonCounts,
  type DbSeasonMatch,
} from "@/lib/data/team-home-server";
import * as attach from "@/lib/schedule/attach-line-state";
import * as entry from "@/lib/schedule/entry-state";
import * as lookup from "@/lib/wizard/lookup-scope-server";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * T10 — a scouting match moves none of the counts the record swap (T9) did
 * not reach: the personal Home's last five, Team Home's title row and setup
 * receipt, the upload wizard's two lookups, and the tray's team setup step.
 *
 * A scouting match is staff film of two opponents, with no seat of ours. Every
 * assertion compares a reader's output with and without a scouting row added,
 * so a scouting row that leaks into a figure fails here rather than quietly
 * moving a number on screen.
 */

// ── Home feed: lastFive ──────────────────────────────────────────────────────

function displayMatch(
  id: string,
  winner: "player1" | "player2",
  extra: Partial<DisplayMatch> = {},
): DisplayMatch {
  return {
    id,
    tournamentName: null,
    date: "November 20, 2026",
    matchType: "Tournament",
    verificationPending: false,
    player1: { name: "Ana Ace" },
    player2: { name: "Opponent" },
    score: {
      sets: [
        { player1: winner === "player1" ? 6 : 3, player2: 4 },
        { player1: winner === "player1" ? 6 : 2, player2: 3 },
      ],
      winner,
    },
    ...extra,
  };
}

test("Home's lastFive is unchanged by a scouting row", () => {
  // Newest first, as the feed hands them over.
  const own = [
    displayMatch("m1", "player1"),
    displayMatch("m2", "player2"),
    displayMatch("m3", "player1"),
    displayMatch("m4", "player1"),
    displayMatch("m5", "player2"),
    displayMatch("m6", "player1"),
  ];
  // Two newest scouting rows, both "won" by seat one: leaked, they would push
  // m4 and m5 out of the window and add two wins.
  const scouting = [
    displayMatch("s1", "player1", { scouting: true }),
    displayMatch("s2", "player1", { scouting: true }),
  ];

  const without = summarize(own).lastFive;
  const withScouting = summarize([...scouting, ...own]).lastFive;

  expect(without).toEqual({ wins: 3, losses: 2, played: 5 });
  expect(withScouting).toEqual(without);
});

test("Home's analyzing, analyzed and match counts leave scouting film out", () => {
  const analysis = (status: string) =>
    ({ analysis: { status } }) as unknown as Partial<DisplayMatch>;
  const own = [
    displayMatch("m1", "player1", analysis("completed")),
    displayMatch("m2", "player2", analysis("processing")),
    displayMatch("m3", "player1"),
  ];
  const scouting = [
    displayMatch("s1", "player1", { scouting: true, ...analysis("completed") }),
    displayMatch("s2", "player1", {
      scouting: true,
      ...analysis("processing"),
    }),
    displayMatch("s3", "player1", { scouting: true }),
  ];

  const without = summarize(own);
  expect(without).toMatchObject({ analyzing: 1, analyzed: 1, matchCount: 3 });
  expect(summarize([...scouting, ...own])).toEqual(without);

  // A team whose only matches are film has no match of its own: the title
  // reads its first-match line (`matchCount` 0) and prints no figure.
  expect(summarize(scouting)).toEqual({
    analyzing: 0,
    analyzed: 0,
    matchCount: 0,
    lastFive: { wins: 0, losses: 0, played: 0 },
  });
});

// ── Team Home: analysed, new results, matchCount, first report ───────────────

const ANA = "profile-ana";
const ROSTER_IDS = rosterMatchIds([{ player_id: ANA, user_id: null }]);
// A Friday, so "since Friday" starts today.
const TODAY = "2026-11-27";
const TIME_ZONE = "America/Los_Angeles";

function seasonRow(
  id: string,
  date: string,
  extra: Partial<DbSeasonMatch> = {},
): DbSeasonMatch {
  return {
    id,
    player1_name: "Ana Ace",
    player2_name: "Opponent",
    player1_id: ANA,
    player2_id: null,
    event_entry_id: null,
    score: { player1: [6, 6], player2: [3, 4] },
    date: `${date}T00:00:00+00:00`,
    source_provider: null,
    match_type: "Dual Match",
    scouting: false,
    ...extra,
  };
}

function job(updatedAt: string): MatchAnalysis {
  return { status: "completed", updatedAt } as MatchAnalysis;
}

test("Team Home's counts and first report are unchanged by a scouting row", () => {
  // Newest first, as the season read orders them.
  const own = [
    // Analysed last week: counted, but not a new result.
    seasonRow("video-own", "2026-11-14"),
    // An import reads as ready and lands on its match date.
    seasonRow("import-own", "2026-11-01", { source_provider: "swingvision" }),
    // A score typed in by hand: filed, never analysed.
    seasonRow("manual-own", "2026-10-25"),
  ];
  // The newest row of all, analysed today, with neither seat on the roster.
  // Leaked, it would add a match, an analysed match and a new result, and the
  // first-report receipt would name it.
  const scouting = [
    seasonRow("video-scouting", "2026-11-26", {
      scouting: true,
      player1_id: null,
      player1_name: "Scout One",
      player2_name: "Scout Two",
    }),
    seasonRow("import-scouting", "2026-11-27", {
      scouting: true,
      player1_id: null,
      source_provider: "swingvision",
    }),
  ];
  const jobs = new Map<string, MatchAnalysis>([
    ["video-own", job("2026-11-15T20:00:00Z")],
    ["video-scouting", job("2026-11-27T20:00:00Z")],
  ]);

  const without = teamSeasonCounts(own, jobs, ROSTER_IDS, TODAY, TIME_ZONE);
  const withScouting = teamSeasonCounts(
    [...scouting, ...own],
    jobs,
    ROSTER_IDS,
    TODAY,
    TIME_ZONE,
  );

  expect(without).toMatchObject({
    matchCount: 3,
    analyzedCount: 2,
    newResultsCount: 0,
    firstReport: { state: "done", id: "video-own" },
  });
  expect(withScouting).toEqual(without);
});

test("a program with only scouting film has no first report", () => {
  const scoutingOnly = [
    seasonRow("video-scouting", "2026-11-26", { scouting: true }),
  ];
  const jobs = new Map([["video-scouting", job("2026-11-27T20:00:00Z")]]);

  expect(
    teamSeasonCounts(scoutingOnly, jobs, ROSTER_IDS, TODAY, TIME_ZONE),
  ).toEqual(teamSeasonCounts([], jobs, ROSTER_IDS, TODAY, TIME_ZONE));
});

// ── Setup progress: the team "send a match" step ─────────────────────────────

test("setup progress does not count a scouting match as sent", () => {
  const jobs = new Map<string, MatchAnalysis>([
    ["video-scouting", job("2026-11-27T20:00:00Z")],
  ]);
  const own = [
    // A wizard draft / typed score: a row, but not a sent match.
    { id: "manual-own", source_provider: null, scouting: false },
  ];
  const scouting = [
    { id: "video-scouting", source_provider: null, scouting: true },
    { id: "import-scouting", source_provider: "swingvision", scouting: true },
  ];

  expect(anySentMatch(own, jobs)).toBe(false);
  expect(anySentMatch([...scouting, ...own], jobs)).toBe(
    anySentMatch(own, jobs),
  );

  // And a real sent match still counts beside scouting rows.
  const sentOwn = [{ id: "import-own", source_provider: "swingvision" }];
  expect(anySentMatch([...scouting, ...sentOwn], jobs)).toBe(
    anySentMatch(sentOwn, jobs),
  );
  expect(anySentMatch(sentOwn, jobs)).toBe(true);
});

// ── Upload wizard: opponentsPlayed, playerStyleFromMatches ───────────────────

type Row = Record<string, unknown>;

/**
 * The wizard's server actions, run against an in-memory `matches` table
 * through the dashboard scope of a team workspace. The fake query applies
 * `eq`, `is` and `not(…, "is", …)` the way PostgREST would — a `not is true`
 * keeps null and false — and ignores ordering, since the rows are written
 * newest first.
 */
function wizard(matches: Row[]) {
  function client() {
    return {
      auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
      rpc: () => Promise.resolve({ data: [], error: null }),
      from(table: string) {
        let data = table === "matches" ? [...matches] : [];
        let single = false;
        const q = {
          select: () => q,
          order: () => q,
          limit: () => q,
          or: () => q,
          ilike: () => q,
          eq(key: string, value: unknown) {
            data = data.filter((r) => r[key] === value);
            return q;
          },
          is(key: string, value: unknown) {
            data = data.filter((r) => (r[key] ?? null) === value);
            return q;
          },
          not(key: string, op: string, value: unknown) {
            if (op === "is")
              data = data.filter((r) => (r[key] ?? null) !== value);
            return q;
          },
          maybeSingle() {
            single = true;
            return q;
          },
          then(resolve: (value: unknown) => unknown) {
            return Promise.resolve({
              data: single ? (data[0] ?? null) : data,
              error: null,
            }).then(resolve);
          },
        };
        return q;
      },
    } as unknown as SupabaseClient;
  }
  const session = client();
  const workspace = {
    viewer: { id: "actor" },
    active: {
      kind: "team",
      id: "program",
      role: "owner",
      eventsPolicy: "staff",
    },
  } as WorkspaceContextValue;
  const deps = {
    createClient: async () => session,
    createAdminClient: () => session,
    getWorkspaceContext: async () => workspace,
    getAdminUploadContext: async () =>
      ({ ok: false, reason: "admin-required", message: "Denied" }) as const,
  } as unknown as NonNullable<
    Parameters<typeof lookup.resolveWizardLookupScope>[1]
  >;

  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const code = ts.transpileModule(
    readFileSync("src/lib/wizard/actions.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  runInNewContext(code, {
    exports,
    require(name: string) {
      if (name === "./lookup-scope-server")
        return {
          ...lookup,
          resolveWizardLookupScope: (scope: lookup.WizardLookupScope) =>
            lookup.resolveWizardLookupScope(scope, deps),
        };
      if (name === "@/lib/supabase/server")
        return { createClient: deps.createClient };
      if (name === "@/lib/data/person-name") return person;
      if (name === "@/lib/data/teams-server")
        return { crestUrl: async () => null };
      if (name === "@/lib/data/opponents-server") return opponents;
      if (name === "@/lib/data/roster-ids") return roster;
      if (name === "@/lib/schedule/attach-line-state") return attach;
      if (name === "@/lib/schedule/entry-state") return entry;
      return {};
    },
  });
  return exports;
}

const base = {
  program_id: "program",
  created_by: "actor",
  opponent_hand: null,
  opponent_backhand: null,
  opponent_player_id: null,
  opponent_school: null,
  opponent_program: null,
};

const OWN_MATCHES: Row[] = [
  {
    ...base,
    player1_id: ANA,
    player2_name: "Riley Rival",
    date: "2026-11-10",
    player_hand: "right",
    player_backhand: "two-handed",
    scouting: false,
  },
  {
    ...base,
    player1_id: ANA,
    player2_name: "Casey Club",
    date: "2026-10-01",
    player_hand: null,
    player_backhand: null,
    // Written before the column existed: reads as not scouting.
    scouting: null,
  },
];

// Newer than every match of ours. Leaked, its opponent would join the list
// (and add a meeting with Riley), and its seat-one style would become Ana's.
const SCOUTING_MATCHES: Row[] = [
  {
    ...base,
    player1_id: ANA,
    player2_name: "Scouted Stranger",
    date: "2026-11-20",
    player_hand: "left",
    player_backhand: "one-handed",
    scouting: true,
  },
  {
    ...base,
    player1_id: "someone-else",
    player2_name: "Riley Rival",
    date: "2026-11-19",
    player_hand: "left",
    player_backhand: "one-handed",
    scouting: true,
  },
];

test("the wizard's opponentsPlayed skips scouting matches", async () => {
  const without = await wizard(OWN_MATCHES).opponentsPlayed();
  const withScouting = await wizard([
    ...SCOUTING_MATCHES,
    ...OWN_MATCHES,
  ]).opponentsPlayed();

  expect(without).toMatchObject([
    { name: "Riley Rival", matches: 1, lastDate: "2026-11-10" },
    { name: "Casey Club", matches: 1 },
  ]);
  expect(withScouting).toEqual(without);
});

test("the wizard's playerStyleFromMatches skips scouting matches", async () => {
  const input = { playerId: ANA, playerName: "Ana Ace" };
  const without = await wizard(OWN_MATCHES).playerStyleFromMatches(input);
  const withScouting = await wizard([
    ...SCOUTING_MATCHES,
    ...OWN_MATCHES,
  ]).playerStyleFromMatches(input);

  expect(without).toEqual({ hand: "right", backhand: "two-handed" });
  expect(withScouting).toEqual(without);
});
