import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { parseMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/model";
import type { GenderedSquad } from "@/lib/data/squad";
import type { AskDatabase } from "@/lib/services/ask/ask";
import { renderAskSchemaBlock } from "@/lib/services/ask/prompts";
import { checkAskSql } from "@/lib/services/ask/sql-guard";
import {
  ASK_NEEDS_SESSION_MESSAGE,
  type McpCaller,
} from "@/lib/services/mcp/auth";
import * as rateLimit from "@/lib/services/mcp/rate-limit";
import type { AskMcpContext } from "@/lib/services/mcp/server";
import type {
  McpDirectoryProgram,
  McpMatchReport,
  McpOwnMatch,
  McpUserReads,
} from "@/lib/services/mcp/user-reads";
import { createLoader } from "./fixtures/vm-modules";
import { withEnv } from "./fixtures/with-env";

/**
 * Offline spec for `POST /api/mcp` (docs/ask-mcp-connector.md): the HTTP
 * ladder, the tools over JSON-RPC, and the service-role boundary.
 *
 * The route file is loaded through `createLoader` with only its edges
 * faked — token verification and the user's `.rpc()`
 * (`@/lib/supabase/bearer`), the service-role client's `.rpc()`
 * (`@/lib/supabase/admin` — anything else read off it throws), the provider
 * and PostHog (`@/lib/llm/adapter`), the two user-side table reads
 * (`@/lib/services/mcp/user-reads`) and the shared rate limiter. Everything
 * between them is the real code: the MCP SDK's transport and server,
 * `checkAskSql()`, `createAskDatabase()`, `askQuestion()` in mock mode, the
 * cache and the run record. No network, no Supabase, no provider.
 *
 * What is pinned: a missing token and a refused one are 401s carrying the
 * `WWW-Authenticate` the MCP spec wants, before anything is built; a good
 * token lists the ten tools; a query the guard refuses never reaches the
 * database; a query that runs goes to the service client with the TOKEN's
 * user as the viewer and nothing else; membership is checked before a
 * program's rows are read; the two limits refuse by name; `ask` runs the
 * whole question and spends nothing in mock mode; and a personal-access-
 * token caller is refused `ask` and nothing else.
 */

const ROUTE = "src/app/api/mcp/route.ts";
const SERVER = "src/lib/services/mcp/server.ts";
const URL_ = "http://localhost/api/mcp";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.good.token";

const USER_ID = "11111111-0000-4000-8000-000000000001";
const USAGE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const SAVED_ID = "cccccccc-0000-4000-8000-000000000003";
const ANSWER_ID = "00000000-0000-4000-8000-0000000000a1";
const MATCH_A = "3f1c2a9e-6b7d-4c1a-9e55-0a1b2c3d4e5f";
const MATCH_B = "8a7b6c5d-4e3f-4a2b-8c1d-9e8f7a6b5c4d";
const PROGRAM_ID = "eeeeeeee-0000-4000-8000-000000000005";
const OTHER_PROGRAM_ID = "ffffffff-0000-4000-8000-000000000006";

const LIMIT_ERROR = {
  code: "54000",
  message: "ask_limit_reached: 20 questions this month, resets on 2026-11-01",
};

/** The program's roster as `reads.roster()` answers it. */
const ROSTER = [
  { player_id: MATCH_B, name: "Sam Okafor", class_year: "Junior" },
  {
    player_id: "bbbb0000-0000-4000-8000-000000000002",
    name: "Samir Patel",
    class_year: null,
  },
  {
    player_id: "bbbb0000-0000-4000-8000-000000000003",
    name: "Lena Voss",
    class_year: "Senior",
  },
  {
    player_id: "bbbb0000-0000-4000-8000-000000000004",
    name: "Lena Vossberg",
    class_year: null,
  },
];

/** What `ask_run_query` answers: two matches in scope and one aggregate row. */
const QUERY_ANSWER = {
  matches: [
    {
      match_id: MATCH_A,
      opponent_name: "Anna Lee",
      played_on: "2026-09-14",
      i_won: true,
      score_text: "6-4 6-3",
    },
    {
      match_id: MATCH_B,
      opponent_name: "Bea Ortiz",
      played_on: "2026-08-02",
      i_won: false,
      score_text: "3-6 4-6",
    },
  ],
  rows: [{ matches: 2, wins: 1, losses: 1, second_serve_won_pct: 55.5 }],
};

/** What the `list_matches` query answers: the same two matches as rows. */
const LIST_ANSWER = {
  matches: QUERY_ANSWER.matches,
  rows: [
    {
      match_id: MATCH_A,
      played_on: "2026-09-14",
      opponent_name: "Anna Lee",
      opponent_school: "Harvard University",
      opponent_program_id: "aaaa0000-0000-4000-8000-000000000001",
      opponent_conference: "Ivy League (Ivy)",
      score_text: "6-4 6-3",
      i_won: true,
      source: "video",
      tournament: null,
      match_type: "Tournament",
      has_stats: true,
    },
    {
      match_id: MATCH_B,
      played_on: "2026-08-02",
      opponent_name: "Bea Ortiz",
      score_text: "3-6 4-6",
      i_won: false,
      source: "swingvision",
      tournament: "Fall Open",
      match_type: null,
      has_stats: true,
    },
  ],
};

/** A scouting match: seat one Zoe Park, seat two Bea Ortiz, neither the program's. */
const SCOUTED_MATCH = "5c0a7e00-0000-4000-8000-00000000005c";

/** What the scouting queries answer: one scouting match, as `ask.matches` names its two seats. */
const SCOUTING_LIST_ANSWER = {
  matches: [],
  rows: [
    {
      match_id: SCOUTED_MATCH,
      played_on: "2026-10-03",
      player_name: "Zoe Park",
      opponent_name: "Bea Ortiz",
      opponent_school: "Northfield",
      score_text: "6-2, 6-4",
      tournament: "Fall Invitational",
      has_stats: true,
    },
  ],
};

/** The scouting match's row as `get_match` reads it: no result, both seats named. */
const SCOUTED_ROW_ANSWER = {
  matches: [],
  rows: [
    {
      match_id: SCOUTED_MATCH,
      played_on: "2026-10-03",
      opponent_name: "Bea Ortiz",
      opponent_school: "Northfield",
      score_text: "6-2, 6-4",
      i_won: null,
      source: "video",
      tournament: "Fall Invitational",
      match_type: "Tournament",
      has_stats: true,
      scouting: true,
      player_name: "Zoe Park",
    },
  ],
};

/** `ask.scouting_stats` for the scouting match: one row per scouted player, in name order. */
const SCOUTING_STATS_ANSWER = {
  matches: [],
  rows: [
    { match_id: SCOUTED_MATCH, player_name: "Bea Ortiz", aces: 1 },
    { match_id: SCOUTED_MATCH, player_name: "Zoe Park", aces: 7 },
  ],
};

/** What `reads.matchReport()` answers: the caller sat in seat two, a summary per seat, one share link. */
const REPORT: McpMatchReport = {
  seat: "player2",
  viewerIsYou: true,
  insights: {
    player1: { summary: "Anna served big." },
    player2: { summary: "You returned deep.", strengths: [] },
  },
  keyMoments: [{ moment: "Set 2, 4-4", description: "Held from 0-30." }],
  shareToken: "tok_abc",
};

type Row = Record<string, unknown>;

const HARVARD_MENS = {
  id: "aaaa0000-0000-4000-8000-000000000001",
  school_name: "Harvard University",
  school_abbrev: null,
  team: "mens",
  division: "D1",
  conference: "Ivy League (Ivy)",
};
const HARVARD_WOMENS = {
  ...HARVARD_MENS,
  id: "aaaa0000-0000-4000-8000-000000000002",
  team: "womens",
};
const ANDERSON_ONE = {
  id: "aaaa0000-0000-4000-8000-000000000003",
  school_name: "Anderson University",
  school_abbrev: null,
  team: "mens",
  division: "D2",
  conference: "South Atlantic Conference (SAC)",
};
const ANDERSON_TWO = {
  ...ANDERSON_ONE,
  id: "aaaa0000-0000-4000-8000-000000000004",
  division: "D3",
  conference: "Heartland Collegiate Athletic Conference (HCAC)",
};
const DIRECTORY = [HARVARD_MENS, HARVARD_WOMENS, ANDERSON_ONE, ANDERSON_TWO];

/** What `reads.ownMatch()` answers: a hand-scored personal match, not on a line. */
const OWN_MATCH: McpOwnMatch = {
  id: MATCH_A,
  programId: null,
  score: { player1: [6, 6], player2: [4, 3] },
  format: { best_of: 3 },
  linked: false,
  analyzed: false,
  teamMatch: false,
  matchType: "Tournament",
  round: null,
};

/** What the `get_match` stats query answers: both sides of one match. */
const STATS_ANSWER = {
  matches: [QUERY_ANSWER.matches[0]],
  rows: [
    { match_id: MATCH_A, side: "me", aces: 5, first_serve_pct: 61.2 },
    { match_id: MATCH_A, side: "opponent", aces: 2, first_serve_pct: 55.0 },
  ],
};

/** The two Opponents reads, as `opponents-load.ts` shapes them, cut to what the tool restates. */
const OPPONENTS = {
  personal: {
    season: "2026–27",
    totals: { opponents: 1, matches: 2, won: 1, analyzed: 2, unnamed: 0 },
    opponents: [
      {
        key: "name:anna lee",
        opponentPlayerId: null,
        name: "Anna Lee",
        hand: "right",
        backhand: "two-handed",
        played: 2,
        analyzed: 2,
        wins: 1,
        losses: 1,
        playedThisSeason: 2,
        form: ["loss", "win"],
        lastMatch: {
          id: MATCH_A,
          date: "2026-09-14",
          won: true,
          sets: [{ player1: 6, player2: 4 }],
        },
        recent: [
          {
            id: MATCH_A,
            date: "2026-09-14",
            won: true,
            sets: [{ player1: 6, player2: 4 }],
            event: null,
            inSeason: true,
            values: { total_points_won_pct: 53 },
          },
        ],
        measures: [
          {
            key: "total_points_won_pct",
            label: "Points won",
            value: 53,
            trend: 2,
          },
        ],
      },
    ],
  },
  team: {
    season: "2026–27",
    totals: {
      opponents: 1,
      programs: 1,
      matches: 1,
      analyzed: 1,
      unattributed: 0,
    },
    opponents: [
      {
        key: "name:bea ortiz",
        opponentPlayerId: null,
        name: "Bea Ortiz",
        hand: null,
        backhand: null,
        played: 1,
        analyzed: 1,
        wins: 0,
        losses: 1,
        playedThisSeason: 1,
        form: ["loss"],
        lastMatch: { id: MATCH_B, date: "2026-08-02", won: false, sets: [] },
        recent: [],
        measures: [],
        program: {
          id: OTHER_PROGRAM_ID,
          schoolName: "Eastbrook",
          shortCode: null,
          crestUrl: null,
          conference: "Big West",
          division: "I",
        },
        school: null,
        matchIds: [MATCH_B],
        editableMatchIds: [],
        facedBy: [
          {
            playerId: "pp-1",
            name: "Cal Reyes",
            firstName: "Cal",
            photoUrl: null,
            wins: 0,
            losses: 1,
          },
        ],
      },
    ],
  },
};

// ── The faked edges ─────────────────────────────────────────────────────────

type RpcResult = {
  data: unknown;
  error: { code?: string; message: string } | null;
};

interface World {
  /** Which token `verifyBearerUser()` accepts; anything else is refused. */
  goodToken: string;
  configured: boolean;
  serviceKey: boolean;
  programs: { id: string; name: string }[];
  /** What `reads.matchReport()` answers for any match, or null for "not yours". */
  report: McpMatchReport | null;
  /** What `reads.ownMatch()` answers for MATCH_A; MATCH_B is never the caller's. */
  ownMatch: McpOwnMatch | null;
  /** The program directory the three directory reads answer from. */
  directory: McpDirectoryProgram[];
  /** What `reads.programSquad()` answers for any program. */
  squad: GenderedSquad | null;
  /** The one saved conversation `reads.conversation()` finds, if any. */
  conversation: { id: string; messages: [] } | null;
  /** What `reads.teamOpponents()` answers; `OPPONENTS.team` when unset. */
  teamOpponents?: unknown;
  rpc: Record<string, (args: unknown) => RpcResult>;
  limiter: rateLimit.RateLimiter;
  llm: () => Promise<AsyncIterable<string>>;
}

interface Calls {
  rpc: { fn: string; args: unknown; via: "user" | "service" }[];
  verify: string[];
  adminBuilt: number;
  reads: string[];
  llm: number;
  captured: { event: string; properties: Record<string, unknown> }[];
}

/** The service's reply to any SQL: the `list_matches` query gets rows shaped as the view, anything else the aggregate. */
function answerQuery(args: unknown): RpcResult {
  const { sql = "", scope_sql: scopeSql = "" } = args as {
    sql?: string;
    scope_sql?: string;
  };
  if (/ask\.matches where scouting$/.test(scopeSql)) {
    return { data: SCOUTING_LIST_ANSWER, error: null };
  }
  if (scopeSql.includes(SCOUTED_MATCH)) {
    return {
      data: /from ask\.scouting_stats s join scope/.test(sql)
        ? SCOUTING_STATS_ANSWER
        : SCOUTED_ROW_ANSWER,
      error: null,
    };
  }
  return {
    data: /from ask\.match_stats s join scope/.test(sql)
      ? STATS_ANSWER
      : /from ask\.matches m join scope/.test(sql)
        ? LIST_ANSWER
        : QUERY_ANSWER,
    error: null,
  };
}

function world(overrides: Partial<World> = {}): World {
  return {
    goodToken: TOKEN,
    configured: false,
    serviceKey: true,
    programs: [{ id: PROGRAM_ID, name: "Westbrook College" }],
    report: REPORT,
    ownMatch: OWN_MATCH,
    directory: DIRECTORY,
    squad: "mens",
    conversation: null,
    limiter: rateLimit.createRateLimiter(),
    rpc: {
      ask_mcp_count_call: () => ({ data: 1, error: null }),
      ask_run_query: answerQuery,
      ask_run_team_query: answerQuery,
      ask_reserve_question: () => ({
        data: { usage_id: USAGE_ID, used: 5, cap: 20, resets_on: "2026-11-01" },
        error: null,
      }),
      ask_release_question: () => ({ data: true, error: null }),
      ask_save_exchange_ids: () => ({
        data: { conversation_id: SAVED_ID, answer_id: ANSWER_ID },
        error: null,
      }),
      ask_quota: () => ({
        data: { used: 0, cap: 20, resets_on: "2026-11-01" },
        error: null,
      }),
      ask_record_run: () => ({ data: "run-1", error: null }),
      ask_data_version: () => ({ data: "v1", error: null }),
      ask_cache_get: () => ({ data: null, error: null }),
      ask_cache_put: () => ({ data: null, error: null }),
      ask_patch_match: () => ({ data: MATCH_A, error: null }),
      ask_seed_match_draft: (args) => ({
        data: (args as { p_id: string }).p_id,
        error: null,
      }),
    },
    llm: async () => {
      throw new Error("provider down");
    },
    ...overrides,
  };
}

/** `createMcpUserReads()` faked: every read is recorded, and answers what `state` says. */
function fakeReads(state: World, calls: Calls, userId: string): McpUserReads {
  return {
    program: async (id) => {
      calls.reads.push(`program:${id}:${userId}`);
      return state.programs.find((program) => program.id === id) ?? null;
    },
    programSquad: async () => state.squad,
    directoryProgram: async (id) =>
      state.directory.find((program) => program.id === id) ?? null,
    programsNamed: async (name, team) =>
      state.directory.filter(
        (program) =>
          program.school_name.toLowerCase() === name.toLowerCase() &&
          (team === null || program.team === team),
      ),
    searchPrograms: async ({ query, team, division, limit }) => {
      calls.reads.push(
        `search:${query}:${team ?? ""}:${division ?? ""}:${limit}`,
      );
      return state.directory.filter(
        (program) =>
          program.school_name.toLowerCase().includes(query.toLowerCase()) &&
          (!team || program.team === team),
      );
    },
    roster: async (programId) => {
      calls.reads.push(`roster:${programId}`);
      return ROSTER;
    },
    programs: async () => {
      calls.reads.push(`programs:${userId}`);
      return state.programs.map((program) => ({
        ...program,
        role: "player",
        team: "mens" as const,
        status: "active",
      }));
    },
    conversation: async (id) => {
      calls.reads.push(`conversation:${id}`);
      return state.conversation?.id === id ? state.conversation : null;
    },
    matchReport: async (id) => {
      calls.reads.push(`report:${id}`);
      return state.report;
    },
    ownMatch: async (id) => {
      calls.reads.push(`own:${id}`);
      return id === MATCH_A ? state.ownMatch : null;
    },
    personalOpponents: async () => {
      calls.reads.push(`opponents:${userId}`);
      return OPPONENTS.personal as never;
    },
    teamOpponents: async (programId) => {
      calls.reads.push(`opponents:${programId}`);
      return (state.teamOpponents ?? OPPONENTS.team) as never;
    },
  };
}

function fakes(state: World) {
  const calls: Calls = {
    rpc: [],
    verify: [],
    adminBuilt: 0,
    reads: [],
    llm: 0,
    captured: [],
  };
  const rpcVia =
    (via: "user" | "service") => async (fn: string, args: unknown) => {
      calls.rpc.push({ fn, args, via });
      const answer = state.rpc[fn];
      if (!answer) throw new Error(`unexpected rpc ${fn}`);
      return answer(args);
    };
  const userClient = {
    rpc: rpcVia("user"),
    from: () => {
      throw new Error("the user-side table reads are stubbed");
    },
  };
  const stubs: Record<string, unknown> = {
    "@/lib/supabase/bearer": {
      verifyBearerUser: async (token: string) => {
        calls.verify.push(token);
        return token === state.goodToken
          ? {
              client: userClient,
              user: { id: USER_ID, aud: "authenticated", email: "p@x.test" },
            }
          : null;
      },
      createBearerClient: () => {
        throw new Error(
          "the route verifies, it does not build a client itself",
        );
      },
    },
    "@/lib/supabase/admin": {
      createAdminClient: () => {
        if (!state.serviceKey) {
          throw new Error(
            "SUPABASE_SERVICE_ROLE_KEY environment variable is required for admin operations",
          );
        }
        calls.adminBuilt += 1;
        return new Proxy(
          { rpc: rpcVia("service") },
          {
            get(target, property) {
              if (property === "rpc") return target.rpc;
              throw new Error(
                `the service-role client is for rpc() only, not .${String(property)}`,
              );
            },
          },
        );
      },
      lazyAdminClient: () => {
        throw new Error("the route builds the service-role client eagerly");
      },
    },
    "@/lib/llm/adapter": {
      isLLMConfigured: () => state.configured,
      resolvedLLMModel: () => null,
      createLLMObservabilityContext: () => ({}),
      getLLMStream: async () => {
        calls.llm += 1;
        return state.llm();
      },
      getPostHogServerClient: () => ({
        capture: (event: {
          event: string;
          properties: Record<string, unknown>;
        }) => {
          calls.captured.push({
            event: event.event,
            properties: event.properties,
          });
        },
      }),
      flushPostHogAfterResponse: () => undefined,
    },
    "@/lib/services/mcp/user-reads": {
      createMcpUserReads: (_client: unknown, userId: string) =>
        fakeReads(state, calls, userId),
    },
    "@/lib/services/mcp/rate-limit": {
      ...rateLimit,
      sharedRateLimiter: () => state.limiter,
    },
  };
  const loader = createLoader({
    stubs,
    globals: {
      URL,
      URLSearchParams,
      Request,
      Response,
      Headers,
      ReadableStream,
      TextEncoder,
      TextDecoder,
      Error,
      AbortSignal,
    },
  });
  return { calls, loader, userClient };
}

function loadRoute(state: World) {
  const { calls, loader } = fakes(state);
  const route = loader.load(ROUTE) as {
    POST: (request: Request) => Promise<Response>;
    GET: () => Promise<Response>;
    DELETE: () => Promise<Response>;
    runtime: unknown;
    dynamic: unknown;
    maxDuration: unknown;
  };
  return { route, calls };
}

// ── JSON-RPC over HTTP ──────────────────────────────────────────────────────

function post(
  body: unknown,
  headers: Record<string, string | null> = {},
): Request {
  const merged: Record<string, string | null> = {
    // A real request always carries its host; the route reads its origin
    // from it (`originFromHeaders`) for the metadata URL in the 401.
    host: "localhost",
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    authorization: `Bearer ${TOKEN}`,
    "mcp-protocol-version": "2025-06-18",
    ...headers,
  };
  const sent = new Headers();
  for (const [name, value] of Object.entries(merged)) {
    if (value !== null) sent.set(name, value);
  }
  return new Request(URL_, {
    method: "POST",
    headers: sent,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

type ToolResult = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
};

async function rpcResult<T>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = (await response.json()) as
    { result?: T; error?: unknown } | { result?: T; error?: unknown }[];
  const message = Array.isArray(body) ? body[0] : body;
  expect(message.error).toBeUndefined();
  return message.result as T;
}

let nextId = 1;

async function callTool(
  route: { POST: (request: Request) => Promise<Response> },
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return rpcResult<ToolResult>(
    await route.POST(
      post({
        jsonrpc: "2.0",
        id: nextId++,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    ),
  );
}

async function listTools(route: {
  POST: (request: Request) => Promise<Response>;
}) {
  return rpcResult<{
    tools: {
      name: string;
      description?: string;
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
    }[];
  }>(
    await route.POST(
      post({ jsonrpc: "2.0", id: nextId++, method: "tools/list" }),
    ),
  );
}

function textOf(result: ToolResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

async function refused(response: Response) {
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as {
    error: string;
    code: string;
    detail?: unknown;
  };
}

/**
 * Run with `NEXT_PUBLIC_SITE_URL` and `NODE_ENV` cleared, so `mcpOrigin()`
 * falls back to the request's own origin (`http://localhost`) whatever CI or
 * `.env.local` configured.
 */
function withRequestOrigin<T>(fn: () => Promise<T>): Promise<T> {
  return withEnv(["NEXT_PUBLIC_SITE_URL", "NODE_ENV"], {}, fn);
}

const serviceCalls = (calls: Calls) =>
  calls.rpc.filter((call) => call.via === "service");
const userCalls = (calls: Calls) =>
  calls.rpc.filter((call) => call.via === "user");

// ── Segment config ──────────────────────────────────────────────────────────

test.describe("POST /api/mcp · the route file", () => {
  test("runs on node for a minute, never cached, and exports the three handlers", () => {
    const { route } = loadRoute(world());
    expect(route.runtime).toBe("nodejs");
    expect(route.dynamic).toBe("force-dynamic");
    expect(route.maxDuration).toBe(60);
    expect(Object.keys(route).sort()).toEqual([
      "DELETE",
      "GET",
      "POST",
      "dynamic",
      "maxDuration",
      "runtime",
    ]);
  });

  test("GET and DELETE are 405: stateless, so no stream and no session", async () => {
    const { route } = loadRoute(world());
    for (const response of [await route.GET(), await route.DELETE()]) {
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect((await refused(response)).code).toBe("method_not_allowed");
    }
  });
});

// ── The auth ladder ─────────────────────────────────────────────────────────

test.describe("POST /api/mcp · the auth ladder", () => {
  test("no token: 401 with the resource metadata in WWW-Authenticate, nothing verified, nothing built", async () => {
    const { route, calls } = loadRoute(world());
    const response = await withRequestOrigin(() =>
      route.POST(
        post(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          { authorization: null },
        ),
      ),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer realm="Advantage Ask", resource_metadata="http://localhost/.well-known/oauth-protected-resource/api/mcp"',
    );
    const body = await refused(response);
    expect(body.code).toBe("unauthenticated");
    expect(body.error).toBe("Sign in to use the Advantage connector.");
    expect(body.detail).toBe("no_token");
    expect(calls.verify).toEqual([]);
    expect(calls.adminBuilt).toBe(0);
    expect(calls.rpc).toEqual([]);
  });

  test("a Basic header is no token", async () => {
    const { route, calls } = loadRoute(world());
    const response = await route.POST(
      post(
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        { authorization: "Basic abc" },
      ),
    );
    expect(response.status).toBe(401);
    expect(calls.verify).toEqual([]);
  });

  test("a token Supabase Auth refuses: 401 naming invalid_token, and the database is never reached", async () => {
    const { route, calls } = loadRoute(world());
    const response = await withRequestOrigin(() =>
      route.POST(
        post(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          { authorization: "Bearer not.the.token" },
        ),
      ),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );
    expect(response.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost/.well-known/oauth-protected-resource/api/mcp"',
    );
    expect((await refused(response)).detail).toBe("invalid_token");
    expect(calls.verify).toEqual(["not.the.token"]);
    expect(calls.adminBuilt).toBe(0);
    expect(calls.rpc).toEqual([]);
  });

  test("a token not shaped like a JWT: 401 invalid_token, and Supabase Auth is never asked", async () => {
    for (const authorization of [
      "Bearer junk",
      "Bearer a.b",
      "Bearer a.b.c.d",
      "Bearer a+b.c/d.e",
      `Bearer ${"a".repeat(4000)}.${"b".repeat(4000)}.${"c".repeat(200)}`,
    ]) {
      const { route, calls } = loadRoute(world());
      const response = await route.POST(
        post(
          { jsonrpc: "2.0", id: 1, method: "tools/list" },
          { authorization },
        ),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        'error="invalid_token"',
      );
      expect((await refused(response)).detail).toBe("invalid_token");
      expect(calls.verify).toEqual([]);
      expect(calls.adminBuilt).toBe(0);
    }
  });

  test("the 401 names the configured site, not a Host header the caller set", async () => {
    await withEnv(
      ["NEXT_PUBLIC_SITE_URL"],
      { NEXT_PUBLIC_SITE_URL: "https://app.example.com/" },
      async () => {
        const { route } = loadRoute(world());
        const response = await route.POST(
          post(
            { jsonrpc: "2.0", id: 1, method: "tools/list" },
            {
              authorization: null,
              host: "evil.example",
              "x-forwarded-host": "evil.example",
            },
          ),
        );
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain(
          'resource_metadata="https://app.example.com/.well-known/oauth-protected-resource/api/mcp"',
        );
      },
    );
  });

  test("a good token with no service key: 500 before any tool runs", async () => {
    const { route, calls } = loadRoute(world({ serviceKey: false }));
    const response = await route.POST(
      post({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    );
    expect(response.status).toBe(500);
    expect((await refused(response)).code).toBe("internal_error");
    expect(calls.verify).toEqual([TOKEN]);
    expect(calls.rpc).toEqual([]);
  });

  test("a good token: initialize names the server, and the twelve tools are listed", async () => {
    const { route, calls } = loadRoute(world());
    const initialized = await rpcResult<{
      serverInfo: { name: string };
      instructions?: string;
    }>(
      await route.POST(
        post(
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "spec", version: "1" },
            },
          },
          { "mcp-protocol-version": null },
        ),
      ),
    );
    expect(initialized.serverInfo.name).toBe("advantage-ask");
    expect(initialized.instructions).toContain("describe_views");
    // Practice and scouting never count: the rule a connected client is
    // told up front.
    expect(initialized.instructions).toContain(
      "Practice and scouting never count: a match whose match_type is practice (any case or padding) and a scouting match (scouting: true, a program staff's film of two players from other teams) are left out of every record, win–loss count, head-to-head and season statistic.",
    );
    expect(initialized.instructions).toContain(
      "scouting film is read on its own (opponent_scouting's scouting block, get_match, ask.scouting_stats), never inside a record",
    );
    expect(initialized.instructions).toContain(
      "describe_views once to learn the six ask views",
    );

    const listed = await listTools(route);
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
      "ask",
      "describe_views",
      "find_points",
      "get_match",
      "list_matches",
      "list_workspaces",
      "open_visualization",
      "opponent_scouting",
      "prepare_video_upload",
      "run_query",
      "search_programs",
      "update_match",
    ]);
    // The three tools a record can be counted from each say practice is left
    // out of it; the rule adds no tool.
    expect(listed.tools).toHaveLength(12);
    const described = (name: string) =>
      listed.tools.find((tool) => tool.name === name)?.description ?? "";
    expect(described("list_matches")).toContain(
      "leave them out when counting a record or a win–loss from this list, unless the question is about practice",
    );
    expect(described("opponent_scouting")).toContain(
      "practice never counts toward a record, and neither does scouting film",
    );
    expect(described("list_matches")).toContain(
      "Leave scouting rows out of every count, always.",
    );
    expect(described("run_query")).toContain(
      "scope_sql leaves practice and scouting out (coalesce(lower(trim(match_type)), '') <> 'practice' and not scouting); practice comes back only when the question asks about practice",
    );
    // The Connectors Directory checks these against behaviour: `ask` saves the
    // exchange and spends a question, so it is a write like the match writes.
    const writes = listed.tools.filter(
      (tool) => tool.annotations?.readOnlyHint !== true,
    );
    expect(writes.map((tool) => tool.name).sort()).toEqual([
      "ask",
      "prepare_video_upload",
      "update_match",
    ]);
    for (const tool of writes) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
    }
    expect(calls.verify).toEqual([TOKEN, TOKEN]);
    // Listing is not a tool call: nothing counted, nothing queried.
    expect(calls.rpc).toEqual([]);
  });
});

// ── describe_views and list_matches ─────────────────────────────────────────

test.describe("POST /api/mcp · describe_views and list_matches", () => {
  test("describe_views answers the schema text with no hidden column, and counts the call as the user", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "describe_views");
    expect(result.isError).toBeUndefined();
    const described = textOf(result);
    expect(described).toContain("ask.point_plays");
    expect(described).toContain("side");
    expect(described).not.toContain("video_time");
    // The court positions are the MCP's alone, with how to read and bin them.
    expect(described).toContain(
      renderAskSchemaBlock("personal", { mcp: true }),
    );
    expect(described).toContain("# Court positions");
    expect(described).toContain("floor(s.landing_x / 2)");
    expect(calls.rpc).toEqual([
      { fn: "ask_mcp_count_call", args: undefined, via: "user" },
    ]);
    expect(calls.captured.map((c) => c.event)).toEqual(["mcp_tool_call"]);
    expect(calls.captured[0].properties).toMatchObject({
      tool: "describe_views",
      ok: true,
      error_code: null,
      auth: "session",
    });
  });

  test("list_matches reads ask.matches through the service client with the token's user as viewer", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "list_matches");
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      scope: string;
      count: number;
      matches: Record<string, unknown>[];
    };
    expect(structured.scope).toBe("personal");
    expect(structured.count).toBe(2);
    expect(structured.matches[0]).toEqual({
      match_id: MATCH_A,
      played_on: "2026-09-14",
      opponent: "Anna Lee",
      opponent_school: "Harvard University",
      opponent_program_id: HARVARD_MENS.id,
      opponent_conference: "Ivy League (Ivy)",
      score: "6-4 6-3",
      i_won: true,
      source: "video",
      tournament: null,
      match_type: "Tournament",
      has_stats: true,
      scouting: false,
    });
    expect(structured.matches[1].source).toBe("swingvision");

    const [query] = serviceCalls(calls);
    expect(query.fn).toBe("ask_run_query");
    expect(query.args).toMatchObject({
      p_viewer: USER_ID,
      scope_sql: "select match_id from ask.matches",
    });
    expect((query.args as { sql: string }).sql).toContain(
      "from ask.matches m join scope",
    );
    expect((query.args as { sql: string }).sql).not.toContain("player_name");
    expect(userCalls(calls).map((call) => call.fn)).toEqual([
      "ask_mcp_count_call",
    ]);
  });

  test("list_matches with a program the caller is in reads the team function with the program pinned", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "list_matches", {
      program_id: PROGRAM_ID,
    });
    expect(result.isError).toBeUndefined();
    expect(calls.reads).toEqual([`program:${PROGRAM_ID}:${USER_ID}`]);
    const [query] = serviceCalls(calls);
    expect(query.fn).toBe("ask_run_team_query");
    expect(query.args).toMatchObject({
      p_viewer: USER_ID,
      p_program_id: PROGRAM_ID,
    });
    expect((query.args as { sql: string }).sql).toContain("m.player_name");
  });

  test("list_matches marks a scouting match scouting: true, its two scouted players as player and opponent, with no result", async () => {
    const withFilm = {
      matches: LIST_ANSWER.matches,
      rows: [...LIST_ANSWER.rows, SCOUTED_ROW_ANSWER.rows[0]],
    };
    const { route, calls } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_run_team_query: () => ({ data: withFilm, error: null }),
        },
      }),
    );
    const result = await callTool(route, "list_matches", {
      program_id: PROGRAM_ID,
    });
    expect(result.isError).toBeUndefined();
    const { matches } = result.structuredContent as {
      matches: Record<string, unknown>[];
    };
    expect(matches.map((match) => match.scouting)).toEqual([
      false,
      false,
      true,
    ]);
    expect(matches[2]).toMatchObject({
      match_id: SCOUTED_MATCH,
      player: "Zoe Park",
      opponent: "Bea Ortiz",
      i_won: null,
      scouting: true,
    });
    expect((serviceCalls(calls)[0].args as { sql: string }).sql).toContain(
      "m.scouting",
    );
  });

  test("a program the caller is not in is refused before a row of it is read", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "list_matches", {
      program_id: OTHER_PROGRAM_ID,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^not_a_member: /);
    expect(serviceCalls(calls)).toEqual([]);
    expect(calls.captured[0].properties).toMatchObject({
      tool: "list_matches",
      ok: false,
      error_code: "not_a_member",
    });
  });
});

