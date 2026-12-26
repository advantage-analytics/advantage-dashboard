import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { isUuid } from "@/lib/services/match-video/access";
import { isPlainObject } from "@/lib/services/match-video/http";
import { loadManagedMatch } from "@/lib/matches/manage-match";
import { isScoutingMatch } from "@/lib/matches/match-type";
import {
  BACKHANDS,
  HANDS,
  normalizeMatchPatch,
} from "@/lib/matches/patch-match";
import { takenRoundCodes } from "@/lib/matches/round-options";
import {
  resolveAnalysisStatus,
  retryWouldRun,
} from "@/lib/data/match-analysis";
import { rosterPlayerOptions } from "@/lib/data/roster-shared";

/**
 * `/api/matches/[matchId]`'s guards, against fakes. Same transpile harness as
 * `tests/match-delete-claim-release.spec.ts`: the route file is compiled to
 * CommonJS and its imports answered from `mocks`. The pure rule modules
 * (`isUuid`, `isPlainObject`, `normalizeMatchPatch`, …) are the real ones;
 * only Supabase, Next and the purge are faked.
 *
 * `calls` records every Supabase touch — the client's creation included — so
 * "before any Supabase call" is an assertion, not a hope.
 */

type Read = { data: unknown; error: { message: string } | null };
type Response = { body: Record<string, unknown>; status: number };
type Handler = (
  req: unknown,
  ctx: { params: Promise<{ matchId: string }> },
) => Promise<Response>;

const MATCH_ID = "5b0c7a52-3f4e-4d7a-9a41-0f2d6c1e8b90";
const PROGRAM_ID = "c7d1e2f3-0a1b-4c2d-8e3f-405162738495";
const PICKED_PLAYER = "1f2e3d4c-5b6a-4978-8a69-5b4c3d2e1f00";
const RAW = "relation processing_jobs: connection reset by peer";

const personalMatch = {
  id: MATCH_ID,
  score: null,
  format: null,
  program_id: null,
  event_entry_id: null,
  source_provider: null,
  match_type: null,
  round: null,
  player1_id: "owner",
  created_by: "owner",
};

