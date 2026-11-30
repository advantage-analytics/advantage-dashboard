import { test } from "node:test";
import assert from "node:assert/strict";
import { id } from "./fixtures/admin-video-harness.mjs";
import { consoleHarness } from "./fixtures/admin-video-console-harness.mjs";

// admin_restart_video_upload: a stopped console upload gets a fresh job for
// the same match, from the request it stored; and the tournament fields.
const migrations = [
  "20261110013000_admin_video_allow_resubmit_chain.sql",
  "20261110063746_admin_video_resubmit_chain_console.sql",
  "20261110074526_admin_video_console_followups.sql",
  "20261130200000_admin_restart_video_upload.sql",
];
async function harness() {
  const h = await consoleHarness(migrations);
  await h.db.exec(`
    alter table processing_jobs add column submitted_at timestamptz;
    alter table processing_jobs add column vendor_request jsonb;
    alter table processing_jobs add column attempt_count integer not null default 0;
    create unique index one_live on processing_jobs(match_id) where status not in ('failed','completed','derivation_failed');
  `);
  const one = async (sql, args = []) => (await h.db.query(sql, args)).rows[0];
  const job = (jobId) =>
    one("select * from processing_jobs where id=$1", [jobId]);
  const stale = (jobId) =>
    h.db.query(
      "update processing_jobs set updated_at=now()-interval '10 minutes' where id=$1",
      [jobId],
    );
  const restart = async (matchId, actor = id(2)) => {
    await h.db.exec("set role service_role");
    try {
      return (
        await one("select admin_restart_video_upload($1,$2) as data", [
          actor,
          matchId,
        ])
      ).data;
    } finally {
      await h.db.exec("reset role");
    }
  };
  return { ...h, one, job, stale, restart };
}
const refuse = (fn, message) =>
  assert.rejects(fn, (e) => e.message.includes(message));

test("a stopped upload gets a new job for the same match, with the stored window back", async () => {
  const h = await harness();
  try {
    const attempt = await h.submit(300);
    // The tab cut the file and died: the row's window is the cut file's.
    await h.setStatus(
      attempt.job_id,
      "uploading",
      ",start_time_seconds=0,end_time_seconds=599.5,billable_seconds=600",
    );
    await h.stale(attempt.job_id);
    const data = await h.restart(attempt.match_id);
    assert.notEqual(data.jobId, attempt.job_id);
    assert.equal(data.matchId, attempt.match_id);
    assert.equal(data.startSeconds, 10);
    assert.equal(data.endSeconds, 610);
    assert.equal(data.initialTopPlayerIsPlayer1, false);

    const old = await h.job(attempt.job_id);
    assert.equal(old.status, "failed");
    const fresh = await h.job(data.jobId);
    assert.equal(fresh.status, "uploading");
    assert.equal(Number(fresh.start_time_seconds), 10);
    assert.equal(Number(fresh.end_time_seconds), 610);
    assert.equal(fresh.billable_seconds, 600);
    assert.equal(fresh.created_by, id(2));
    assert.equal(fresh.resubmitted_from_job_id, null);

    const item = await h.one(
      "select * from admin_upload_submission_items where operation_id=$1",
      [id(300)],
    );
    assert.equal(item.status, "succeeded");
    assert.equal(item.processing_job_id, data.jobId);
    assert.equal(item.error_code, null);
    assert.equal(item.result.state, "uploading");
    const reserved = await h.one(
      "select job_id from admin_video_attempts where match_id=$1",
      [attempt.match_id],
    );
    assert.equal(reserved.job_id, data.jobId);
    // The new job drives the attempt from here.
    await h.setStatus(data.jobId, "uploaded");
    await refuse(() => h.restart(attempt.match_id), "upload-finished");
    const after = await h.one(
      "select result from admin_upload_submission_items where operation_id=$1",
      [id(300)],
    );
    assert.equal(after.result.state, "uploaded");
  } finally {
    await h.db.close();
  }
});