// ── list_workspaces, get_match and opponent_scouting ────────────────────────

test.describe("POST /api/mcp · list_workspaces", () => {
  test("names the personal workspace and every program with its role, as the user, and queries nothing", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "list_workspaces");
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      personal: { id: USER_ID, label: "Your own matches (no program_id)" },
      programs: [
        {
          program_id: PROGRAM_ID,
          name: "Westbrook College",
          team: "mens",
          role: "player",
          status: "active",
        },
      ],
    });
    expect(calls.reads).toEqual([`programs:${USER_ID}`]);
    expect(serviceCalls(calls)).toEqual([]);
  });
});

test.describe("POST /api/mcp · get_match", () => {
  test("reads the match row and both stat sides through the one-match scope, orients the insights to the caller's seat, and prints the links", async () => {
    const { route, calls } = loadRoute(world());
    const result = await withEnv(
      ["NEXT_PUBLIC_SITE_URL"],
      { NEXT_PUBLIC_SITE_URL: "https://app.example.test" },
      () => callTool(route, "get_match", { match_id: MATCH_A }),
    );
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.match).toMatchObject({
      match_id: MATCH_A,
      opponent: "Anna Lee",
      score: "6-4 6-3",
      i_won: true,
      has_stats: true,
    });
    expect(structured.stats).toEqual({
      me: { match_id: MATCH_A, side: "me", aces: 5, first_serve_pct: 61.2 },
      opponent: {
        match_id: MATCH_A,
        side: "opponent",
        aces: 2,
        first_serve_pct: 55.0,
      },
    });
    // Seat two is the caller: their summary is `me`, seat one's the opponent's.
    expect(structured.insights).toEqual({
      me: { summary: "You returned deep.", strengths: [] },
      opponent: { summary: "Anna served big." },
    });
    expect(structured.key_moments).toEqual(REPORT.keyMoments);
    expect(structured.match_url).toBe(
      `https://app.example.test/dashboard/matches/${MATCH_A}`,
    );
    expect(structured.share_url).toBe("https://app.example.test/m/tok_abc");

    const queries = serviceCalls(calls);
    expect(queries.map((call) => call.fn)).toEqual([
      "ask_run_query",
      "ask_run_query",
    ]);
    for (const query of queries) {
      expect(query.args).toMatchObject({
        p_viewer: USER_ID,
        scope_sql: `select match_id from ask.matches where match_id = '${MATCH_A}'`,
      });
    }
    expect((queries[1].args as { sql: string }).sql).toContain(
      "from ask.match_stats s join scope",
    );
    expect(calls.reads).toEqual([`report:${MATCH_A}`]);
  });

  test("a match the scope does not hold is match_not_found, before the report columns are read", async () => {
    const { route, calls } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_run_query: () => ({
            data: { matches: [], rows: [] },
            error: null,
          }),
        },
      }),
    );
    const result = await callTool(route, "get_match", { match_id: MATCH_B });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^match_not_found: /);
    expect(calls.reads).toEqual([]);
    expect(serviceCalls(calls)).toHaveLength(1);
  });

  test("a scouting match carries scouting: true, and its stats are the two scouted players' rows from ask.scouting_stats, seat one first", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "get_match", {
      match_id: SCOUTED_MATCH,
      program_id: PROGRAM_ID,
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.match).toMatchObject({
      match_id: SCOUTED_MATCH,
      player: "Zoe Park",
      opponent: "Bea Ortiz",
      i_won: null,
      scouting: true,
    });
    expect(structured.stats).toEqual({
      players: [
        { match_id: SCOUTED_MATCH, player_name: "Zoe Park", aces: 7 },
        { match_id: SCOUTED_MATCH, player_name: "Bea Ortiz", aces: 1 },
      ],
    });
    const queries = serviceCalls(calls);
    expect(queries.map((call) => call.fn)).toEqual([
      "ask_run_team_query",
      "ask_run_team_query",
    ]);
    const statsSql = (queries[1].args as { sql: string }).sql;
    expect(statsSql).toContain("from ask.scouting_stats s join scope");
    expect(statsSql).not.toContain("ask.match_stats");
    expect(
      checkAskSql({
        scopeSql: "select match_id from ask.matches",
        sql: statsSql,
      }),
    ).toEqual({ ok: true });
  });

  test("a scouting match's insights are the two players by name in the observer voice, never me/opponent or 'you'", async () => {
    const report: McpMatchReport = {
      // What `matchReport()` answers for film: pinned to seat one, nobody's.
      seat: "player1",
      viewerIsYou: false,
      insights: {
        player1: {
          summary: "You won 64% of first-serve points.",
          observer_summary:
            "[PLAYER] won 64% of first-serve points against [OPPONENT].",
          strengths: ["First serve"],
        },
        // Summarised before the observer voice existed: no observer text.
        player2: { summary: "You returned deep.", weaknesses: [] },
      },
      keyMoments: null,
      shareToken: null,
    };
    const { route } = loadRoute(world({ report }));
    const result = await callTool(route, "get_match", {
      match_id: SCOUTED_MATCH,
      program_id: PROGRAM_ID,
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.insights).toEqual({
      players: [
        {
          player_name: "Zoe Park",
          summary: "Park won 64% of first-serve points against Ortiz.",
          strengths: ["First serve"],
        },
        // No observer wording to give: null, not the text that says "you".
        { player_name: "Bea Ortiz", summary: null, weaknesses: [] },
      ],
    });
    const said = JSON.stringify(structured.insights);
    expect(said).not.toMatch(/\bYou\b|\[PLAYER\]|\[OPPONENT\]|observer_/);
    expect(structured.insights).not.toHaveProperty("me");
    expect(structured.insights).not.toHaveProperty("opponent");

    // An ordinary match is what it was: `me` / `opponent`, the stored summary.
    const own = await callTool(loadRoute(world()).route, "get_match", {
      match_id: MATCH_A,
    });
    expect((own.structuredContent as Record<string, unknown>).insights).toEqual(
      {
        me: { summary: "You returned deep.", strengths: [] },
        opponent: { summary: "Anna served big." },
      },
    );
  });

  test("no share link and no insights read as null, never as an empty link", async () => {
    const { route } = loadRoute(world({ report: null }));
    const result = await callTool(route, "get_match", { match_id: MATCH_A });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.insights).toBeNull();
    expect(structured.key_moments).toBeNull();
    expect(structured.share_url).toBeNull();
  });
});