function harness(
  scenario: {
    match?: Record<string, unknown> | null;
    jobs?: Read;
    /** Every job of the match, read after a failed or cancelled one. */
    allJobs?: Read;
    roster?: Read;
    program?: Read;
    /** The viewer is the match's program's owner (`is_program_owner`). */
    ownsProgram?: boolean;
    /** The viewer runs the schedule of this program, in its workspace. */
    runsScheduleOf?: string;
    /** `mayChangeScoring`: may check the match, and nobody is reviewing it. */
    mayChangeScoring?: boolean;
  } = {},
) {
  const calls: string[] = [];
  /** Every payload handed to `.update()`, in order. */
  const updates: Record<string, unknown>[] = [];
  /** Every RPC's arguments, in order. */
  const rpcArgs: unknown[] = [];
  const chain = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      order: () => q,
      limit: () => q,
      then: (done: (read: Read) => unknown) =>
        Promise.resolve(scenario.allJobs ?? { data: [], error: null }).then(
          done,
        ),
      delete: () => {
        calls.push(`delete:${table}`);
        return q;
      },
      update: (payload: Record<string, unknown>) => {
        calls.push(`update:${table}`);
        updates.push(payload);
        return q;
      },
      maybeSingle: async (): Promise<Read> => {
        if (table === "processing_jobs") {
          return scenario.jobs ?? { data: null, error: null };
        }
        if (table === "matches") {
          return { data: scenario.match ?? personalMatch, error: null };
        }
        if (table === "programs") {
          return scenario.program ?? { data: null, error: null };
        }
        return { data: null, error: null };
      },
    };
    return q;
  };
  const session = {
    auth: {
      getUser: async () => {
        calls.push("auth");
        return { data: { user: { id: "owner" } }, error: null };
      },
    },
    from: (table: string) => {
      calls.push(`from:${table}`);
      return chain(table);
    },
    rpc: async (name: string, args?: unknown) => {
      calls.push(`rpc:${name}`);
      rpcArgs.push(args);
      if (name === "is_program_owner") {
        return { data: scenario.ownsProgram ?? false, error: null };
      }
      return scenario.roster ?? { data: [], error: null };
    },
  };
  const mocks: Record<string, unknown> = {
    "next/server": {
      NextRequest: class {},
      NextResponse: {
        json: (body: unknown, init?: { status?: number }) => ({
          body,
          status: init?.status ?? 200,
        }),
      },
    },
    "next/cache": { revalidatePath: () => {} },
    "@/lib/supabase/server": {
      createClient: async () => {
        calls.push("createClient");
        return session;
      },
    },
    "@/lib/supabase/admin": {
      createAdminClient: () => {
        calls.push("createAdminClient");
        return session;
      },
    },
    "@/lib/services/matches/purge-match-storage": {
      PurgeRefusedError: class extends Error {},
      purgeMatchStorage: async () => {
        calls.push("purge");
      },
    },
    "@/lib/services/matches/release-storage-purge-claim": {
      releaseStoragePurgeClaims: async () => {},
    },
    "@/lib/services/labels/scoring-change": {
      mayChangeScoring: async () => {
        calls.push("mayChangeScoring");
        return scenario.mayChangeScoring ?? false;
      },
    },
    "@/lib/data/match-analysis": { resolveAnalysisStatus, retryWouldRun },
    "@/lib/matches/manage-match": { loadManagedMatch },
    "@/lib/matches/match-type": { isScoutingMatch },
    "@/lib/matches/patch-match": { BACKHANDS, HANDS, normalizeMatchPatch },
    "@/lib/matches/round-options": { takenRoundCodes },
    "@/lib/workspace/active-workspace-server": {
      getWorkspaceContext: async () =>
        scenario.runsScheduleOf
          ? { active: { kind: "team", id: scenario.runsScheduleOf } }
          : null,
    },
    "@/lib/workspace/types": {
      canManageTeamSchedule: () => scenario.runsScheduleOf !== undefined,
    },
    "@/lib/data/roster-shared": { rosterPlayerOptions },
    "@/lib/services/match-video/access": { isUuid },
    "@/lib/services/match-video/http": { isPlainObject },
  };
  const code = ts.transpileModule(
    readFileSync("src/app/api/matches/[matchId]/route.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const m = {
    exports: {} as { GET: Handler; PATCH: Handler; DELETE: Handler },
  };
  new Function("require", "module", "exports", code)(
    (name: string) => {
      if (!(name in mocks)) throw new Error(`unmocked import: ${name}`);
      return mocks[name];
    },
    m,
    m.exports,
  );

  const ctx = (matchId: string) => ({ params: Promise.resolve({ matchId }) });
  /** A request whose `json()` answers `body`, or throws when it is `THROWS`. */
  const req = (body: unknown) => ({
    json: async () => {
      if (body === THROWS) throw new SyntaxError("Unexpected token");
      return body;
    },
  });
  return {
    calls,
    updates,
    rpcArgs,
    GET: (matchId = MATCH_ID) => m.exports.GET({}, ctx(matchId)),
    PATCH: (body: unknown, matchId = MATCH_ID) =>
      m.exports.PATCH(req(body), ctx(matchId)),
    DELETE: (matchId = MATCH_ID) => m.exports.DELETE({}, ctx(matchId)),
  };
}

const THROWS = Symbol("invalid JSON");

// Keep the route's serverError logging out of the test output.
const originalConsoleError = console.error;
test.beforeEach(() => {
  console.error = () => {};
});
test.afterEach(() => {
  console.error = originalConsoleError;
});

/* ---------------------------------------------------------------- ids */

const MALFORMED_IDS = [
  "not-a-uuid",
  "",
  "../../etc/passwd",
  `${MATCH_ID}x`,
  "5b0c7a52-3f4e-4d7a-9a41-0f2d6c1e8bzz",
];

for (const method of ["GET", "PATCH", "DELETE"] as const) {
  test(`${method} answers 404 for a malformed id before any Supabase call`, async () => {
    for (const id of MALFORMED_IDS) {
      const h = harness();
      const response =
        method === "PATCH"
          ? await h.PATCH({ tournament_name: "Open" }, id)
          : await h[method](id);
      expect(response.status, id).toBe(404);
      expect(response.body, id).toEqual({ error: "Not found" });
      expect(h.calls, id).toEqual([]);
    }
  });
}

