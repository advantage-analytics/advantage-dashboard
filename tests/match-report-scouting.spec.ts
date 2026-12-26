import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * T25 (plan G1) — the match report for a scouting match (design frame 3a),
 * offline.
 *
 * The `Match` every check reads comes from `loadMatchDetail` itself, run
 * against a fake Supabase client, so `isScouting`, `isUserPlayer1` and
 * `viewerIsYou` are the loader's own answer. The title, rail scoreboard and
 * facts line then render for real through `fixtures/vm-modules`, with the
 * providers they read stubbed with that `Match` — the shape of
 * `match-report-practice.spec.ts`.
 *
 * Three things a scouting report must do: say Scouting in the facts line under
 * its "Statistics" heading (and only a scouting report does), never call
 * either side "You" (nobody on a scouting match is the viewer, the uploader
 * included), and show the observer summary, picked by `insight-voice.ts`.
 */

const ROOT = process.cwd();
const DETAIL = "src/components/dashboard/matches/match-detail/";

const PROGRAM = "prog-1";
const COACH = "u-coach"; // the uploader: a coach of PROGRAM, in neither seat
const SCOUTED_A = "pp-scout-ortega"; // another program's players, both seats
const SCOUTED_B = "pp-scout-lindqvist";

type Row = Record<string, unknown>;

const PLAYER_SUMMARY =
  "You won 64% of first-serve points. Your forehand carried the second set.";
const OBSERVER_SUMMARY =
  "[PLAYER] won 64% of first-serve points against [OPPONENT]. [PLAYER]'s forehand carried the second set.";

const SCOUTING: Row = {
  id: "m-scout",
  program_id: PROGRAM,
  created_by: COACH,
  player1_id: SCOUTED_A,
  player2_id: SCOUTED_B,
  player1_name: "Lucia Ortega",
  player2_name: "Elin Lindqvist",
  tournament_name: "Fall Invitational",
  round: null,
  date: "2026-11-02T00:00:00+00:00",
  score: { player1: [6, 6], player2: [4, 3] },
  result: null,
  match_type: "Tournament",
  scouting: true,
  opponent_player_id: null,
  court_type: "Hard",
  event_entry_id: null,
  verified: false,
  verified_at: null,
  errors_judged_at: null,
  duration: 3_600_000,
  source_provider: "swingvision",
  player_hand: null,
  player_backhand: null,
  opponent_hand: null,
  opponent_backhand: null,
  key_moments: null,
  insights: {
    player1: { summary: PLAYER_SUMMARY, observer_summary: OBSERVER_SUMMARY },
  },
  program: null,
  opponent_program: null,
  player1_program: null,
};

/** The same film as an ordinary match: a roster player in seat one. */
const ORDINARY: Row = {
  ...SCOUTING,
  id: "m-ordinary",
  scouting: false,
  player1_id: "pp-own",
  player2_id: null,
};

/** A chainable stand-in for the Supabase query builder (the practice spec's). */
function fakeSupabase(row: Row, roster: { id: string; program_id: string }[]) {
  const tables: Record<string, Row[]> = {
    matches: [row],
    program_players: roster,
    users: [],
    program_event_entries: [],
  };
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      eq: (col: string, value: unknown) => {
        rows = rows.filter((r) => r[col] === value);
        return builder;
      },
      in: (col: string, values: unknown[]) => {
        rows = rows.filter((r) => values.includes(r[col]));
        return builder;
      },
      single: async () =>
        rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { code: "PGRST116" } },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: rows, error: null }),
    };
    return builder;
  };
  return {
    from,
    rpc: async () => ({ data: [], error: null }),
    storage: {
      from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }),
    },
  };
}

const serverLoader = createLoader({
  stubs: {
    "@/lib/supabase/server": { createClient: async () => null },
    "@/lib/supabase/admin": { createAdminClient: () => null },
    "@/lib/data/match-stats-server": {
      getMatchStatisticsFromSupabase: async () => null,
      getMatchKpiHistory: async () => null,
    },
    "@/lib/data/match-points-server": {
      getMatchPointsFromSupabase: async () => [],
    },
    "@/lib/data/player-identity-server": {
      getMyPlayerIds: async () => [],
      isMe: () => false,
    },
    "@/lib/data/teams-server": { PROGRAM_CRESTS_BUCKET: "crests" },
  },
});

const { loadMatchDetail } = serverLoader.load(
  "src/lib/data/match-detail-server.ts",
) as {
  loadMatchDetail: (
    supabase: unknown,
    matchId: string,
    options: Record<string, unknown>,
  ) => Promise<
    | (Record<string, unknown> & {
        match: Record<string, unknown>;
        insights: Record<string, unknown> | null;
      })
    | null
  >;
};