test.describe("POST /api/mcp · opponent_scouting", () => {
  test("personal: the Opponents page's rows as the user, restated in the tool's names", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "opponent_scouting");
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      scope: string;
      season: string;
      count: number;
      opponents: Record<string, unknown>[];
    };
    expect(structured.scope).toBe("personal");
    expect(structured.season).toBe("2026–27");
    expect(structured.count).toBe(1);
    expect(structured.opponents[0]).toEqual({
      name: "Anna Lee",
      hand: "right",
      backhand: "two-handed",
      played: 2,
      analyzed: 2,
      wins: 1,
      losses: 1,
      played_this_season: 2,
      form: ["loss", "win"],
      last_match: {
        match_id: MATCH_A,
        played_on: "2026-09-14",
        won: true,
        sets: [{ me: 6, opponent: 4 }],
      },
      recent: [
        {
          match_id: MATCH_A,
          played_on: "2026-09-14",
          won: true,
          sets: [{ me: 6, opponent: 4 }],
          event: null,
          in_season: true,
          values: { total_points_won_pct: 53 },
        },
      ],
      measures: [
        {
          key: "total_points_won_pct",
          label: "Points won",
          value: 53,
          trend: 2,
        },
      ],
    });
    expect(calls.reads).toEqual([`opponents:${USER_ID}`]);
    // A personal scope has no scouting film: nothing is queried for it.
    expect(
      (result.structuredContent as { scouting: unknown }).scouting,
    ).toEqual({ count: 0, matches: [] });
    expect(serviceCalls(calls)).toEqual([]);
  });

  test("team: membership first, then the program's rows with who faced them; a name filter narrows", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "opponent_scouting", {
      program_id: PROGRAM_ID,
      opponent: "ortiz",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      scope: string;
      count: number;
      opponents: Record<string, unknown>[];
    };
    expect(structured.scope).toBe("team");
    expect(structured.count).toBe(1);
    expect(structured.opponents[0]).toMatchObject({
      name: "Bea Ortiz",
      program: {
        id: OTHER_PROGRAM_ID,
        school: "Eastbrook",
        conference: "Big West",
        division: "I",
      },
      match_ids: [MATCH_B],
      faced_by: [{ player_id: "pp-1", name: "Cal Reyes", wins: 0, losses: 1 }],
    });
    expect(calls.reads).toEqual([
      `program:${PROGRAM_ID}:${USER_ID}`,
      `opponents:${PROGRAM_ID}`,
    ]);

    const none = await callTool(route, "opponent_scouting", {
      program_id: PROGRAM_ID,
      opponent: "nobody",
    });
    expect((none.structuredContent as { count: number }).count).toBe(0);
    expect(
      (none.structuredContent as { scouting: { count: number } }).scouting
        .count,
    ).toBe(0);
  });

  test("team: scouting film comes back in its own scouting block, and the record is the same with and without it", async () => {
    const withFilm = loadRoute(world());
    const result = await callTool(withFilm.route, "opponent_scouting", {
      program_id: PROGRAM_ID,
      opponent: "ortiz",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.scouting).toEqual({
      count: 1,
      matches: [
        {
          match_id: SCOUTED_MATCH,
          played_on: "2026-10-03",
          players: ["Zoe Park", "Bea Ortiz"],
          second_player_school: "Northfield",
          score: "6-2, 6-4",
          tournament: "Fall Invitational",
          has_stats: true,
        },
      ],
    });
    // The film is read through the view, every scouting match in scope.
    const [film] = serviceCalls(withFilm.calls);
    expect(film.fn).toBe("ask_run_team_query");
    expect(film.args).toMatchObject({
      p_program_id: PROGRAM_ID,
      scope_sql: "select match_id from ask.matches where scouting",
    });

    // The same program with no scouting film: every record figure is equal.
    const withoutFilm = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_run_team_query: () => ({
            data: { matches: [], rows: [] },
            error: null,
          }),
        },
      }),
    );
    const bare = (
      await callTool(withoutFilm.route, "opponent_scouting", {
        program_id: PROGRAM_ID,
        opponent: "ortiz",
      })
    ).structuredContent as Record<string, unknown>;
    expect(bare.scouting).toEqual({ count: 0, matches: [] });
    const record = (body: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(body).filter(([key]) => key !== "scouting"),
      );
    expect(record(structured)).toEqual(record(bare));
    expect(record(structured)).toMatchObject({
      totals: OPPONENTS.team.totals,
      count: 1,
    });
  });

  test("team: somebody seen only on film is no faced opponent, and the totals are the no-film totals", async () => {
    // The loader's T18 row for Zoe Park: an empty record, her film's school
    // counted as a program, and the page's totals over both rows.
    const scoutedOnly = {
      ...OPPONENTS.team.opponents[0],
      key: "name:zoe park",
      name: "Zoe Park",
      played: 0,
      analyzed: 0,
      wins: 0,
      losses: 0,
      playedThisSeason: 0,
      form: [],
      lastMatch: { id: SCOUTED_MATCH, date: "2026-10-03", won: null, sets: [] },
      program: null,
      school: "Northfield",
      matchIds: [],
      facedBy: [],
      scoutingOnly: true,
      scoutingMatchIds: [SCOUTED_MATCH],
    };
    const withFilm = loadRoute(
      world({
        teamOpponents: {
          ...OPPONENTS.team,
          totals: { ...OPPONENTS.team.totals, opponents: 2, programs: 2 },
          opponents: [
            { ...OPPONENTS.team.opponents[0], scoutingOnly: false },
            scoutedOnly,
          ],
        },
      }),
    );
    const structured = (
      await callTool(withFilm.route, "opponent_scouting", {
        program_id: PROGRAM_ID,
      })
    ).structuredContent as {
      totals: unknown;
      count: number;
      opponents: { name: string }[];
      scouting: { count: number };
    };
    expect(structured.opponents.map((o) => o.name)).toEqual(["Bea Ortiz"]);
    expect(structured.count).toBe(1);
    // Her film is still reported, in the block of its own.
    expect(structured.scouting.count).toBe(1);

    const bare = (
      await callTool(loadRoute(world()).route, "opponent_scouting", {
        program_id: PROGRAM_ID,
      })
    ).structuredContent as typeof structured;
    expect(structured.totals).toEqual(OPPONENTS.team.totals);
    expect(structured.totals).toEqual(bare.totals);
    // Every faced opponent's record is the one the no-film read gives.
    expect(structured.opponents).toEqual(bare.opponents);
  });
});