test("a well-formed id still reaches the lookup", async () => {
  const h = harness();
  const response = await h.GET();
  expect(response.status).toBe(200);
  expect(h.calls).toContain("from:matches");
});

/* ------------------------------------------------- who manages a match */

const FILM = {
  ...personalMatch,
  program_id: PROGRAM_ID,
  scouting: true,
  created_by: "coach",
};

for (const [who, scenario, allowed] of [
  ["the owner on a coach's film", { match: FILM, ownsProgram: true }, true],
  ["other staff on a coach's film", { match: FILM }, false],
  [
    "the owner on a coach's team match",
    { match: { ...FILM, scouting: false }, ownsProgram: true },
    false,
  ],
  [
    "anyone on another person's match",
    { match: { ...personalMatch, created_by: "coach" }, ownsProgram: true },
    false,
  ],
] as const) {
  test(`${who} ${allowed ? "may" : "may not"} read, save and delete it`, async () => {
    const read = harness(scenario);
    expect((await read.GET()).status).toBe(allowed ? 200 : 404);
    const save = harness(scenario);
    const saved = await save.PATCH({ tournament_name: "Open" });
    expect(saved.status).toBe(allowed ? 200 : 404);
    expect(save.calls.includes("update:matches")).toBe(allowed);
    const remove = harness(scenario);
    await remove.DELETE();
    expect(remove.calls.includes("purge")).toBe(allowed);
    expect(remove.calls.includes("delete:matches")).toBe(allowed);
  });
}

/* ------------------------------------------------------------- bodies */

for (const [label, body] of [
  ["null", null],
  ["42", 42],
  ['"x"', "x"],
  ["[]", []],
  ["unparseable JSON", THROWS],
] as const) {
  test(`PATCH answers 400 for a ${label} body, before any read`, async () => {
    const h = harness();
    const response = await h.PATCH(body);
    expect(response.status).toBe(400);
    // The dialog's `{ error, field }` shape — no field for a body refusal.
    expect(response.body).toEqual({ error: "Invalid JSON body" });
    expect(h.calls).toEqual(["createClient", "auth"]);
  });
}

test("PATCH still answers a rule refusal as { error, field }", async () => {
  const h = harness();
  const response = await h.PATCH({ player1_name: "  " });
  expect(response.status).toBe(400);
  expect(response.body).toEqual({
    error: "Enter your player's name.",
    field: "player1_name",
  });
});

/* ------------------------------------------------ analysis read errors */

test("PATCH answers 500 when the analysis read fails, and writes nothing", async () => {
  const h = harness({ jobs: { data: null, error: { message: RAW } } });
  // A false "not analysed" would unlock the format and player edits.
  const response = await h.PATCH({ tournament_name: "Open" });
  expect(response.status).toBe(500);
  expect(response.body).toEqual({ error: "Could not load the match" });
  expect(JSON.stringify(response.body)).not.toContain(RAW);
  expect(h.calls).not.toContain("update:matches");
});

test("GET answers 500 when the analysis read fails", async () => {
  const h = harness({ jobs: { data: null, error: { message: RAW } } });
  const response = await h.GET();
  expect(response.status).toBe(500);
  expect(response.body).toEqual({ error: "Could not load the match" });
});

test("PATCH saves when the analysis read succeeds with no job", async () => {
  const h = harness();
  const response = await h.PATCH({ tournament_name: "Open" });
  expect(response.status).toBe(200);
  expect(h.calls).toContain("update:matches");
});

/* ------------------------------------------- ad scoring awaiting a retry */

const FAILED_JOB: Read = {
  data: { status: "failed", derivation_version: null },
  error: null,
};
const FAILED_ROW = {
  id: "j-1",
  status: "failed",
  created_by: "owner",
  error_code: null,
  error_category: null,
  error_step: null,
  video_object_key: "video.mp4",
  start_time_seconds: 0,
  end_time_seconds: 60,
  resubmitted_from_job_id: null,
};
const ONLY_FAILED: Read = { data: [FAILED_ROW], error: null };
const FORMAT_PATCH = { format: { ad_scoring: true } };

