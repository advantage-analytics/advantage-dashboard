import { test, expect } from "@playwright/test";
import { submitAdminMatchVideo } from "@/lib/services/programs/admin-video-submission";
import type { AdminUploadContext } from "@/lib/data/admin-upload-server";
import type { AdminCheck } from "@/lib/services/programs/admin-guard";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  operationId: id(1),
  itemId: id(2),
  programId: id(3),
  playerId: id(4),
  opponentName: "Opponent",
  score: {
    player1: [6, 7],
    player2: [4, 6],
    player1_tiebreaks: [null, 7],
    player2_tiebreaks: [null, 4],
  },
  date: "2026-09-15",
  courtType: "Hard",
  bestOf: 3,
  startSeconds: 90,
  endSeconds: 4000,
  initialTopPlayerIsPlayer1: false,
  adScoring: true,
  fixedCamera: false,
};
/**
 * `authorized`: `true` an admin session, `false` a signed-in non-admin (403),
 * `401` no session at all.
 */
function harness(
  authorized: boolean | 401 = true,
  program = id(3),
  rpcError: string | null = null,
  teamWriteError: string | null = null,
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return rpcError
        ? { data: null, error: { message: rpcError } }
        : { data: { match_id: id(5), job_id: id(6) }, error: null };
    },
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => ({
        eq: (_: string, matchId: string) => ({
          eq: (__: string, programId: string) => ({
            // Only onto a match with no team yet: both columns `is null`.
            is: (first: string) => ({
              is: async (second: string) => {
                calls.push({
                  name: `update:${table}`,
                  args: { values, matchId, programId, unset: [first, second] },
                });
                return {
                  error: teamWriteError ? { message: teamWriteError } : null,
                };
              },
            }),
          }),
        }),
      }),
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              program_id: program,
              player1_name: "Athlete",
              player2_name: "Opponent",
              score: input.score,
              match_type: "Singles",
            },
            error: null,
          }),
        }),
      }),
    }),
  };
  const deps = {
    checkAdmin: async (): Promise<AdminCheck> =>
      authorized === true
        ? { ok: true, id: id(9) }
        : { ok: false, status: authorized === 401 ? 401 : 403 },
    createAdminClient: () =>
      client as unknown as ReturnType<
        typeof import("@/lib/supabase/admin").createAdminClient
      >,
    getAdminUploadContext: async () => ({
      ok: true as const,
      context: {
        actorId: id(9),
        workspace: { canSubmitVideo: true, programStatus: "active" },
        roster: [{ playerId: id(4), name: "Athlete", userId: null }],
      } as AdminUploadContext,
    }),
  };
  return { deps, calls };
}
test("video admission uses session actor and preserves score tiebreaks and false answers", async () => {
  const h = harness();
  expect(await submitAdminMatchVideo(input, h.deps)).toMatchObject({
    ok: true,
    matchId: id(5),
    jobId: id(6),
  });
  expect(h.calls).toEqual([
    {
      name: "admin_submit_match_video",
      args: expect.objectContaining({
        p_actor_id: id(9),
        p_program_id: id(3),
        p_request: expect.objectContaining({
          score: input.score,
          initialTopPlayerIsPlayer1: false,
          fixedCamera: false,
        }),
      }),
    },
  ]);
});
test("nonadmins and forged actors cannot reach privileged mutation", async () => {
  const h = harness(false);
  expect((await submitAdminMatchVideo(input, h.deps)).ok).toBe(false);
  expect(h.calls).toEqual([]);
  const admin = harness();
  expect(
    (await submitAdminMatchVideo({ ...input, actorId: id(8) }, admin.deps)).ok,
  ).toBe(false);
  expect(admin.calls).toEqual([]);
});
test("refusals carry the status the route answers: 401 no session, 403 not an admin, 400 a bad request", async () => {
  const anonymous = harness(401);
  expect(await submitAdminMatchVideo(input, anonymous.deps)).toEqual({
    ok: false,
    status: 401,
    message: "Administrator access is required.",
  });
  const member = harness(false);
  expect(await submitAdminMatchVideo(input, member.deps)).toMatchObject({
    ok: false,
    status: 403,
  });
  const bad = harness();
  expect(
    await submitAdminMatchVideo({ ...input, startSeconds: -1 }, bad.deps),
  ).toMatchObject({ ok: false, status: 400 });
  expect([anonymous.calls, member.calls, bad.calls]).toEqual([[], [], []]);
});
test("approval is not asked of the console: only a suspended program is refused", async () => {
  for (const [programStatus, canSubmitVideo] of [
    ["unclaimed", true],
    ["claim_pending", true],
    ["suspended", false],
  ] as const) {
    const h = harness();
    const base = await h.deps.getAdminUploadContext();
    h.deps.getAdminUploadContext = async () => ({
      ok: true as const,
      context: {
        ...base.context,
        workspace: { canSubmitVideo, programStatus },
      } as AdminUploadContext,
    });
    const answer = await submitAdminMatchVideo(input, h.deps);
    expect(answer.ok).toBe(canSubmitVideo);
    expect(h.calls.length).toBe(canSubmitVideo ? 1 : 0);
    if (!answer.ok) expect(answer.message).toContain("suspended");
  }
});
test("a refused reservation answers a sentence, never the RPC's own text", async () => {
  const h = harness(true, id(3), 'duplicate key value violates "secret_idx"');
  const answer = await submitAdminMatchVideo(input, h.deps);
  expect(answer).toEqual({
    ok: false,
    status: 400,
    message: "Could not reserve this video.",
  });
  expect(JSON.stringify(answer)).not.toContain("secret_idx");
});
test("invalid or missing video answers refuse before job admission", async () => {
  for (const changes of [
    { fixedCamera: null },
    { adScoring: undefined },
    { initialTopPlayerIsPlayer1: null },
    { startSeconds: -1 },
    { endSeconds: 0 },
    { playerId: id(44) },
  ]) {
    const h = harness();
    expect(
      (await submitAdminMatchVideo({ ...input, ...changes }, h.deps)).ok,
    ).toBe(false);
    expect(h.calls).toEqual([]);
  }
});
test("attachment reads protected scores and rejects replacements or wrong program", async () => {
  const attachment = {
    operationId: id(1),
    itemId: id(2),
    programId: id(3),
    matchId: id(5),
    fingerprint: "a".repeat(32),
    startSeconds: 90,
    endSeconds: 4000,
    initialTopPlayerIsPlayer1: false,
    adScoring: true,
    fixedCamera: false,
  };
  const h = harness();
  expect((await submitAdminMatchVideo(attachment, h.deps)).ok).toBe(true);
  expect(h.calls[0].args).toMatchObject({
    p_match_id: id(5),
    p_fingerprint: "a".repeat(32),
    p_request: { score: null, playerId: null },
  });
  const wrong = harness(true, id(8));
  expect((await submitAdminMatchVideo(attachment, wrong.deps)).ok).toBe(false);
  expect(wrong.calls).toEqual([]);
  const replacement = harness();
  expect(
    (
      await submitAdminMatchVideo(
        { ...attachment, score: input.score },
        replacement.deps,
      )
    ).ok,
  ).toBe(false);
  expect(replacement.calls).toEqual([]);
});