// ── update_match and prepare_video_upload ───────────────────────────────────

test.describe("POST /api/mcp · update_match", () => {
  test("normalises the fields through the dialog's rules, writes through ask_patch_match as the user, and reads the row back", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      opponent_name: "  Anna Lee-Park ",
      tournament_name: "Fall Open",
      date: "2026-09-14",
      opponent_hand: "left",
      clear: ["court_type"],
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.changed).toEqual([
      "tournament_name",
      "court_type",
      "opponent_name",
      "date",
      "opponent_hand",
    ]);
    expect(structured.match).toMatchObject({ match_id: MATCH_A });
    expect(calls.reads).toEqual([`own:${MATCH_A}`]);

    const write = userCalls(calls).find(
      (call) => call.fn === "ask_patch_match",
    );
    expect(write?.args).toEqual({
      p_match_id: MATCH_A,
      p_update: {
        tournament_name: "Fall Open",
        court_type: null,
        player2_name: "Anna Lee-Park",
        date: "2026-09-14T12:00:00",
        opponent_hand: "left",
      },
    });
    // Never the service role for a write; the read-back is the one query.
    expect(serviceCalls(calls).map((call) => call.fn)).toEqual([
      "ask_run_query",
    ]);
  });

  test("a match on a scheduled line refuses its event-owned fields as field_locked, before any write", async () => {
    const { route, calls } = loadRoute(
      world({ ownMatch: { ...OWN_MATCH, linked: true } }),
    );
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      date: "2026-09-15",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^field_locked: /);
    expect(textOf(result)).toContain("(date)");
    expect(userCalls(calls).map((call) => call.fn)).toEqual([
      "ask_mcp_count_call",
    ]);
  });

  test("a match the caller did not create, one in another workspace, and an empty patch are refused by name", async () => {
    const { route, calls } = loadRoute(world());
    const other = await callTool(route, "update_match", {
      match_id: MATCH_B,
      tournament_name: "x",
    });
    expect(textOf(other)).toMatch(/^match_not_found: /);

    const wrongWorkspace = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      tournament_name: "x",
    });
    expect(textOf(wrongWorkspace)).toMatch(/^match_not_found: /);

    const empty = await callTool(route, "update_match", { match_id: MATCH_A });
    expect(textOf(empty)).toMatch(/^nothing_to_change: /);
    expect(userCalls(calls).some((call) => call.fn === "ask_patch_match")).toBe(
      false,
    );
  });

  test("a round on a match with no tournament or dual type is refused rather than cleared", async () => {
    const { route, calls } = loadRoute(
      world({ ownMatch: { ...OWN_MATCH, matchType: null } }),
    );
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      round: "QF",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^invalid_field: .*\(round\)$/);
    expect(userCalls(calls).some((call) => call.fn === "ask_patch_match")).toBe(
      false,
    );
  });

  test("the score and the format are not arguments", async () => {
    const { route } = loadRoute(world());
    const listed = await listTools(route);
    const tool = listed.tools.find(
      (t) => t.name === "update_match",
    ) as unknown as {
      inputSchema: { properties: Record<string, unknown> };
    };
    expect(Object.keys(tool.inputSchema.properties).sort()).toEqual([
      "allow_team_mismatch",
      "clear",
      "court_type",
      "date",
      "match_id",
      "match_type",
      "opponent_backhand",
      "opponent_hand",
      "opponent_name",
      "opponent_program_id",
      "opponent_school",
      "program_id",
      "round",
      "tournament_name",
    ]);
  });
});