test("PATCH takes ad scoring on a retryable analysis, and GET says so", async () => {
  const h = harness({ jobs: FAILED_JOB, allJobs: ONLY_FAILED });
  expect((await h.PATCH(FORMAT_PATCH)).status).toBe(200);
  expect(h.calls).toContain("update:matches");
  const read = harness({ jobs: FAILED_JOB, allJobs: ONLY_FAILED });
  expect((await read.GET()).body).toMatchObject({ awaitingRetry: true });
});

test("the match's jobs are read with the service role, whoever made them", async () => {
  const h = harness({
    jobs: FAILED_JOB,
    allJobs: {
      data: [
        FAILED_ROW,
        { ...FAILED_ROW, id: "j-0", status: "completed", created_by: "admin" },
      ],
      error: null,
    },
  });
  expect((await h.PATCH(FORMAT_PATCH)).status).toBe(400);
  expect(h.calls).toContain("createAdminClient");
  expect(h.calls).not.toContain("update:matches");
});

test("PATCH refuses ad scoring when no retry could run", async () => {
  const h = harness({
    jobs: FAILED_JOB,
    allJobs: {
      data: [{ ...FAILED_ROW, error_category: "invalid_input" }],
      error: null,
    },
  });
  expect((await h.PATCH(FORMAT_PATCH)).status).toBe(400);
  expect(h.calls).not.toContain("update:matches");
});

const COMPLETED_JOB: Read = {
  data: { status: "completed", derivation_version: "v1" },
  error: null,
};

test("GET offers Scoring on an analysed match to who may check it, and PATCH still refuses it", async () => {
  const offered = async (scenario: Parameters<typeof harness>[0]) =>
    (
      (await harness(scenario).GET()).body as {
        canChangeScoring: boolean;
      }
    ).canChangeScoring;
  const may = { jobs: COMPLETED_JOB, mayChangeScoring: true };
  expect(await offered(may)).toBe(true);
  expect(await offered({ jobs: COMPLETED_JOB })).toBe(false);
  // Verified by Advantage: locked, whoever asks.
  expect(
    await offered({ ...may, match: { ...personalMatch, verified: true } }),
  ).toBe(false);
  // Nothing analysed yet: nothing to count again, and nothing is read for it.
  const none = harness({ mayChangeScoring: true });
  await none.GET();
  expect(none.calls).not.toContain("mayChangeScoring");

  const h = harness(may);
  expect((await h.PATCH(FORMAT_PATCH)).status).toBe(400);
  expect(h.calls).not.toContain("update:matches");
});

test("PATCH refuses ad scoring while an analysis is running", async () => {
  const h = harness({
    jobs: {
      data: { status: "processing", derivation_version: null },
      error: null,
    },
  });
  expect((await h.PATCH(FORMAT_PATCH)).status).toBe(400);
  expect(h.calls).not.toContain("update:matches");
});

test("a failed read of the match's jobs answers 500, never an unlocked format", async () => {
  const failing = { data: null, error: { message: RAW } };
  const patched = harness({ jobs: FAILED_JOB, allJobs: failing });
  expect((await patched.PATCH(FORMAT_PATCH)).status).toBe(500);
  expect(patched.calls).not.toContain("update:matches");
  const read = harness({ jobs: FAILED_JOB, allJobs: failing });
  expect((await read.GET()).status).toBe(500);
});

/* -------------------------------------------------- roster read errors */

test("PATCH answers 500 when the roster read fails, not the off-roster 400", async () => {
  const h = harness({
    match: { ...personalMatch, program_id: PROGRAM_ID },
    roster: { data: null, error: { message: RAW } },
  });
  const response = await h.PATCH({ player1_id: PICKED_PLAYER });
  expect(response.status).toBe(500);
  expect(response.body).toEqual({ error: "Could not load the roster" });
  expect(h.calls).not.toContain("update:matches");
});

/* ------------------------------------------------ the opponent's team */

const OPPONENT_PROGRAM = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const teamRow = { ...personalMatch, program_id: PROGRAM_ID };

