import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import {
  OTHER_ADMIN_REFUSAL,
  coversStoredWindow,
  isUnfinishedUpload,
  type RecoveryJob,
} from "@/lib/admin/uploads/recovery";
import { restartAdminMatchVideo } from "@/lib/services/programs/admin-video-restart";

const MATCH = "4450d182-7bca-4b4c-8253-0154ce9ef8f6";

function harness(
  check: { ok: true; id: string } | { ok: false; status: 401 | 403 },
  answer: { data?: unknown; error?: { message: string } },
) {
  const calls: unknown[] = [];
  const deps = {
    checkAdmin: async () => check,
    createAdminClient: () => ({
      rpc: async (name: string, args: unknown) => {
        calls.push([name, args]);
        return { data: answer.data ?? null, error: answer.error ?? null };
      },
    }),
  } as unknown as Parameters<typeof restartAdminMatchVideo>[1];
  return {
    calls,
    run: (input: unknown) => restartAdminMatchVideo(input, deps),
  };
}
const admin = { ok: true as const, id: "admin" };

test("a restart takes the match id alone and the session's actor", async () => {
  const h = harness(admin, { data: { jobId: "new", matchId: MATCH } });
  expect(
    await h.run({ matchId: MATCH.toUpperCase(), jobId: "x", actorId: "y" }),
  ).toMatchObject({ ok: true, jobId: "new" });
  expect(h.calls).toEqual([
    ["admin_restart_video_upload", { p_actor_id: "admin", p_match_id: MATCH }],
  ]);
});

test("nobody but an admin, and nothing but a match id, reaches the database", async () => {
  for (const status of [401, 403] as const) {
    const h = harness({ ok: false, status }, {});
    expect(await h.run({ matchId: MATCH })).toMatchObject({
      ok: false,
      status,
    });
    expect(h.calls).toEqual([]);
  }
  for (const input of [null, "x", {}, { matchId: "nope" }]) {
    const h = harness(admin, {});
    expect(await h.run(input)).toMatchObject({ ok: false, status: 400 });
    expect(h.calls).toEqual([]);
  }
});

test("a known refusal reads as its sentence; anything else stays out of the answer", async () => {
  const known = harness(admin, { error: { message: "actor-mismatch" } });
  expect(await known.run({ matchId: MATCH })).toMatchObject({
    status: 400,
    message: OTHER_ADMIN_REFUSAL,
  });
  const unknown = harness(admin, { error: { message: "secret sql detail" } });
  const result = await unknown.run({ matchId: MATCH });
  expect(result).toMatchObject({ ok: false, status: 500 });
  expect(JSON.stringify(result)).not.toContain("secret");
});

test("only an upload with no stored video can be picked again", () => {
  const job: RecoveryJob = {
    status: "uploading",
    external_job_id: null,
    submitted_at: null,
    vendor_request: null,
    attempt_count: 0,
  };
  for (const status of ["pending", "uploading", "failed"])
    expect(isUnfinishedUpload({ ...job, status })).toBe(true);
  for (const status of ["uploaded", "submitting", "queued", "completed", null])
    expect(isUnfinishedUpload({ ...job, status })).toBe(false);
  for (const sent of [
    { external_job_id: "v" },
    { submitted_at: "2026-11-30" },
    { vendor_request: {} },
    { attempt_count: 1 },
  ])
    expect(isUnfinishedUpload({ ...job, ...sent, status: "failed" })).toBe(
      false,
    );
});

test("a file shorter than the stored trim is another video", () => {
  expect(coversStoredWindow(8834, 8833.59)).toBe(true);
  expect(coversStoredWindow(8833, 8833.59)).toBe(true);
  expect(coversStoredWindow(8800, 8833.59)).toBe(false);
});

test("a team's console upload finishes on the wizard's own screen, with no full load out of it", () => {
  const flow = readFileSync(
    resolve(
      "src/components/dashboard/matches/new-match-wizard/UploadMatchFlow.tsx",
    ),
    "utf8",
  );
  expect(flow).not.toContain("Return to uploads");
  expect(flow).not.toContain("!admin.context.owner");
  expect(flow).toContain("reuploadHref: adminResumeUploadHref");
});