const ROSTER = [{ id: "pp-own", program_id: PROGRAM }];

async function load(row: Row, myPlayerIds: string[] = []) {
  const data = await loadMatchDetail(
    fakeSupabase(row, ROSTER),
    String(row.id),
    { myPlayerIds: async () => myPlayerIds, kpiHistory: false },
  );
  if (!data) throw new Error("fixture did not load");
  return data;
}

// ── Rendering, with everything the components do not draw stubbed ─────────

/** Modules loaded for real; every other `@/` import is a marker. */
const REAL = new Set([
  "@/lib/utils",
  "@/lib/data/match-utils",
  "@/lib/ui/score-format",
  "@/components/ui/state-pill",
  "@/components/ui/scouting-badge",
  "@/components/dashboard/matches/new-match-wizard/styles",
  "@/components/dashboard/matches/match-detail/rail-scoreboard",
  "@/components/dashboard/matches/match-detail/format-clock",
  "@/components/dashboard/matches/match-detail/set-scope",
  "@/components/dashboard/matches/match-detail/report-view",
  "@/components/dashboard/matches/match-detail/shots/player-chip-labels",
]);

function existsTsx(id: string) {
  return existsSync(resolve(ROOT, "src", `${id.slice(2)}.tsx`));
}

function realLoader() {
  return createLoader({
    stubs: { "@/components/dashboard/score-line": { TIEBREAK_STYLE: {} } },
  });
}

/** `getMatchSides`, real, over the loader's `Match`. */
function sidesOf(match: Record<string, unknown>) {
  const loader = createLoader({
    stubs: {
      "@/components/dashboard/matches/match-data-provider": {
        useMatchData: () => ({ match }),
      },
    },
  });
  const { getMatchSides } = loader.load(DETAIL + "use-match-sides.ts") as {
    getMatchSides: (m: unknown) => {
      you: { name: string; isPlayer1: boolean };
      opp: { name: string; isPlayer1: boolean };
      sets: unknown[];
      pick: <T>(a: T, b: T) => T;
    };
  };
  return getMatchSides(match);
}

function render(
  file: string,
  exportName: string,
  match: Record<string, unknown>,
) {
  const real = realLoader();
  const sides = sidesOf(match);
  const stubs: Record<string, unknown> = {
    "@/components/dashboard/matches/match-data-provider": {
      useMatchData: () => ({
        match,
        points: [{ id: "pt" }, { id: "pt2" }],
        statsResult: null,
      }),
    },
    "@/components/dashboard/matches/match-detail/use-match-sides": {
      useMatchSides: () => sides,
    },
    "@/components/dashboard/matches/match-detail/match-report-context": {
      useMatchReport: () => ({
        state: { view: "statistics" },
        meta: {
          statsPublished: true,
          isDerived: true,
          savedViews: [],
          readOnly: false,
        },
      }),
    },
    "@/components/dashboard/matches/match-detail/film-head-context": {
      useFilmHead: () => null,
    },
    "next/image": marker("Image"),
    "next/link": marker("Link"),
  };
  const loader = createLoader({
    markUnknown: true,
    stubs: new Proxy(stubs, {
      has: (target, id) =>
        id in target ||
        String(id).startsWith("@/") ||
        String(id).startsWith("."),
      get: (target, id) => {
        if (id in target) return target[id as string];
        const name = String(id);
        if (REAL.has(name))
          return real.load(
            `src/${name.slice(2)}${existsTsx(name) ? ".tsx" : ".ts"}`,
          );
        return new Proxy({}, { get: (_, n) => marker(String(n)) });
      },
    }),
  });
  const exports = loader.load(file) as Record<
    string,
    React.ComponentType<Record<string, unknown>>
  >;
  return renderToStaticMarkup(React.createElement(exports[exportName]));
}

/** Any text node, or attribute value, that is exactly "You". */
const SAYS_YOU = />\s*You\s*<|"You"/;

// ── The loader ─────────────────────────────────────────────────────────────

test.describe("getMatchDetailData on a scouting match", () => {
  test("isScouting, seat one on top, and nobody is 'you' — the uploader included", async () => {
    const data = await load(SCOUTING, [COACH]);
    expect(data.match.isScouting).toBe(true);
    expect(data.match.isUserPlayer1).toBe(true);
    expect(data.match.viewerIsYou).toBe(false);
  });

  test("not even a viewer whose own id sits in a seat", async () => {
    const data = await load(SCOUTING, [SCOUTED_A]);
    expect(data.match.viewerIsYou).toBe(false);
  });

  test("an ordinary match is not scouting", async () => {
    const data = await load(ORDINARY, ["pp-own"]);
    expect(data.match.isScouting).toBe(false);
    expect(data.match.viewerIsYou).toBe(true);
  });
});