test("PATCH answers 422 with a code for a program that is not in the directory", async () => {
  const h = harness({ match: teamRow });
  const response = await h.PATCH({
    opponent_program_id: OPPONENT_PROGRAM,
    opponent_school: null,
  });
  expect(response.status).toBe(422);
  expect(response.body).toMatchObject({
    code: "opponent_program_not_found",
    field: "opponent_program_id",
  });
  expect(h.calls).toContain("from:programs");
  expect(h.calls).not.toContain("update:matches");
});

test("PATCH answers 500, not a refusal, when the program read fails", async () => {
  const h = harness({
    match: teamRow,
    program: { data: null, error: { message: RAW } },
  });
  const response = await h.PATCH({ opponent_program_id: OPPONENT_PROGRAM });
  expect(response.status).toBe(500);
  expect(response.body).toEqual({ error: "Could not check their team" });
  expect(h.calls).not.toContain("update:matches");
});

test("PATCH saves a program the directory holds", async () => {
  const h = harness({
    match: teamRow,
    program: { data: { id: OPPONENT_PROGRAM }, error: null },
  });
  const response = await h.PATCH({
    opponent_program_id: OPPONENT_PROGRAM,
    opponent_school: null,
  });
  expect(response.status).toBe(200);
  expect(h.calls).toContain("update:matches");
});

test("PATCH refuses both team keys set as a 400 with the field and a code", async () => {
  const h = harness({ match: teamRow });
  const response = await h.PATCH({
    opponent_program_id: OPPONENT_PROGRAM,
    opponent_school: "Meridian State",
  });
  expect(response.status).toBe(400);
  expect(response.body).toMatchObject({
    field: "opponent_school",
    code: "opponent_team_exclusive",
  });
  expect(h.calls).not.toContain("from:programs");
  expect(h.calls).not.toContain("update:matches");
});

test("PATCH that does not name the team never reads the directory", async () => {
  const h = harness({ match: teamRow });
  const response = await h.PATCH({ player2_name: "Goodman" });
  expect(response.status).toBe(200);
  expect(h.calls).not.toContain("from:programs");
});

/* ------------------------------------------------------- scouting film */

/** Film of two outside players: a team row with no roster seat and no line. */
const scoutingRow = {
  ...personalMatch,
  program_id: PROGRAM_ID,
  player1_id: null,
  player1_name: "Lucia Ortega",
  player2_name: "Elin Lindqvist",
  scouting: true,
};

for (const key of [
  "player1_id",
  "player2_id",
  "event_entry_id",
  "opponent_player_id",
]) {
  test(`PATCH refuses ${key} on scouting film with a sentence and a code, never a 500`, async () => {
    const h = harness({
      match: scoutingRow,
      // A roster that would accept the pick: the refusal is not the roster's.
      roster: {
        data: [
          { player_id: PICKED_PLAYER, first_name: "Ana", last_name: "Ace" },
        ],
        error: null,
      },
    });
    const response = await h.PATCH({
      [key]: PICKED_PLAYER,
      tournament_name: "Open",
    });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: "scouting_no_roster_seat",
      field: key,
    });
    expect(String(response.body.error)).toMatch(/scouting film/);
    expect(h.calls).not.toContain("rpc:program_roster_full");
    expect(h.calls).not.toContain("update:matches");
  });
}

test("PATCH still saves a scouting match's other details, both names included", async () => {
  const h = harness({ match: scoutingRow });
  const response = await h.PATCH({
    tournament_name: "Fall Invitational",
    date: "2026-11-02",
    player_hand: "left",
    // The same people, respelled: their scouted ids stay.
    player1_name: "  lucia   ortega ",
    player2_name: "Elin Lindqvist",
  });
  expect(response.status).toBe(200);
  expect(h.updates).toHaveLength(1);
  expect(h.updates[0]).toMatchObject({
    tournament_name: "Fall Invitational",
    date: "2026-11-02T12:00:00",
    player_hand: "left",
    player1_name: "lucia   ortega",
    player2_name: "Elin Lindqvist",
  });
  expect(h.updates[0]).not.toHaveProperty("scouted_player1_id");
  expect(h.updates[0]).not.toHaveProperty("scouted_player2_id");
  expect(h.updates[0]).not.toHaveProperty("player1_id");
});