test("video admission preserves wizard court labels and permits unanswered optional surface", async () => {
  for (const court of [
    null,
    "",
    "Outdoor Hard Court",
    "Indoor Hard Court",
    "Clay Court",
    "Grass Court",
  ]) {
    const h = harness();
    expect(
      (await submitAdminMatchVideo({ ...input, courtType: court }, h.deps)).ok,
    ).toBe(true);
    expect(
      (h.calls[0].args.p_request as Record<string, unknown>).courtType,
    ).toBe(court || null);
  }
});
test("their team is saved on the new match alone, and refused when malformed or on an attachment", async () => {
  const picked = harness();
  expect(
    (
      await submitAdminMatchVideo(
        { ...input, opponentProgramId: id(7).toUpperCase() },
        picked.deps,
      )
    ).ok,
  ).toBe(true);
  expect(picked.calls.map((c) => c.name)).toEqual([
    "admin_submit_match_video",
    "update:matches",
  ]);
  expect(picked.calls[1].args).toEqual({
    values: { opponent_program_id: id(7), opponent_school: null },
    matchId: id(5),
    programId: id(3),
    unset: ["opponent_program_id", "opponent_school"],
  });
  const typed = harness();
  await submitAdminMatchVideo(
    { ...input, opponentSchool: "  Rival College " },
    typed.deps,
  );
  expect(typed.calls[1].args.values).toEqual({
    opponent_program_id: null,
    opponent_school: "Rival College",
  });
  for (const bad of [
    { opponentProgramId: "not-a-program" },
    { opponentProgramId: id(7), opponentSchool: "Rival College" },
    { opponentSchool: "x".repeat(121) },
    { opponentSchool: 7 },
  ]) {
    const h = harness();
    expect(
      (await submitAdminMatchVideo({ ...input, ...bad }, h.deps)).ok,
      JSON.stringify(bad),
    ).toBe(false);
    expect(h.calls).toEqual([]);
  }
  const attached = harness();
  expect(
    (
      await submitAdminMatchVideo(
        {
          operationId: id(1),
          itemId: id(2),
          programId: id(3),
          matchId: id(5),
          fingerprint: "a".repeat(32),
          startSeconds: 90,
          endSeconds: 4000,
          initialTopPlayerIsPlayer1: false,
          adScoring: true,
          fixedCamera: false,
          opponentSchool: "Rival College",
        },
        attached.deps,
      )
    ).ok,
  ).toBe(false);
  expect(attached.calls).toEqual([]);
});
test("a team that did not save is answered, not a success, and the same operation can be submitted again", async () => {
  const failed = harness(true, id(3), null, "connection reset");
  const answer = await submitAdminMatchVideo(
    { ...input, opponentSchool: "Rival College" },
    failed.deps,
  );
  expect(answer).toMatchObject({
    ok: false,
    status: 500,
    message: expect.stringContaining("their team wasn't"),
  });
  // The job was reserved first; the wizard retries this operation as it is.
  expect(failed.calls.map((c) => c.name)).toEqual([
    "admin_submit_match_video",
    "update:matches",
  ]);
  // Without a team there is no write to fail.
  const none = harness(true, id(3), null, "connection reset");
  expect((await submitAdminMatchVideo(input, none.deps)).ok).toBe(true);
});