// ── The page ───────────────────────────────────────────────────────────────

test.describe("scouting match report", () => {
  let match: Record<string, unknown>;
  let insights: Record<string, unknown> | null;
  test.beforeAll(async () => {
    const data = await load(SCOUTING, [COACH]);
    match = data.match;
    insights = data.insights;
  });

  test("title: 'Statistics' alone, with Scouting in the facts line under it", () => {
    const html = render(
      DETAIL + "report-title-row.tsx",
      "MatchReportTitle",
      match,
    );
    expect(html).toMatch(/^<h1[^>]*>Statistics<\/h1>$/);
    const facts = (over: Record<string, unknown> = {}) =>
      render(DETAIL + "report-facts.tsx", "MatchReportFacts", {
        ...match,
        ...over,
      }).replace(/<[^>]+>/g, "|");
    expect(facts().match(/Scouting/g)).toHaveLength(1);
    expect(facts({ sourceProvider: "splitstep" })).not.toContain("Imported");
    // A file's numbers say so, after Scouting, unless a check says more.
    const file = { sourceProvider: "swing-vision" };
    expect(facts(file)).toMatch(/Scouting.*Imported/);
    const checked = facts({ ...file, cleanedBy: { you: true, name: null } });
    expect(checked).toContain("Scouting");
    expect(checked).not.toContain("Imported");
  });

  test("rail scoreboard and facts line: both players by name, never 'You'", () => {
    const rail = render(
      DETAIL + "report-scoreboard.tsx",
      "MatchReportScoreboard",
      match,
    );
    expect(rail).toContain("Lucia Ortega");
    expect(rail).toContain("Elin Lindqvist");
    expect(rail).not.toMatch(SAYS_YOU);
    // Frame 3a: the rail is untouched — no badge of its own.
    expect(rail).not.toContain("Scouting");

    const facts = render(
      DETAIL + "report-facts.tsx",
      "MatchReportFacts",
      match,
    );
    expect(facts).not.toMatch(SAYS_YOU);
  });

  test("Visualizations player switch: surnames on both chips, never 'You'", () => {
    const { matchPlayerChipLabels } = realLoader().load(
      DETAIL + "shots/player-chip-labels.ts",
    ) as {
      matchPlayerChipLabels: (
        you: string,
        opp: string,
        viewerIsYou: boolean,
      ) => { you: string; opponent: string };
    };
    const sides = sidesOf(match);
    // What `useMatchPlayerChipLabels` hands the chips.
    const labels = matchPlayerChipLabels(
      sides.you.name,
      sides.opp.name,
      match.viewerIsYou === true,
    );
    expect(labels).toEqual({ you: "Ortega", opponent: "Lindqvist" });
  });

  test("insight card: the observer summary, through insight-voice.ts", () => {
    const { insightSummaryFor } = realLoader().load(
      "src/lib/data/insight-voice.ts",
    ) as {
      insightSummaryFor: (
        insight: unknown,
        voice: "player" | "observer",
        names: { you: string; opp: string },
      ) => string | null;
    };
    const sides = sidesOf(match);
    // The page's own selection, line for line (pinned below).
    const summary = insightSummaryFor(
      sides.pick(
        (insights as Record<string, unknown> | null)?.player1,
        (insights as Record<string, unknown> | null)?.player2,
      ),
      match.viewerIsYou ? "player" : "observer",
      { you: sides.you.name, opp: sides.opp.name },
    );
    expect(summary).toBe(
      "Ortega won 64% of first-serve points against Lindqvist. Ortega's forehand carried the second set.",
    );
    expect(summary).not.toMatch(/\bYou\b|\bYour\b/);
  });

  test("page.tsx picks the summary's voice through insightSummaryFor on viewerIsYou", () => {
    const page = readFileSync(
      resolve(ROOT, "src/app/dashboard/matches/(detail)/[matchId]/page.tsx"),
      "utf8",
    );
    expect(page).toContain(
      'import { insightSummaryFor } from "@/lib/data/insight-voice";',
    );
    expect(page).toMatch(
      /insightSummaryFor\(\s*userInsights,\s*match\.viewerIsYou \? "player" : "observer",/,
    );
    expect(page).toContain("<MatchReportTitle />");
  });
});

test.describe("ordinary match report", () => {
  test("an ordinary match says Scouting nowhere", async () => {
    const { match } = await load(ORDINARY, ["pp-own"]);
    const html = render(
      DETAIL + "report-title-row.tsx",
      "MatchReportTitle",
      match,
    );
    expect(html).toMatch(/^<h1[^>]*>Statistics<\/h1>$/);
    expect(html).not.toContain("Scouting");
    expect(
      render(DETAIL + "report-facts.tsx", "MatchReportFacts", match),
    ).not.toContain("Scouting");
  });
});