test.describe("POST /api/mcp · the opponent's school", () => {
  const TEAM_MATCH = { ...OWN_MATCH, programId: PROGRAM_ID, teamMatch: true };
  const patchOf = (calls: Calls) =>
    (
      userCalls(calls).find((call) => call.fn === "ask_patch_match")?.args as
        { p_update: Record<string, unknown> } | undefined
    )?.p_update;

  test("search_programs defaults team to the scope program's, and an explicit team wins", async () => {
    const { route, calls } = loadRoute(world());
    const scoped = await callTool(route, "search_programs", {
      query: "Harvard",
      program_id: PROGRAM_ID,
    });
    expect(scoped.structuredContent).toEqual({
      count: 1,
      programs: [HARVARD_MENS],
    });
    await callTool(route, "search_programs", {
      query: "Harvard",
      program_id: PROGRAM_ID,
      team: "womens",
      division: "D1",
      limit: 25,
    });
    await callTool(route, "search_programs", { query: "Harvard" });
    expect(calls.reads.filter((read) => read.startsWith("search:"))).toEqual([
      "search:Harvard:mens::10",
      "search:Harvard:womens:D1:25",
      "search:Harvard:::10",
    ]);
  });

  test("search_programs refuses a program the caller is not in", async () => {
    const { route } = loadRoute(world());
    const result = await callTool(route, "search_programs", {
      query: "Harvard",
      program_id: OTHER_PROGRAM_ID,
    });
    expect(textOf(result)).toMatch(/^not_a_member: /);
  });

  test("setting by id writes the program and nulls the text, as the dropdown does", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_program_id: HARVARD_MENS.id,
    });
    expect(result.isError).toBeUndefined();
    expect(patchOf(calls)).toEqual({
      opponent_program_id: HARVARD_MENS.id,
      opponent_school: null,
    });
    expect(result.structuredContent).toMatchObject({
      linked_program: HARVARD_MENS,
    });
  });

  test("an unknown id and both fields together are refused before any write", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const unknown = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_program_id: "aaaa0000-0000-4000-8000-00000000ffff",
    });
    expect(textOf(unknown)).toMatch(/^opponent_program_not_found: /);
    const both = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_program_id: HARVARD_MENS.id,
      opponent_school: "Harvard University",
    });
    expect(textOf(both)).toMatch(/^opponent_team_exclusive: /);
    expect(patchOf(calls)).toBeUndefined();
  });

  test("the other squad's program is refused unless the caller overrides it", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const refused = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_program_id: HARVARD_WOMENS.id,
    });
    expect(textOf(refused)).toMatch(/^opponent_team_mismatch: /);
    expect(patchOf(calls)).toBeUndefined();

    const allowed = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_program_id: HARVARD_WOMENS.id,
      allow_team_mismatch: true,
    });
    expect(allowed.isError).toBeUndefined();
    expect(patchOf(calls)).toMatchObject({
      opponent_program_id: HARVARD_WOMENS.id,
    });
  });

  test("a personal match has no team to mismatch", async () => {
    const { route, calls } = loadRoute(world({ squad: null }));
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      opponent_program_id: HARVARD_WOMENS.id,
    });
    expect(result.isError).toBeUndefined();
    expect(patchOf(calls)).toMatchObject({
      opponent_program_id: HARVARD_WOMENS.id,
    });
  });

  test("a name that is exactly one program of the scope's team links it, ignoring case", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_school: "harvard university",
    });
    expect(patchOf(calls)).toEqual({
      opponent_program_id: HARVARD_MENS.id,
      opponent_school: null,
    });
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.linked_program).toEqual(HARVARD_MENS);
    expect(structured.candidates).toBeUndefined();
  });

  test("an ambiguous name stays as text and answers the candidates", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_school: "Anderson University",
    });
    expect(patchOf(calls)).toEqual({
      opponent_school: "Anderson University",
      opponent_program_id: null,
    });
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured.candidates).toEqual([ANDERSON_ONE, ANDERSON_TWO]);
    expect(structured.linked_program).toBeUndefined();
  });

  test("a name the directory does not hold stays as text with no candidates", async () => {
    const { route, calls } = loadRoute(world({ ownMatch: TEAM_MATCH }));
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      program_id: PROGRAM_ID,
      opponent_school: "Lycée Louis-le-Grand",
    });
    expect(patchOf(calls)).toMatchObject({
      opponent_school: "Lycée Louis-le-Grand",
    });
    expect(
      (result.structuredContent as Record<string, unknown>).candidates,
    ).toEqual([]);
  });

  test("clearing the id clears the link alone; clearing the school clears either", async () => {
    const { route, calls } = loadRoute(world());
    await callTool(route, "update_match", {
      match_id: MATCH_A,
      clear: ["opponent_program_id"],
    });
    expect(patchOf(calls)).toEqual({ opponent_program_id: null });

    const { route: second, calls: secondCalls } = loadRoute(world());
    await callTool(second, "update_match", {
      match_id: MATCH_A,
      clear: ["opponent_school"],
    });
    expect(patchOf(secondCalls)).toEqual({
      opponent_program_id: null,
      opponent_school: null,
    });
  });

  test("clearing typed school text beside a new link is the link alone", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      opponent_program_id: HARVARD_MENS.id,
      clear: ["opponent_school"],
    });
    expect(result.isError).toBeUndefined();
    expect(patchOf(calls)).toMatchObject({
      opponent_program_id: HARVARD_MENS.id,
    });
  });

  test("clearing the school and the link together is one request, not a refusal", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      clear: ["opponent_program_id", "opponent_school"],
    });
    expect(result.isError).toBeUndefined();
    expect(patchOf(calls)).toEqual({
      opponent_program_id: null,
      opponent_school: null,
    });
  });

  test("the reads return the linked school", async () => {
    const { route, calls } = loadRoute(world());
    const listed = await callTool(route, "list_matches", {});
    expect(
      (listed.structuredContent as { matches: Row[] }).matches[0],
    ).toMatchObject({
      opponent_school: "Harvard University",
      opponent_program_id: HARVARD_MENS.id,
      opponent_conference: "Ivy League (Ivy)",
    });
    const one = await callTool(route, "get_match", { match_id: MATCH_A });
    expect((one.structuredContent as { match: Row }).match).toMatchObject({
      opponent_school: "Harvard University",
      opponent_program_id: HARVARD_MENS.id,
      opponent_conference: "Ivy League (Ivy)",
    });
    const sql = serviceCalls(calls).map(
      (call) => (call.args as { sql: string }).sql,
    );
    for (const column of [
      "m.opponent_school",
      "m.opponent_program_id",
      "m.opponent_conference",
    ]) {
      expect(sql[0]).toContain(column);
      expect(sql[1]).toContain(column);
    }
  });
});