test("a failed upload restarts at once, again and again; a moving one does not", async () => {
  const h = await harness();
  try {
    const { match_id, job_id } = await h.submit(300);
    await h.db.query(
      "update processing_jobs set updated_at=now() where id=$1",
      [job_id],
    );
    await refuse(() => h.restart(match_id), "upload-running");
    assert.equal((await h.job(job_id)).status, "uploading");
    await h.setStatus(job_id, "failed", ",error_message='stopped'");
    const second = await h.restart(match_id);
    assert.equal((await h.job(job_id)).error_message, "stopped");
    await h.setStatus(second.jobId, "failed");
    const third = await h.restart(match_id);
    assert.notEqual(third.jobId, second.jobId);
    // And it can still be abandoned.
    await h.reconcile(300);
    assert.equal((await h.job(third.jobId)).status, "failed");
  } finally {
    await h.db.close();
  }
});

test("refuses strangers, finished uploads, competing jobs and held quota, changing nothing", async () => {
  const h = await harness();
  try {
    const { match_id, job_id } = await h.submit(300);
    await h.stale(job_id);
    await refuse(() => h.restart(match_id, id(3)), "admin-required");
    await refuse(() => h.restart(match_id, id(1)), "actor-mismatch");
    await refuse(() => h.restart(id(20)), "attempt-missing");

    await h.setStatus(job_id, "failed", ",attempt_count=1");
    await refuse(() => h.restart(match_id), "upload-finished");
    await h.setStatus(job_id, "failed", ",attempt_count=0,submitted_at=now()");
    await refuse(() => h.restart(match_id), "upload-finished");
    await h.setStatus(job_id, "failed", ",submitted_at=null");

    await h.db.query(
      "insert into processing_usage(job_id,released) values($1,false)",
      [job_id],
    );
    await refuse(() => h.restart(match_id), "quota-held");
    await h.db.query("update processing_usage set released=true");

    await h.insertJob(id(500), match_id, job_id, "processing");
    await refuse(() => h.restart(match_id), "attempt-active");
    await h.setStatus(id(500), "failed");

    await h.db.query("update programs set status='suspended' where id=$1", [
      id(10),
    ]);
    await refuse(() => h.restart(match_id), "program-inactive");
    const count = await h.one(
      "select count(*)::int n from processing_jobs where match_id=$1",
      [match_id],
    );
    assert.equal(count.n, 2);
  } finally {
    await h.db.close();
  }
});

test("only the service role may call it", async () => {
  const h = await harness();
  try {
    for (const role of ["anon", "authenticated"]) {
      const row = await h.one(
        "select has_function_privilege($1,'public.admin_restart_video_upload(uuid,uuid)','execute') ok",
        [role],
      );
      assert.equal(row.ok, false);
    }
  } finally {
    await h.db.close();
  }
});

test("a new console match keeps the tournament and round when given, and null when not", async () => {
  const h = await harness();
  try {
    await h.db.exec(
      "alter table admin_upload_submissions add column billing text; alter table users add column email text;",
    );
    await h.load("20261130200100_admin_video_tournament_round.sql");
    const named = async (op, extra) => {
      await h.db.exec("set role service_role");
      const { data } = await h.one(
        "select admin_submit_match_video($1,$2,$3,$4,null,null,$5) as data",
        [
          id(2),
          id(op),
          id(op + 1),
          id(10),
          {
            playerId: id(4),
            opponentName: "Opponent",
            score: { player1: [6, 7], player2: [4, 6] },
            date: "2026-09-15",
            courtType: "Hard",
            bestOf: 3,
            startSeconds: 10,
            endSeconds: 610,
            initialTopPlayerIsPlayer1: false,
            adScoring: true,
            fixedCamera: false,
            ...extra,
          },
        ],
      );
      await h.db.exec("reset role");
      return h.one("select tournament_name, round from matches where id=$1", [
        data.match_id,
      ]);
    };
    assert.deepEqual(
      await named(300, {
        tournamentName: "ITA All-American",
        round: "Round of 16",
      }),
      { tournament_name: "ITA All-American", round: "Round of 16" },
    );
    assert.deepEqual(await named(310, {}), {
      tournament_name: null,
      round: null,
    });
  } finally {
    await h.db.close();
  }
});