test("renaming a scouting seat clears that seat's scouted id, and only that seat's", async () => {
  const one = harness({ match: scoutingRow });
  expect((await one.PATCH({ player1_name: "Marta Ruiz" })).status).toBe(200);
  expect(one.updates[0]).toMatchObject({
    player1_name: "Marta Ruiz",
    scouted_player1_id: null,
  });
  expect(one.updates[0]).not.toHaveProperty("scouted_player2_id");

  const two = harness({ match: scoutingRow });
  expect((await two.PATCH({ player2_name: "Marta Ruiz" })).status).toBe(200);
  expect(two.updates[0]).toMatchObject({
    player2_name: "Marta Ruiz",
    scouted_player2_id: null,
  });
  expect(two.updates[0]).not.toHaveProperty("scouted_player1_id");

  // A played match renamed the same way writes no scouting column at all.
  const played = harness({ match: { ...personalMatch, player2_name: "A" } });
  expect((await played.PATCH({ player2_name: "B" })).status).toBe(200);
  expect(played.updates[0]).toEqual({ player2_name: "B", private: true });
});

test("player 1's school: the directory is asked, then the player is recorded there", async () => {
  const missing = harness({ match: scoutingRow });
  const refused = await missing.PATCH({ player1_program_id: OPPONENT_PROGRAM });
  expect(refused.status).toBe(422);
  expect(refused.body).toMatchObject({
    code: "player1_program_not_found",
    field: "player1_program_id",
  });
  expect(missing.calls).not.toContain("update:matches");

  const saved = harness({
    match: scoutingRow,
    program: { data: { id: OPPONENT_PROGRAM }, error: null },
    roster: { data: "new-scouted-id" as never, error: null },
  });
  expect(
    (await saved.PATCH({ player1_program_id: OPPONENT_PROGRAM })).status,
  ).toBe(200);
  expect(saved.calls).toContain("rpc:record_scouted_player");
  expect(saved.updates[0]).toMatchObject({
    player1_program_id: OPPONENT_PROGRAM,
    player1_school: null,
    scouted_player1_id: "new-scouted-id",
  });
});

test("a renamed scouting seat is recorded under the new name, and a failure leaves it name-only", async () => {
  // The harness answers every database call with one result.
  const saved = harness({
    match: scoutingRow,
    roster: { data: "new-scouted-id" as never, error: null },
  });
  expect((await saved.PATCH({ player1_name: "Lucia Ortegas" })).status).toBe(
    200,
  );
  expect(saved.calls).toContain("rpc:record_scouted_player");
  expect(saved.updates[0]).toMatchObject({
    player1_name: "Lucia Ortegas",
    scouted_player1_id: "new-scouted-id",
  });

  const refused = harness({
    match: scoutingRow,
    roster: { data: null as never, error: { message: "no" } as never },
  });
  expect((await refused.PATCH({ player1_name: "Lucia Ortegas" })).status).toBe(
    200,
  );
  expect(refused.updates[0]).toMatchObject({ scouted_player1_id: null });

  // Not a rename, or at our own school: no call.
  const same = harness({ match: scoutingRow });
  await same.PATCH({ player1_name: "lucia ortega" });
  expect(same.calls).not.toContain("rpc:record_scouted_player");
  const own = harness({
    match: { ...scoutingRow, player1_program_id: PROGRAM_ID } as never,
  });
  await own.PATCH({ player1_name: "Somebody Else" });
  expect(own.calls).not.toContain("rpc:record_scouted_player");
  expect(own.updates[0]).toMatchObject({ scouted_player1_id: null });
});

const RECORDED = { data: "recorded-id" as never, error: null };
const OTHER_SCHOOL = "99999999-0a1b-4c2d-8e3f-405162738495";

/** Both seats named at a school, neither recorded. */
const unrecordedRow = {
  ...scoutingRow,
  scouted_player1_id: null,
  scouted_player2_id: null,
  player1_school: "Harbor College",
  opponent_program_id: OTHER_SCHOOL,
  player_hand: "left",
  player_backhand: "one-handed",
  opponent_hand: "right",
  opponent_backhand: null,
};