/**
 * "Upload for: a player" — the player's personal workspace as the target,
 * billed free (on the administrator) or to the player's own allowance.
 */
function personalHarness(billing: "free" | "player" = "free") {
  const h = harness();
  const resolved: { userId: string; billing: string }[] = [];
  const deps = {
    ...h.deps,
    getAdminUploadContext: async () => {
      throw new Error("a personal target never resolves a program");
    },
    getAdminPersonalUploadContext: async (userId: string, asked: string) => {
      resolved.push({ userId, billing: asked });
      return {
        ok: true as const,
        context: {
          actorId: id(9),
          workspace: { id: userId, kind: "personal", canSubmitVideo: true },
          roster: [],
          owner: { viewer: { id: userId, name: "Elena Vargas" }, billing },
        } as unknown as AdminUploadContext,
      };
    },
  };
  const { programId: _program, ...rest } = input;
  void _program;
  const body = {
    ...rest,
    personalUserId: id(7),
    billing,
    playerId: id(7),
  };
  return { deps, calls: h.calls, resolved, body };
}

test("a player target resolves the personal context and sends owner and billing as identity", async () => {
  for (const billing of ["free", "player"] as const) {
    const h = personalHarness(billing);
    expect(await submitAdminMatchVideo(h.body, h.deps)).toMatchObject({
      ok: true,
      matchId: id(5),
      jobId: id(6),
    });
    expect(h.resolved).toEqual([{ userId: id(7), billing }]);
    expect(h.calls[0]).toEqual({
      name: "admin_submit_match_video",
      args: expect.objectContaining({
        p_actor_id: id(9),
        p_program_id: null,
        p_match_id: null,
        p_request: expect.objectContaining({
          playerId: id(7),
          personalUserId: id(7),
          billing,
          initialTopPlayerIsPlayer1: false,
          adScoring: true,
          fixedCamera: false,
        }),
      }),
    });
  }
});

test("a team request never carries a personal identity", async () => {
  const h = harness();
  await submitAdminMatchVideo(input, h.deps);
  const request = h.calls[0].args.p_request as Record<string, unknown>;
  expect(request).not.toHaveProperty("personalUserId");
  expect(request).not.toHaveProperty("billing");
});

test("both targets, a missing billing, another athlete or an attachment are refused before any write", async () => {
  const cases: Record<string, unknown>[] = [];
  const base = personalHarness();
  cases.push({ ...base.body, programId: id(3) });
  cases.push({ ...base.body, billing: undefined });
  cases.push({ ...base.body, billing: "house" });
  cases.push({ ...input, billing: "free" });
  cases.push({ ...base.body, playerId: id(4) });
  cases.push({
    ...base.body,
    matchId: id(5),
    fingerprint: "a".repeat(64),
    playerId: undefined,
    opponentName: undefined,
    score: undefined,
    date: undefined,
    courtType: undefined,
    bestOf: undefined,
  });
  for (const body of cases) {
    const h = personalHarness();
    const result = await submitAdminMatchVideo(body, h.deps);
    expect(result.ok, JSON.stringify(body)).toBe(false);
    expect(h.calls).toEqual([]);
  }
});

test("the tournament and round reach the stored request, trimmed, and only when answered", async () => {
  const h = harness();
  await submitAdminMatchVideo(
    { ...input, tournamentName: " ITA All-American ", round: "Quarterfinals" },
    h.deps,
  );
  expect(h.calls[0].args.p_request).toMatchObject({
    tournamentName: "ITA All-American",
    round: "Quarterfinals",
  });
  const blank = harness();
  await submitAdminMatchVideo(
    { ...input, tournamentName: "  ", round: null },
    blank.deps,
  );
  expect(blank.calls[0].args.p_request).not.toHaveProperty("tournamentName");
  expect(blank.calls[0].args.p_request).not.toHaveProperty("round");
  for (const bad of [
    { tournamentName: 4 },
    { round: ["F"] },
    { tournamentName: "x".repeat(201) },
  ]) {
    const refused = harness();
    expect(
      (await submitAdminMatchVideo({ ...input, ...bad }, refused.deps)).ok,
    ).toBe(false);
    expect(refused.calls).toEqual([]);
  }
});