test.describe("POST /api/mcp · prepare_video_upload", () => {
  test("the write guard's own 42501 is an internal error, not a membership refusal", async () => {
    const { route } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_seed_match_draft: () => ({
            data: null,
            error: {
              code: "42501",
              message: "Apps connected to Advantage have read-only access.",
            },
          }),
        },
      }),
    );
    const result = await callTool(route, "prepare_video_upload", {
      opponent_name: "Anna Lee",
      date: "2026-10-18",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^internal_error: /);
  });

  test("seeds a draft through ask_seed_match_draft as the user and answers the resume link; nothing is queried", async () => {
    const { route, calls } = loadRoute(world());
    const result = await withEnv(
      ["NEXT_PUBLIC_SITE_URL"],
      { NEXT_PUBLIC_SITE_URL: "https://app.example.test" },
      () =>
        callTool(route, "prepare_video_upload", {
          opponent_name: "Anna Lee",
          date: "2026-10-18",
          score: "6-4 3-6 7-6(5)",
          tournament_name: "Fall Open",
        }),
    );
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      draft_id: string;
      url: string;
      provider: string;
      next_steps: string[];
    };
    expect(structured.provider).toBe("advantage_intelligence");
    expect(structured.url).toBe(
      `https://app.example.test/dashboard/matches/new?draft=${structured.draft_id}&return=ask`,
    );
    expect(textOf(result)).toContain(structured.url);
    expect(structured.next_steps.join(" ")).toContain("top of the frame");

    const seed = userCalls(calls).find(
      (call) => call.fn === "ask_seed_match_draft",
    );
    expect(seed?.args).toMatchObject({
      p_id: structured.draft_id,
      p_program_id: null,
      // No format given: the draft resumes on step 1, where Format is asked.
      p_step: "provider",
      p_provider: "splitstep",
      p_player_name: null,
      p_event_label: "Fall Open",
    });
    const payload = (
      seed?.args as { p_payload: { formData: Record<string, unknown> } }
    ).p_payload;
    expect(payload.formData).toMatchObject({
      opponentName: "Anna Lee",
      date: "2026-10-18",
      eventName: "Fall Open",
      playerScores: [6, 3, 7],
      opponentScores: [4, 6, 6],
    });
    expect(payload.formData.initialTopPlayerIsPlayer1).toBeUndefined();
    expect(serviceCalls(calls)).toEqual([]);
  });

  test("a program draft carries the program and the player's name; a score that is not sets is refused before the write", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "prepare_video_upload", {
      program_id: PROGRAM_ID,
      provider: "swingvision",
      opponent_name: "Bea Ortiz",
      player_name: "Cal Reyes",
      date: "2026-10-18",
    });
    expect(result.isError).toBeUndefined();
    const seed = userCalls(calls).find(
      (call) => call.fn === "ask_seed_match_draft",
    );
    expect(seed?.args).toMatchObject({
      p_program_id: PROGRAM_ID,
      p_provider: "swing-vision",
      p_step_count: 3,
      p_player_name: "Cal Reyes",
    });

    const bad = await callTool(route, "prepare_video_upload", {
      opponent_name: "Bea Ortiz",
      date: "2026-10-18",
      score: "won easily",
    });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/^invalid_score: /);
    const missing = await callTool(route, "prepare_video_upload", {
      opponent_name: "Bea Ortiz",
      date: "2026-02-30",
    });
    expect(textOf(missing)).toMatch(/^invalid_field: /);
    expect(
      userCalls(calls).filter((call) => call.fn === "ask_seed_match_draft"),
    ).toHaveLength(1);
  });

  test("format singles is recorded on the draft, and it resumes on the file step", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "prepare_video_upload", {
      opponent_name: "Anna Lee",
      date: "2026-10-18",
      format: "singles",
    });
    expect(result.isError).toBeUndefined();
    const seed = userCalls(calls).find(
      (call) => call.fn === "ask_seed_match_draft",
    );
    expect(seed?.args).toMatchObject({ p_step: "file" });
    expect(
      (seed?.args as { p_payload: { discipline?: string } }).p_payload
        .discipline,
    ).toBe("singles");
  });

  test("format doubles is refused before any write", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "prepare_video_upload", {
      opponent_name: "Anna Lee",
      date: "2026-10-18",
      format: "doubles",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^doubles_unsupported: /);
    expect(
      userCalls(calls).filter((call) => call.fn === "ask_seed_match_draft"),
    ).toHaveLength(0);
  });
});

// ── run_query ───────────────────────────────────────────────────────────────

test.describe("POST /api/mcp · run_query", () => {
  test("a query the guard refuses never reaches the database", async () => {
    const { route, calls } = loadRoute(world());
    for (const sql of [
      "select count(*) from public.users",
      "delete from ask.matches",
      "select pg_sleep(1) from scope",
      "select sum(aces) from ask.match_stats join scope using (match_id)",
    ]) {
      const result = await callTool(route, "run_query", { sql });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/^sql_refused: /);
    }
    expect(serviceCalls(calls)).toEqual([]);
    expect(
      calls.captured.every((c) => c.properties.error_code === "sql_refused"),
    ).toBe(true);
    expect(calls.captured.some((c) => "sql" in c.properties)).toBe(false);
  });

  test("a query sql must read scope", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "run_query", {
      sql: "select count(*) as matches from ask.matches",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("must read from scope");
    expect(serviceCalls(calls)).toEqual([]);
  });

  test("a good query runs as the token's user through the service client and answers its rows", async () => {
    const { route, calls } = loadRoute(world());
    const sql =
      "select count(*) as matches, sum(case when i_won then 1 else 0 end) as wins from ask.matches join scope using (match_id)";
    const result = await callTool(route, "run_query", {
      sql,
      scope_sql:
        "select match_id from ask.matches where played_on >= '2026-01-01'",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured).toMatchObject({
      scope: "personal",
      program_id: null,
      row_count: 1,
      truncated: false,
      rows: [{ matches: 2, wins: 1, losses: 1, second_serve_won_pct: 55.5 }],
      matches_in_scope: 2,
    });
    expect((structured.matches as unknown[]).length).toBe(2);

    const service = serviceCalls(calls);
    expect(service).toHaveLength(1);
    expect(service[0].fn).toBe("ask_run_query");
    expect(service[0].args).toEqual({
      p_viewer: USER_ID,
      scope_sql:
        "select match_id from ask.matches where played_on >= '2026-01-01'",
      sql,
    });
    expect(userCalls(calls).map((call) => call.fn)).toEqual([
      "ask_mcp_count_call",
    ]);
  });

  test("the database's refusal comes back as query_failed with the hint the page gives", async () => {
    const { route } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_run_query: () => ({
            data: null,
            error: {
              code: "42883",
              message:
                "function round(double precision, integer) does not exist",
            },
          }),
        },
      }),
    );
    const result = await callTool(route, "run_query", {
      sql: "select round(avg(aces), 1) as aces from ask.match_stats join scope using (match_id) where side = 'me'",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^query_failed: /);
    expect(textOf(result)).toContain("::numeric");
  });
});

// ── The limits ──────────────────────────────────────────────────────────────

test.describe("POST /api/mcp · the limits", () => {
  test("the in-memory window refuses the call past its limit, by name, before the count", async () => {
    const limiter = rateLimit.createRateLimiter({ limit: 1, windowMs: 60_000 });
    const { route, calls } = loadRoute(world({ limiter }));
    expect((await callTool(route, "describe_views")).isError).toBeUndefined();
    const result = await callTool(route, "describe_views");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^rate_limited: /);
    expect(
      calls.rpc.filter((call) => call.fn === "ask_mcp_count_call"),
    ).toHaveLength(1);
  });

  test("the day's count past the cap refuses by name", async () => {
    const { route } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_mcp_count_call: () => ({
            data: rateLimit.MCP_DAILY_CALL_CAP + 1,
            error: null,
          }),
        },
      }),
    );
    const result = await callTool(route, "describe_views");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^daily_cap_reached: /);
  });

  test("a counter that cannot be read refuses the call as rate_limited, with a short retry", async () => {
    const { route, calls } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_mcp_count_call: () => ({
            data: null,
            error: { message: "down" },
          }),
        },
      }),
    );
    const result = await callTool(route, "describe_views");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^rate_limited: /);
    expect(textOf(result)).toContain("Try again in 30 seconds");
    expect(serviceCalls(calls)).toEqual([]);
  });

  test("a counter that answers no number refuses the call too", async () => {
    const { route } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_mcp_count_call: () => ({ data: null, error: null }),
        },
      }),
    );
    const result = await callTool(route, "describe_views");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^rate_limited: /);
  });
});

// ── ask ─────────────────────────────────────────────────────────────────────