test("a seat left unrecorded is recorded by any save, with that seat's styles", async () => {
  const h = harness({ match: unrecordedRow, roster: RECORDED });
  // The same values again, as the dialog sends them; one style answered now.
  const response = await h.PATCH({
    player1_name: "Lucia Ortega",
    player2_name: "Elin Lindqvist",
    opponent_backhand: "two-handed",
  });
  expect(response.status).toBe(200);
  expect(h.rpcArgs).toEqual([
    {
      p_program_id: PROGRAM_ID,
      p_first_name: "Lucia",
      p_last_name: "Ortega",
      p_school_program_id: null,
      p_school: "Harbor College",
      p_hand: "left",
      p_backhand: "one-handed",
    },
    {
      p_program_id: PROGRAM_ID,
      p_first_name: "Elin",
      p_last_name: "Lindqvist",
      p_school_program_id: OTHER_SCHOOL,
      p_school: null,
      p_hand: "right",
      p_backhand: "two-handed",
    },
  ]);
  expect(h.updates[0]).toMatchObject({
    scouted_player1_id: "recorded-id",
    scouted_player2_id: "recorded-id",
  });
});

test("a body that changes nothing still records an unrecorded seat, and only then saves", async () => {
  const healed = harness({ match: unrecordedRow, roster: RECORDED });
  expect((await healed.PATCH({})).status).toBe(200);
  expect(healed.updates[0]).toEqual({
    private: true,
    scouted_player1_id: "recorded-id",
    scouted_player2_id: "recorded-id",
  });

  // Best-effort: a failed call saves the rest and writes no id.
  const failed = harness({
    match: unrecordedRow,
    roster: { data: null, error: { message: "no" } },
  });
  expect((await failed.PATCH({ court_type: "clay" })).status).toBe(200);
  expect(failed.updates[0]).toEqual({ court_type: "clay", private: true });

  for (const match of [
    // Recorded already.
    { ...unrecordedRow, scouted_player1_id: "a", scouted_player2_id: "b" },
    // Our own school, and no school at all.
    {
      ...unrecordedRow,
      player1_program_id: PROGRAM_ID,
      player1_school: null,
      opponent_program_id: null,
    },
    // Not scouting, and film outside a team.
    { ...unrecordedRow, scouting: false },
    { ...unrecordedRow, program_id: null },
  ]) {
    const h = harness({ match, roster: RECORDED });
    const response = await h.PATCH({});
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Nothing to save." });
    expect(h.calls).not.toContain("rpc:record_scouted_player");
    expect(h.updates).toEqual([]);
  }
});

test("a style the record refuses is sent as none", async () => {
  const h = harness({
    match: {
      ...unrecordedRow,
      scouted_player2_id: "b",
      player_hand: "Ambidextrous",
    },
    roster: RECORDED,
  });
  await h.PATCH({ court_type: "clay" });
  expect(h.rpcArgs).toEqual([
    expect.objectContaining({ p_hand: null, p_backhand: "one-handed" }),
  ]);
  expect(h.updates[0]).not.toHaveProperty("scouted_player2_id");
});

test("GET never offers a line to scouting film, and still does to a played team match", async () => {
  const film = await harness({
    match: scoutingRow,
    runsScheduleOf: PROGRAM_ID,
  }).GET();
  expect(film.status).toBe(200);
  expect(film.body.canAttach).toBe(false);

  const played = await harness({
    match: { ...scoutingRow, scouting: false, player1_id: "owner" },
    runsScheduleOf: PROGRAM_ID,
  }).GET();
  expect(played.body.canAttach).toBe(true);
});

test("the route reads `scouting` with the match, so the rules above have it", () => {
  const source = readFileSync("src/app/api/matches/[matchId]/route.ts", "utf8");
  expect(source).toMatch(/const MATCH_COLUMNS =\s*"[^"]*\bscouting\b/);
  // Without these two every recorded seat would read as unrecorded.
  for (const column of ["scouted_player1_id", "scouted_player2_id"])
    expect(source).toMatch(
      new RegExp(`const MATCH_COLUMNS =\\s*"[^"]*\\b${column}\\b`),
    );
});
