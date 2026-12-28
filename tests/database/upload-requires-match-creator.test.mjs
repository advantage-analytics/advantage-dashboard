/** Run: node --test tests/database/upload-requires-match-creator.test.mjs
 * `match_upload_transition_guard()` on `processing_jobs` and `match_files`: a
 * client attaches a job or a file only to a match its login recorded, by
 * INSERT or by moving a row it already has. The migration runs byte-for-byte.
 * `upload_eligibility_refusal()` is cut from its own migration, whose body
 * matched the live one on 2026-12-21 (md5 34b6589d…); the policies are the
 * live ones of that day, less their held-match arm. The admin half runs the
 * real console functions with the guard installed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { id } from "./fixtures/admin-video-harness.mjs";
import { consoleHarness } from "./fixtures/admin-video-console-harness.mjs";

const GUARD = "20261222161942_upload_requires_match_creator.sql";
const read = (name) =>
  readFile(
    new URL("../../supabase/migrations/" + name, import.meta.url),
    "utf8",
  );
const guard = await read(GUARD);
const eligibility = (await read("20260911000000_upload_eligibility.sql")).match(
  /create or replace function public\.upload_eligibility_refusal\([\s\S]*?\$\$[\s\S]*?\$\$;/,
)[0];

const TRIGGERS = `
  create trigger processing_jobs_guard_upload_eligibility before insert on public.processing_jobs
    for each row execute function public.match_upload_transition_guard();
  create trigger match_files_guard_upload_eligibility before insert on public.match_files
    for each row execute function public.match_upload_transition_guard();`;
const STUB = `create function public.match_upload_transition_guard() returns trigger
  language plpgsql as $$ begin return new; end $$;`;

const TEAM = id(10);
const COACH = id(1);
const TEAMMATE = id(2);
const PLAYER = id(3);
const OUTSIDER = id(4);
const COACH_MATCH = id(20);
const TEAMMATE_MATCH = id(21);
const PERSONAL_MATCH = id(22);

async function boot() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
    grant usage on schema auth to authenticated, service_role;
    create table programs(id uuid primary key, status text, upload_policy text, school_name text);
    create table program_members(program_id uuid, user_id uuid, role text, upload_enabled boolean);
    create table program_players(id uuid primary key, program_id uuid, claimed_by_user_id uuid, archived_at timestamptz, merged_into_id uuid);
    create table matches(id uuid primary key, program_id uuid, player1_id uuid, created_by uuid);
    create table processing_jobs(id uuid primary key default gen_random_uuid(), match_id uuid not null references matches(id) on delete cascade, created_by uuid, status text not null default 'pending', resubmitted_from_job_id uuid);
    create unique index processing_jobs_one_live_per_match on processing_jobs(match_id)
      where status <> all (array['failed','completed','derivation_failed']);
    create table match_files(id uuid primary key default gen_random_uuid(), match_id uuid references matches(id) on update cascade on delete cascade, uploaded_by uuid, status text);
    create unique index match_files_one_per_match on match_files(match_id) where match_id is not null;
    alter table processing_jobs enable row level security;
    alter table match_files enable row level security;
    create policy r on processing_jobs for select to authenticated using (auth.uid()=created_by);
    create policy i on processing_jobs for insert to authenticated with check (auth.uid()=created_by);
    create policy u on processing_jobs for update to authenticated using (auth.uid()=created_by) with check (auth.uid()=created_by);
    create policy r on match_files for select using (auth.uid()=uploaded_by);
    create policy i on match_files for insert with check (auth.uid()=uploaded_by);
    create policy u on match_files for update using (auth.uid()=uploaded_by) with check (auth.uid()=uploaded_by);
    grant select,insert,update on processing_jobs, match_files to authenticated, service_role;
    insert into programs values ('${TEAM}','active','everyone','Test U');
    insert into program_members values
      ('${TEAM}','${COACH}','coach',true),
      ('${TEAM}','${TEAMMATE}','coach',true),
      ('${TEAM}','${PLAYER}','player',true);
    insert into matches values
      ('${COACH_MATCH}','${TEAM}',null,'${COACH}'),
      ('${TEAMMATE_MATCH}','${TEAM}',null,'${TEAMMATE}'),
      ('${PERSONAL_MATCH}',null,'${COACH}','${COACH}');
    ${STUB} ${TRIGGERS}
  `);
  await db.exec(eligibility);
  await db.exec(guard);

  const as = async (user, sql, args = []) => {
    const role = user ? "authenticated" : "service_role";
    await db.query("select set_config('request.jwt.claims',$1,false)", [
      JSON.stringify({ role, ...(user ? { sub: user } : {}) }),
    ]);
    await db.exec(`set role ${role}`);
    try {
      return (await db.query(sql, args)).rows;
    } finally {
      await db.exec("reset role");
    }
  };
  const job = async (user, match, creator = user, status = "uploading") =>
    (
      await as(
        user,
        "insert into processing_jobs(match_id,created_by,status) values($1,$2,$3) returning id",
        [match, creator, status],
      )
    )[0].id;
  const file = async (user, match, uploader = user) =>
    (
      await as(
        user,
        "insert into match_files(match_id,uploaded_by) values($1,$2) returning id",
        [match, uploader],
      )
    )[0].id;
  return { db, as, job, file };
}

const refused = (promise, says = /Only the person who recorded this match/) =>
  assert.rejects(promise, (e) => e.code === "42501" && says.test(e.message));

const run = (name, fn) =>
  test(name, async () => {
    const h = await boot();
    try {
      await fn(h);
    } finally {
      await h.db.close();
    }
  });

run("a teammate who may upload cannot attach to another's match", async (h) => {
  for (const user of [TEAMMATE, PLAYER]) {
    // They may upload for this team: only the creator rule refuses them.
    const [{ refusal }] = (
      await h.db.query(
        "select upload_eligibility_refusal($1,null,$2,$3) as refusal",
        [TEAM, COACH, user],
      )
    ).rows;
    assert.equal(refusal, null);
    for (const status of ["pending", "uploading", "failed"])
      await refused(h.job(user, COACH_MATCH, user, status));
    await refused(h.file(user, COACH_MATCH));
  }
  // Nothing was left behind to hold the one-live-job or one-file index.
  await h.job(COACH, COACH_MATCH);
  await h.file(COACH, COACH_MATCH);
});

run("the creator still can, on a team and a personal match", async (h) => {
  for (const match of [COACH_MATCH, PERSONAL_MATCH]) {
    await h.job(COACH, match);
    await h.file(COACH, match);
  }
});

run("the earlier refusals keep their own sentences", async (h) => {
  await refused(h.job(TEAMMATE, PERSONAL_MATCH), /account that recorded it/);
  await refused(h.job(OUTSIDER, COACH_MATCH), /do not have access/);
  await refused(h.job(COACH, id(99)), /does not exist/);
  await h.db.exec("update programs set status='suspended'");
  await refused(h.job(COACH, COACH_MATCH), /is suspended/);
});

run("a creator cannot insert a job in another login's name", async (h) => {
  await refused(h.job(COACH, COACH_MATCH, TEAMMATE), /row-level security/);
});

run("a job or file cannot be moved onto another's match", async (h) => {
  const job = await h.job(TEAMMATE, TEAMMATE_MATCH);
  const file = await h.file(TEAMMATE, TEAMMATE_MATCH);
  const loose = await h.file(TEAMMATE, null);
  const move = (table, row) =>
    h.as(TEAMMATE, `update ${table} set match_id=$1 where id=$2`, [
      COACH_MATCH,
      row,
    ]);
  await refused(move("processing_jobs", job));
  await refused(move("match_files", file));
  await refused(move("match_files", loose));
});

run(
  "updates that keep the match work on a job whose creator differs",
  async (h) => {
    // An admin console video in a player's workspace, and four live jobs.
    const job = await h.job(null, COACH_MATCH, TEAMMATE);
    const rows = await h.as(
      TEAMMATE,
      "update processing_jobs set status='failed', match_id=match_id where id=$1 returning status",
      [job],
    );
    assert.deepEqual(rows, [{ status: "failed" }]);
  },
);

run("a resubmit runs as the service role and is not gated", async (h) => {
  const parent = await h.job(null, COACH_MATCH, TEAMMATE, "failed");
  // resubmitJob()'s insert: the child carries the PARENT's creator.
  await h.as(
    null,
    "insert into processing_jobs(match_id,created_by,status,resubmitted_from_job_id) values($1,$2,'uploaded',$3)",
    [COACH_MATCH, TEAMMATE, parent],
  );
  await h.file(null, COACH_MATCH, TEAMMATE);
});

run(
  "an empty claims setting is a server session, not a JSON error",
  async (h) => {
    await h.db.query("select set_config('request.jwt.claims','',false)");
    await h.db.query(
      "insert into processing_jobs(match_id,created_by) values($1,$2)",
      [COACH_MATCH, TEAMMATE],
    );
  },
);

run("re-running the migration leaves one trigger per table", async (h) => {
  await h.db.exec(guard);
  const { rows } = await h.db.query(
    "select tgrelid::regclass::text as t, count(*)::int as n from pg_trigger where tgfoid='match_upload_transition_guard'::regproc group by 1 order by 1",
  );
  assert.deepEqual(rows, [
    { t: "match_files", n: 1 },
    { t: "processing_jobs", n: 1 },
  ]);
});

test("the admin console submits, restarts and resubmits with the guard on", async () => {
  const h = await consoleHarness([
    "20261028231751_admin_upload_for_player.sql",
    "20261028233225_admin_begin_upload_item_personal.sql",
    "20261028233527_program_audit_log_personal_console.sql",
    "20261028234124_admin_begin_upload_item_service_role.sql",
    "20261110013000_admin_video_allow_resubmit_chain.sql",
    "20261110063746_admin_video_resubmit_chain_console.sql",
    "20261110074526_admin_video_console_followups.sql",
    "20261130213151_admin_restart_video_upload.sql",
  ]);
  try {
    await h.db.exec(`
      alter table processing_jobs add column submitted_at timestamptz;
      alter table processing_jobs add column vendor_request jsonb;
      alter table processing_jobs add column attempt_count integer not null default 0;
      alter table users add column if not exists email text;
      update users set first_name='Solo', last_name='Player' where id='${id(3)}';
      alter table programs add column upload_policy text default 'everyone';
      alter table programs add column school_name text default 'Test U';
      alter table program_members add column upload_enabled boolean default true;
      ${STUB} ${TRIGGERS}
    `);
    await h.db.exec(eligibility);
    await h.db.exec(guard);

    // A team video: the admin records the match and the job.
    await h.submit(300);

    // A video for a player's own workspace: the match is the player's, the
    // job the admin's. From a browser the guard would refuse that pair.
    const service = async (sql, args) => {
      await h.db.exec("set role service_role");
      try {
        return (await h.db.query(sql, args)).rows[0].data;
      } finally {
        await h.db.exec("reset role");
      }
    };
    const { match_id, job_id } = await service(
      "select admin_submit_match_video($1,$2,$3,null,null,null,$4) as data",
      [
        id(2),
        id(400),
        id(401),
        {
          playerId: id(3),
          personalUserId: id(3),
          billing: "player",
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
        },
      ],
    );
    const creators = await h.db.query(
      "select m.created_by as match, j.created_by as job from processing_jobs j join matches m on m.id=j.match_id where j.id=$1",
      [job_id],
    );
    assert.deepEqual(creators.rows, [{ match: id(3), job: id(2) }]);

    await h.setStatus(job_id, "failed");
    const { jobId: fresh } = await service(
      "select admin_restart_video_upload($1,$2) as data",
      [id(2), match_id],
    );
    assert.notEqual(fresh, job_id);

    await h.setStatus(fresh, "failed");
    await h.insertJob(id(500), match_id, fresh);
    const jobs = await h.db.query(
      "select count(*)::int as n from processing_jobs where match_id=$1 and created_by=$2",
      [match_id, id(2)],
    );
    assert.equal(jobs.rows[0].n, 3);
  } finally {
    await h.db.close();
  }
});