test.describe("POST /api/mcp · ask", () => {
  test("mock mode: the whole question runs, the answer is drained into one result, and nothing is reserved", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "ask", {
      question: "How is my second serve holding up?",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Record<string, unknown>;
    expect(typeof structured.headline).toBe("string");
    expect((structured.headline as string).length).toBeGreaterThan(0);
    expect(structured.conversation_id).toBe(SAVED_ID);
    expect(structured.answer_id).toBe(ANSWER_ID);
    expect(Array.isArray(structured.sources)).toBe(true);
    expect(textOf(result)).toContain(structured.headline as string);

    const fns = calls.rpc.map((call) => `${call.via}:${call.fn}`);
    expect(fns).not.toContain("user:ask_reserve_question");
    expect(fns).toContain("user:ask_save_exchange_ids");
    expect(fns).toContain("user:ask_record_run");
    // Every query — the match list and the question's own — went to the
    // service client with the token's user pinned, and only those.
    const service = serviceCalls(calls);
    expect(service.length).toBeGreaterThanOrEqual(2);
    expect(service.every((call) => call.fn === "ask_run_query")).toBe(true);
    expect(
      service.every(
        (call) => (call.args as { p_viewer: string }).p_viewer === USER_ID,
      ),
    ).toBe(true);

    const events = calls.captured.map((c) => c.event);
    expect(events).toContain("ask_run");
    expect(events).toContain("mcp_tool_call");
    const run = calls.captured.find((c) => c.event === "ask_run")!;
    expect(run.properties).toMatchObject({
      trigger: "mcp",
      scope: "personal",
      mock: true,
    });
    expect("question" in run.properties).toBe(false);
    const tool = calls.captured.find((c) => c.event === "mcp_tool_call")!;
    expect(tool.properties).toMatchObject({ tool: "ask", ok: true });
  });

  test("a match tag that is not in scope refuses the question before anything is spent", async () => {
    const { route, calls } = loadRoute(world({ configured: true }));
    const result = await callTool(route, "ask", {
      question: "How did that go?",
      match_ids: ["dddddddd-0000-4000-8000-000000000004"],
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^tag_not_resolved: /);
    expect(calls.rpc.map((call) => call.fn)).not.toContain(
      "ask_reserve_question",
    );
    expect(calls.llm).toBe(0);
  });

  test("a spent month is the reservation's refusal, by name, and the provider is never called", async () => {
    const { route, calls } = loadRoute(
      world({
        configured: true,
        rpc: {
          ...world().rpc,
          ask_reserve_question: () => ({ data: null, error: LIMIT_ERROR }),
        },
      }),
    );
    const result = await callTool(route, "ask", {
      question: "How is my serve?",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^ask_limit_reached: /);
    expect(textOf(result)).toContain("20 questions");
    expect(calls.llm).toBe(0);
    expect(calls.rpc.map((call) => call.fn)).not.toContain(
      "ask_save_exchange_ids",
    );
  });

  /** The refusal text for a reservation refused with `message`. */
  async function refusedWith(message: string, args: object = {}) {
    const { route, calls } = loadRoute(
      world({
        configured: true,
        rpc: {
          ...world().rpc,
          ask_reserve_question: () => ({
            data: null,
            error: { code: "54000", message },
          }),
        },
      }),
    );
    const result = await callTool(route, "ask", {
      question: "How is the serve?",
      ...args,
    });
    expect(result.isError).toBe(true);
    return {
      text: textOf(result),
      whole: JSON.stringify(result),
      reserve: calls.rpc.find((call) => call.fn === "ask_reserve_question"),
    };
  }

  test("the refusal is worded by whose month ran out, and fair use names no figure", async () => {
    const free = await refusedWith(LIMIT_ERROR.message);
    expect(free.text).toBe(
      "ask_limit_reached: You have used all 20 questions for this month. Ask resets on 2026-11-01.",
    );
    expect(free.reserve?.args).toBeUndefined();

    const fairUse = await refusedWith(
      "ask_limit_reached: fair use, resets on 2026-12-01",
    );
    expect(fairUse.text).toBe(
      "ask_limit_reached: You've reached this month's fair-use limit. Contact us if you need more. Ask resets on 2026-12-01.",
    );
    expect(fairUse.whole).not.toMatch(/150|300/);

    const team = await refusedWith(
      "ask_limit_reached: team, 1000 questions this month, resets on 2026-12-01",
      { program_id: PROGRAM_ID },
    );
    expect(team.text).toBe(
      "ask_limit_reached: Your team has used all 1,000 questions for this month. Contact us if you need more. Ask resets on 2026-12-01.",
    );
    expect(team.reserve).toEqual({
      fn: "ask_reserve_question",
      args: { p_program_id: PROGRAM_ID },
      via: "user",
    });

    const bare = await refusedWith("ask_limit_reached");
    expect(bare.text).toBe(
      "ask_limit_reached: You have used all of this month's questions.",
    );
  });

  test("a standalone question reads the answer cache; a follow-up never touches it", async () => {
    const spent = {
      configured: true,
      rpc: {
        ...world().rpc,
        ask_reserve_question: () => ({ data: null, error: LIMIT_ERROR }),
      },
    };
    const cacheFns = (calls: Calls) =>
      calls.rpc
        .map((call) => call.fn)
        .filter(
          (fn) => fn.startsWith("ask_cache_") || fn === "ask_data_version",
        );

    const standalone = loadRoute(world(spent));
    await callTool(standalone.route, "ask", { question: "How is my serve?" });
    expect(cacheFns(standalone.calls)).toEqual([
      "ask_data_version",
      "ask_cache_get",
    ]);

    // Same question, but continuing a conversation: the key carries no
    // conversation, so a hit would replay an answer to a different question.
    const followUp = loadRoute(
      world({ ...spent, conversation: { id: SAVED_ID, messages: [] } }),
    );
    const result = await callTool(followUp.route, "ask", {
      question: "How is my serve?",
      conversation_id: SAVED_ID,
    });
    expect(followUp.calls.reads).toContain(`conversation:${SAVED_ID}`);
    expect(textOf(result)).toMatch(/^ask_limit_reached: /);
    expect(cacheFns(followUp.calls)).toEqual([]);
  });

  test("a scope with no match is refused before a question is reserved", async () => {
    const { route, calls } = loadRoute(
      world({
        configured: true,
        rpc: {
          ...world().rpc,
          ask_run_query: () => ({
            data: { matches: [], rows: [] },
            error: null,
          }),
        },
      }),
    );
    const result = await callTool(route, "ask", {
      question: "How is my serve?",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^no_matches: /);
    expect(calls.rpc.map((call) => call.fn)).not.toContain(
      "ask_reserve_question",
    );
  });
});

// ── The personal-access-token path, over an in-memory transport ─────────────

/**
 * The JSON Schema every listed app reads. Claude takes the whole draft; the
 * Gemini app advises against `anyOf` / `oneOf`, Copilot Studio drops a tool
 * with a `$ref` input and truncates a multi-type `type`, and unknown string
 * `format`s are refused by some readers. Validation stays in zod on the
 * server; what is emitted is held to the narrow subset.
 */
const BANNED_SCHEMA_KEYS = [
  "anyOf",
  "oneOf",
  "allOf",
  "not",
  "$ref",
  "$defs",
  "definitions",
  "format",
  "default",
  "additionalProperties",
  "nullable",
];

function schemaFaults(node: unknown, path: string): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((item, index) =>
      schemaFaults(item, `${path}[${index}]`),
    );
  }
  if (typeof node !== "object" || node === null) return [];
  const record = node as Record<string, unknown>;
  const faults: string[] = [];
  for (const key of BANNED_SCHEMA_KEYS) {
    if (key in record) faults.push(`${path}.${key}`);
  }
  if (Array.isArray(record.type)) faults.push(`${path}.type is a list`);
  if (record.type === "null") faults.push(`${path}.type is null`);
  for (const [key, value] of Object.entries(record)) {
    // A property may be NAMED like a keyword (`default`); its schema is what is walked.
    if (key === "properties" && typeof value === "object" && value !== null) {
      for (const [name, schema] of Object.entries(value)) {
        faults.push(...schemaFaults(schema, `${path}.properties.${name}`));
      }
    } else if (key === "items") {
      faults.push(...schemaFaults(value, `${path}.items`));
    }
  }
  return faults;
}

test.describe("POST /api/mcp · what every listed app can read", () => {
  type Listed = {
    name: string;
    title?: string;
    inputSchema: { type?: string; properties?: Record<string, unknown> };
    annotations?: Record<string, unknown>;
  };
  async function tools(): Promise<Listed[]> {
    const { route } = loadRoute(world());
    return (await listTools(route)).tools as unknown as Listed[];
  }

  test("every input schema stays inside the strictest app's subset", async () => {
    const faults = (await tools()).flatMap((tool) =>
      schemaFaults(tool.inputSchema, tool.name),
    );
    expect(faults).toEqual([]);
  });

  test("every tool has a short ASCII name, a title and an object schema", async () => {
    for (const tool of await tools()) {
      expect(tool.name, tool.name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect((tool.title ?? "").trim(), tool.name).not.toBe("");
      expect(tool.inputSchema.type, tool.name).toBe("object");
    }
  });

  test("every tool says it is closed-world and not destructive; the reads say read-only, the three writes do not", async () => {
    const listed = await tools();
    for (const tool of listed) {
      expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
    }
    expect(
      listed
        .filter((tool) => tool.annotations?.readOnlyHint === true)
        .map((tool) => tool.name)
        .sort(),
    ).toEqual([
      "describe_views",
      "find_points",
      "get_match",
      "list_matches",
      "list_workspaces",
      "open_visualization",
      "opponent_scouting",
      "run_query",
      "search_programs",
    ]);
  });

  test("update_match refuses a field that is both set and cleared", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "update_match", {
      match_id: MATCH_A,
      round: "Final",
      clear: ["round"],
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^invalid_field: /);
    expect(userCalls(calls).some((call) => call.fn === "ask_patch_match")).toBe(
      false,
    );
  });
});

test.describe("POST /api/mcp · open_visualization", () => {
  test("a match's chart: the tab's own query, with a filter the chart lacks left out and named", async () => {
    const { route } = loadRoute(world());
    const result = await callTool(route, "open_visualization", {
      match_id: MATCH_A,
      cut: "errors",
      player: "opponent",
      pressure: ["break_points"],
      serve_zone: ["wide"],
      surface: "clay",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      url: string;
      ignored: string[];
      target: string;
    };
    const url = new URL(structured.url);
    expect(url.pathname).toBe(`/dashboard/matches/${MATCH_A}`);
    expect(url.searchParams.get("tab")).toBe("shots");
    expect(url.searchParams.get("cut")).toBe("errors");
    expect(url.searchParams.get("player")).toBe("opponent");
    expect(url.searchParams.getAll("pressure")).toEqual(["break"]);
    expect(url.searchParams.has("zone")).toBe(false);
    expect(url.searchParams.has("vsurf")).toBe(false);
    expect(structured.ignored.sort()).toEqual(["serve_zone", "surface"]);

    // Aces are a filter of the serves card alone: left out, and said so.
    const aces = await callTool(route, "open_visualization", {
      match_id: MATCH_A,
      cut: "return_placement",
      result: ["won", "ace"],
    });
    const acesOut = aces.structuredContent as {
      url: string;
      ignored: string[];
    };
    expect(new URL(acesOut.url).searchParams.getAll("result")).toEqual(["won"]);
    expect(acesOut.ignored).toEqual(["result: ace"]);
    expect(structured.target).toBe("match");
  });

  test("a team player's season: the profile's Visualizations tab, with the season's own filters", async () => {
    const { route, calls } = loadRoute(world());
    const result = await callTool(route, "open_visualization", {
      player_id: MATCH_B,
      program_id: PROGRAM_ID,
      cut: "serves",
      chart: "zones",
      serve_number: ["second"],
      opponent_hand: "left",
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      url: string;
      note: string;
    };
    const url = new URL(structured.url);
    expect(url.pathname).toBe(`/dashboard/team/roster/${MATCH_B}`);
    expect(url.searchParams.get("tab")).toBe("visualizations");
    expect(url.searchParams.get("cut")).toBe("serve");
    expect(url.searchParams.get("chart")).toBe("zones");
    expect(url.searchParams.getAll("ball")).toEqual(["second"]);
    expect(url.searchParams.get("vopp")).toBe("left");
    expect(structured.note).toContain("Westbrook College");
    // The roster is read as the caller; nothing goes to the service role.
    expect(serviceCalls(calls)).toEqual([]);
    expect(calls.reads).toContain(`roster:${PROGRAM_ID}`);
  });

  test("a season by name: one roster player is linked; none or several answer the roster to choose from; an id off the roster is refused", async () => {
    const { route } = loadRoute(world());
    const byName = await callTool(route, "open_visualization", {
      player_name: " Lena Voss ",
      program_id: PROGRAM_ID,
      cut: "serves",
    });
    expect(byName.isError).toBeUndefined();
    const linked = byName.structuredContent as {
      url: string;
      player: { player_id: string; name: string };
    };
    // "lena" alone would fit two players; a whole name is that player alone.
    expect(linked.player.name).toBe("Lena Voss");
    expect(new URL(linked.url).pathname).toBe(
      `/dashboard/team/roster/${linked.player.player_id}`,
    );

    for (const args of [
      { player_name: "sam" },
      { player_name: "lena" },
      { player_name: "nobody" },
      { player_id: MATCH_A },
    ]) {
      const result = await callTool(route, "open_visualization", {
        ...args,
        program_id: PROGRAM_ID,
        cut: "serves",
      });
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(textOf(result)).toMatch(/^player_not_found: /);
      // The way out is in the refusal: every player with their id, no email.
      expect(textOf(result)).toContain(`Lena Voss (${ROSTER[2].player_id})`);
    }
  });

  test("refusals: neither or both targets, a season without a program, a chart the card lacks, a match out of scope", async () => {
    const { route } = loadRoute(world());
    for (const args of [
      { cut: "serves" },
      { cut: "serves", match_id: MATCH_A, player_id: MATCH_B },
      { cut: "serves", player_id: MATCH_B },
      { cut: "errors", chart: "zones", match_id: MATCH_A },
    ]) {
      const result = await callTool(route, "open_visualization", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(textOf(result)).toMatch(/^invalid_field: /);
    }
    const { route: empty } = loadRoute(
      world({
        rpc: {
          ...world().rpc,
          ask_run_query: () => ({
            data: { matches: [], rows: [] },
            error: null,
          }),
        },
      }),
    );
    const missing = await callTool(empty, "open_visualization", {
      match_id: MATCH_B,
      cut: "serves",
    });
    expect(textOf(missing)).toMatch(/^match_not_found: /);
  });
});

test.describe("POST /api/mcp · pressure points", () => {
  test("open_visualization takes pressure_points and the tab reads it as its own Pressure points", async () => {
    const { route } = loadRoute(world());
    const result = await callTool(route, "open_visualization", {
      match_id: MATCH_A,
      cut: "serves",
      pressure: ["pressure_points", "break_points", "set_and_match_points"],
    });
    expect(result.isError).toBeUndefined();
    const url = new URL((result.structuredContent as { url: string }).url);
    expect(url.searchParams.getAll("pressure")).toEqual([
      "pressure",
      "break",
      "setMatch",
    ]);
  });

  test("both tools state the rule, and neither calls pressure a break, set or match point", async () => {
    const { route } = loadRoute(world());
    const listed = await listTools(route);
    const described = (tool: string, argument: string) => {
      const found = listed.tools.find((t) => t.name === tool) as unknown as {
        inputSchema: {
          properties: Record<string, { description?: string }>;
        };
      };
      return found.inputSchema.properties[argument].description ?? "";
    };
    const rule =
      "every point played at 30-30, 30-40, 40-30, deuce or an advantage";
    for (const text of [
      described("open_visualization", "pressure"),
      described("find_points", "situation"),
    ]) {
      expect(text).toContain(rule);
      expect(text).toContain(
        "not a break, set or match point at another score",
      );
      expect(text).not.toContain("is any break, set or match point");
    }
  });

  test("find_points' pressure is the Video tab's Score › Pressure", async () => {
    const { route } = loadRoute(world());
    const result = await callTool(route, "find_points", {
      match_id: MATCH_A,
      situation: ["pressure"],
    });
    expect(result.isError).toBeUndefined();
    const url = new URL((result.structuredContent as { url: string }).url);
    expect(parseMatchFilters(url.searchParams.get("f")).scoreType).toEqual([
      "pressure",
    ]);
  });
});

test.describe("POST /api/mcp · find_points", () => {
  /** The match row for the first query, the point numbers for the second. */
  function pointsWorld(numbers: number[], source: string | null = "video") {
    return world({
      rpc: {
        ...world().rpc,
        ask_run_query: (args: unknown) => {
          const sql = (args as { sql: string }).sql;
          return sql.includes("from ask.points")
            ? { data: { matches: [], rows: [{ numbers }] }, error: null }
            : {
                data: {
                  matches: [],
                  rows: [{ match_id: MATCH_A, source }],
                },
                error: null,
              };
        },
      },
    });
  }

  test("filters alone: the Video tab's own filter string, and no point is read", async () => {
    const { route, calls } = loadRoute(pointsWorld([]));
    const result = await callTool(route, "find_points", {
      match_id: MATCH_A,
      situation: ["break_point"],
      server: "me",
      last_shot: ["forehand"],
      ending: ["winner"],
    });
    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      url: string;
      point_count: number | null;
      point_numbers: number[] | null;
      filters_applied_by_the_tab: boolean;
    };
    const url = new URL(structured.url);
    expect(url.pathname).toBe(`/dashboard/matches/${MATCH_A}`);
    expect(url.searchParams.get("tab")).toBe("film");
    expect(url.searchParams.has("pn")).toBe(false);
    // Read back through the tab's own parser: the link means what was asked.
    const parsed = parseMatchFilters(url.searchParams.get("f"));
    expect(parsed.scoreType).toEqual(["breakpoint"]);
    expect(parsed.server).toBe("you");
    expect(parsed.resultShot).toEqual(["Forehand"]);
    expect(parsed.resultEnding).toEqual(["winner"]);
    expect(structured.point_count).toBeNull();
    expect(structured.point_numbers).toBeNull();
    expect(structured.filters_applied_by_the_tab).toBe(true);
    expect(serviceCalls(calls)).toHaveLength(1);
  });

  test("a rally range: the points are read from ask.points for this match and listed in the link", async () => {
    const { route, calls } = loadRoute(pointsWorld([31, 4, 12]));
    const result = await callTool(route, "find_points", {
      match_id: MATCH_A,
      rally_min: 9,
      rally_max: 20,
    });
    const structured = result.structuredContent as {
      url: string;
      point_count: number;
      point_numbers: number[];
      truncated: boolean;
    };
    expect(structured.point_numbers).toEqual([4, 12, 31]);
    expect(structured.point_count).toBe(3);
    expect(structured.truncated).toBe(false);
    expect(new URL(structured.url).searchParams.get("pn")).toBe("4,12,31");

    const query = serviceCalls(calls)[1].args as {
      sql: string;
      scope_sql: string;
    };
    expect(query.scope_sql).toBe(
      `select match_id from ask.matches where match_id = '${MATCH_A}'`,
    );
    expect(query.sql).toContain("p.rally_length >= 9");
    expect(query.sql).toContain("p.rally_length <= 20");
    // The connector's own SQL passes the same guard a caller's does.
    expect(checkAskSql({ scopeSql: query.scope_sql, sql: query.sql }).ok).toBe(
      true,
    );
  });

  test("says what it knows about the video: none for a match entered by hand, unknown for a SwingVision import", async () => {
    const { route } = loadRoute(pointsWorld([4, 9], null));
    const hand = await callTool(route, "find_points", {
      match_id: MATCH_A,
      rally_min: 9,
    });
    expect(hand.isError).toBeUndefined();
    expect(hand.structuredContent).toMatchObject({
      url: null,
      has_video: "no",
      point_numbers: [4, 9],
      point_count: 2,
    });
    // A list sent with filters is not a count on this path either.
    const { route: again } = loadRoute(pointsWorld([4, 9], null));
    const narrowed = await callTool(again, "find_points", {
      match_id: MATCH_A,
      rally_min: 9,
      outcome: "won",
    });
    expect(narrowed.structuredContent).toMatchObject({
      url: null,
      point_count: null,
    });

    const { route: imported } = loadRoute(pointsWorld([], "swingvision"));
    const swing = await callTool(imported, "find_points", {
      match_id: MATCH_A,
      situation: ["break_point"],
    });
    const out = swing.structuredContent as {
      url: string;
      has_video: string;
      note: string;
    };
    expect(out.has_video).toBe("unknown");
    expect(out.url).toContain("tab=film");
    expect(out.note).toContain("only when one was attached");
  });

  test("a point list with filters is not a count: the tab narrows it further, and the answer says so", async () => {
    const { route } = loadRoute(pointsWorld([2, 30, 35]));
    const result = await callTool(route, "find_points", {
      match_id: MATCH_A,
      rally_min: 9,
      outcome: "won",
    });
    const out = result.structuredContent as {
      point_count: number | null;
      point_numbers: number[];
      has_video: string;
      note: string;
    };
    expect(out.point_numbers).toEqual([2, 30, 35]);
    expect(out.point_count).toBeNull();
    expect(out.has_video).toBe("likely");
    expect(out.note).toContain("do not report its length as a count");
    expect(out.note).toContain("retention period");
  });

  test("no point fits: no link; an upside-down range is refused before anything is read", async () => {
    const { route } = loadRoute(pointsWorld([]));
    const none = await callTool(route, "find_points", {
      match_id: MATCH_A,
      point_numbers: [3, 5],
    });
    expect(none.structuredContent).toMatchObject({ url: null, point_count: 0 });

    const { route: second, calls } = loadRoute(pointsWorld([1]));
    const upside = await callTool(second, "find_points", {
      match_id: MATCH_A,
      rally_min: 8,
      rally_max: 3,
    });
    expect(textOf(upside)).toMatch(/^invalid_field: /);
    expect(serviceCalls(calls)).toEqual([]);
  });
});

test.describe("createAskMcpServer · a token caller", () => {
  async function connect(caller: McpCaller, state: World) {
    const { calls, loader } = fakes(state);
    const { createAskMcpServer } = loader.load(SERVER) as {
      createAskMcpServer: (context: AskMcpContext) => McpServer;
    };
    const db: AskDatabase = {
      rpc: async (fn, args) => {
        calls.rpc.push({ fn, args, via: "service" });
        const answer = state.rpc[fn];
        if (!answer) throw new Error(`unexpected rpc ${fn}`);
        return answer(args);
      },
    };
    const server = createAskMcpServer({
      caller,
      db,
      reads: fakeReads(state, calls, caller.userId),
      model: {
        configured: false,
        // Mock mode never reaches the model; typed as an empty stream.
        stream: async (): Promise<AsyncIterable<string>> =>
          (async function* () {})(),
      },
      stageModels: { plan: null, answer: null },
      limiter: rateLimit.createRateLimiter(),
      countCall: async () => 1,
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "spec", version: "1" });
    await client.connect(clientTransport);
    return { client, calls };
  }

  test("ask is refused with the sign-in-token sentence; list_matches and run_query still answer", async () => {
    const { client, calls } = await connect(
      { kind: "token", userId: USER_ID },
      world(),
    );
    const asked = (await client.callTool({
      name: "ask",
      arguments: { question: "How is my serve?" },
    })) as ToolResult;
    expect(asked.isError).toBe(true);
    expect(textOf(asked)).toMatch(/^needs_session: /);
    expect(textOf(asked)).toContain(ASK_NEEDS_SESSION_MESSAGE);
    expect(calls.rpc).toEqual([]);

    const listed = (await client.callTool({
      name: "list_matches",
      arguments: {},
    })) as ToolResult;
    expect(listed.isError).toBeUndefined();
    expect((listed.structuredContent as { count: number }).count).toBe(2);
    expect(calls.rpc.map((call) => call.fn)).toEqual(["ask_run_query"]);
    await client.close();
  });

  test("a session caller is allowed ask", async () => {
    const { client } = await connect(
      { kind: "session", userId: USER_ID },
      world(),
    );
    const asked = (await client.callTool({
      name: "ask",
      arguments: { question: "How is my serve?" },
    })) as ToolResult;
    expect(asked.isError).toBeUndefined();
    expect(
      (asked.structuredContent as { conversation_id: string }).conversation_id,
    ).toBe(SAVED_ID);
    await client.close();
  });
});

// ── The discovery document ──────────────────────────────────────────────────

test.describe("GET /.well-known/oauth-protected-resource", () => {
  test("names this host as the resource and Supabase Auth as the authorization server", async () => {
    await withEnv(
      ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SITE_URL", "NODE_ENV"],
      { NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co" },
      async () => {
        const { loader } = fakes(world());
        const route = loader.load(
          "src/app/.well-known/oauth-protected-resource/route.ts",
        ) as {
          GET: (request: Request) => Promise<Response>;
          OPTIONS: () => Promise<Response>;
        };
        const response = await route.GET(
          new Request("http://localhost/.well-known/oauth-protected-resource", {
            headers: { host: "localhost" },
          }),
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("access-control-allow-origin")).toBe("*");
        expect(await response.json()).toEqual({
          resource: "http://localhost/api/mcp",
          authorization_servers: ["https://proj.supabase.co/auth/v1"],
          bearer_methods_supported: ["header"],
          scopes_supported: ["email"],
          resource_name: "Advantage Ask",
          resource_documentation: "http://localhost/dashboard/help",
        });
        expect((await route.OPTIONS()).status).toBe(204);
      },
    );
  });

  test("a production build ignores the request's host and names the configured site", async () => {
    await withEnv(
      [
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SITE_URL",
        "NODE_ENV",
        "VERCEL_ENV",
        "VERCEL_PROJECT_PRODUCTION_URL",
      ],
      {
        NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co",
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        VERCEL_PROJECT_PRODUCTION_URL: "app.example.com",
      },
      async () => {
        const { loader } = fakes(world());
        const route = loader.load(
          "src/app/.well-known/oauth-protected-resource/route.ts",
        ) as { GET: (request: Request) => Promise<Response> };
        const response = await route.GET(
          new Request(
            "http://evil.example/.well-known/oauth-protected-resource",
            {
              headers: {
                host: "evil.example",
                "x-forwarded-host": "evil.example",
              },
            },
          ),
        );
        const body = (await response.json()) as { resource: string };
        expect(body.resource).toBe("https://app.example.com/api/mcp");
      },
    );
  });
});
