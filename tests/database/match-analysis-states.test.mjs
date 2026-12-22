import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Who may read a match's analysis status through match_analysis_states(), and
// what it never says. The read rule itself is not restated here:
// visible_match_ids() and kept_from_me_ids() are run from the migration that
// defines them, and can_read_match() is asked beside each answer.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const program = id(1);
const otherProgram = id(2);
const people = {
  owner: id(10),
  coach: id(11),
  staff: id(12),
  uploader: id(13), // staff: sent every job below but one
  player: id(14),
  outsider: id(15),
  rivalOwner: id(16),
  admin: id(17), // no membership anywhere
};
const played = id(20);
const film = id(21);
const held = id(22);
const elsewhere = id(23);
const all = [played, film, held, elsewhere];

const read = (file) =>
  readFile(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );

/** One `create or replace function` statement out of a migration. */
async function functionFrom(file, name) {
  const sql = await read(file);
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `${name} is in ${file}`);
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end + 4);
}

let db;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table users(id uuid primary key, is_admin boolean not null default false);
    create table program_members(program_id uuid, user_id uuid, role text);
    create table program_players(id uuid primary key, claimed_by_user_id uuid, merged_into_id uuid);
    create table matches(
      id uuid primary key, program_id uuid, created_by uuid,
      player1_id uuid, player2_id uuid, scouting boolean not null default false);
    create table match_player_settings(match_id uuid primary key, held_from_players boolean not null default false);
    create table processing_jobs(
      id uuid primary key default gen_random_uuid(),
      match_id uuid not null, created_by uuid, status text not null,
      derivation_version text, upload_progress_percent smallint,
      error_code text, error_category text, error_step text, error_message text,
      video_object_key text, results_object_key text, external_job_id text,
      sas_url text, video_access_token text, raw_webhook_payload jsonb,
      billable_seconds integer, resubmitted_from_job_id uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      submitted_at timestamptz, queued_ack_at timestamptz, vendor_started_at timestamptz);

    create function public.my_player_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select (select auth.uid()) where (select auth.uid()) is not null
      union
      select pp.id from public.program_players pp
       where pp.claimed_by_user_id = (select auth.uid()) and pp.merged_into_id is null;
    $$;
    create function public.user_program_role(p_program_id uuid) returns text language sql stable security definer set search_path = '' as $$
      select pm.role from public.program_members pm
       where pm.program_id = p_program_id and pm.user_id = (select auth.uid());
    $$;
    create function public.is_program_staff(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce(public.user_program_role(p_program_id) in ('owner', 'coach', 'staff'), false);
    $$;

    -- The table's live policies on 2026-12-21, less the held-match clause.
    alter table processing_jobs enable row level security;
    grant select, insert, update, delete on processing_jobs to authenticated;
    create policy "Users can view own processing jobs" on processing_jobs for select to authenticated
      using ((select auth.uid()) = created_by);
    create policy "Users can update own processing jobs" on processing_jobs for update to authenticated
      using ((select auth.uid()) = created_by) with check ((select auth.uid()) = created_by);
  `);
  // Each from the last migration to define it, in the order they call.
  const rules = "20261217140000_scope_in_read_rules.sql";
  for (const [file, name] of [
    ["20261217160000_remove_match_scope.sql", "kept_from_me_ids"],
    [rules, "visible_match_ids"],
    [rules, "can_read_match"],
  ])
    await db.exec(await functionFrom(file, name));
  await db.exec(
    await functionFrom(
      "20260809004250_splitstep_reap_stalled_uploads.sql",
      "reap_stalled_uploads",
    ),
  );
  await db.exec(await read("20261222090000_match_analysis_states.sql"));

  const members = ["owner", "coach", "staff", "player"]
    .map((role) => `('${program}', '${people[role]}', '${role}')`)
    .concat(
      `('${program}', '${people.uploader}', 'staff')`,
      `('${otherProgram}', '${people.rivalOwner}', 'owner')`,
    );
  await db.exec(`
    insert into users values ('${people.admin}', true), ('${people.player}', false);
    insert into program_members values ${members.join(", ")};
    insert into matches(id, program_id, created_by, scouting) values
      ('${played}', '${program}', '${people.uploader}', false),
      ('${film}', '${program}', '${people.uploader}', true),
      ('${held}', '${program}', '${people.uploader}', false),
      ('${elsewhere}', '${otherProgram}', '${people.rivalOwner}', false);
    insert into match_player_settings values ('${held}', true);
    insert into processing_jobs(match_id, created_by, status, error_message, video_object_key, external_job_id, sas_url, video_access_token, billable_seconds, upload_progress_percent, updated_at) values
      ('${played}', '${people.uploader}', 'queued', 'SECRET', 'SECRET', 'SECRET', 'SECRET', 'SECRET-1', 5400, 100, now()),
      ('${film}', '${people.uploader}', 'processing', null, 'SECRET', 'SECRET', 'SECRET', 'SECRET-2', 5400, 100, now()),
      ('${held}', '${people.uploader}', 'uploading', null, 'SECRET', null, null, null, 5400, 40, now() - interval '2 days'),
      ('${elsewhere}', '${people.rivalOwner}', 'queued', null, null, null, null, null, null, null, now());
  `);
});

after(() => db.close());

/** Run `sql` as a signed-in user, the way PostgREST does. */
async function as(user, sql, role = "authenticated") {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
      user ?? "",
    ]);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql)).rows;
  });
}

const ids = `array[${all.map((m) => `'${m}'`).join(", ")}]::uuid[]`;
const states = (user, role) =>
  as(user, `select * from public.match_analysis_states(${ids})`, role);
const statusByMatch = async (user) =>
  Object.fromEntries((await states(user)).map((r) => [r.match_id, r.status]));

for (const role of ["owner", "coach", "staff"]) {
  test(`the program's ${role} reads the status of a teammate's matches, film included`, async () => {
    assert.deepEqual(await statusByMatch(people[role]), {
      [played]: "queued",
      [film]: "processing",
      [held]: "uploading",
    });
  });
}

test("a player reads the played match alone: no scouting film, nothing held from players", async () => {
  assert.deepEqual(await statusByMatch(people.player), { [played]: "queued" });
});

test("an outsider reads nothing, and another program's owner only what is theirs already", async () => {
  assert.deepEqual(await states(people.outsider), []);
  assert.deepEqual(await states(people.rivalOwner), []);
});

test("the uploader's own jobs are left to the table read, never doubled", async () => {
  assert.deepEqual(await states(people.uploader), []);
  const own = await as(people.uploader, "select match_id from processing_jobs");
  assert.equal(own.length, 3);
});

test("an answer is given exactly where can_read_match() says yes", async () => {
  for (const user of Object.values(people)) {
    const readable = await db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
        user,
      ]);
      return (
        await tx.query(
          `select m.id from matches m join processing_jobs j on j.match_id = m.id
            where public.can_read_match(m) and j.created_by <> '${user}' order by m.id`,
        )
      ).rows.map((r) => r.id);
    });
    const answered = (await states(user)).map((r) => r.match_id).sort();
    assert.deepEqual(answered, readable);
  }
});

test("no key, URL, token, vendor id, message, uploader or billed length leaves", async () => {
  const rows = await states(people.owner);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "created_at",
    "derivation_version",
    "error_category",
    "error_code",
    "error_step",
    "has_results",
    "has_video",
    "job_id",
    "match_id",
    "queued_ack_at",
    "resubmitted_from_job_id",
    "sent_to_vendor",
    "status",
    "submitted_at",
    "updated_at",
    "upload_progress_percent",
    "vendor_started_at",
  ]);
  const text = JSON.stringify(rows);
  assert.doesNotMatch(text, /SECRET|5400/);
  assert.ok(!text.includes(people.uploader));
  const queued = rows.find((r) => r.match_id === played);
  assert.deepEqual(
    [queued.has_video, queued.has_results, queued.sent_to_vendor],
    [true, false, true],
  );
});

test("a job somebody else adds to a match is shown only from an admin", async () => {
  // A newer row on a match its sender did not record, which would read as the
  // match's current state.
  const seen = () =>
    states(people.owner).then((rows) =>
      rows.filter((r) => r.match_id === played).map((r) => r.status),
    );
  const add = (user, status) =>
    db.exec(`
      insert into processing_jobs(match_id, created_by, status, created_at)
      values ('${played}', '${user}', '${status}', now() + interval '1 hour')`);
  const set = (user, columns) =>
    db.exec(
      `update processing_jobs set ${columns} where created_by = '${user}'`,
    );
  try {
    // What an eligible teammate can insert from a browser, and then submit.
    await add(people.player, "uploading");
    assert.deepEqual(await seen(), ["queued"]);
    await set(people.player, "external_job_id = 'v', status = 'processing'");
    assert.deepEqual(await seen(), ["queued"]);
    await set(people.player, "results_object_key = 'r', status = 'completed'");
    assert.deepEqual(await seen(), ["queued"]);
    await db.exec(
      `delete from processing_jobs where created_by = '${people.player}'`,
    );
    // The console's upload for somebody else, from its first moment.
    await add(people.admin, "uploading");
    assert.deepEqual(await seen(), ["uploading", "queued"]);
  } finally {
    await db.exec(
      `delete from processing_jobs where created_by in ('${people.player}', '${people.admin}')`,
    );
  }
});

test("the table itself stays per-uploader, so nobody else can end a job", async () => {
  assert.deepEqual(
    await as(people.owner, "select id from processing_jobs"),
    [],
  );
  const [{ reaped }] = await as(
    people.owner,
    "select public.reap_stalled_uploads(interval '6 hours') as reaped",
  );
  assert.equal(reaped, 0);
  const { rows } = await db.query(
    `select status from processing_jobs where match_id = '${held}'`,
  );
  assert.equal(rows[0].status, "uploading");
});

test("signed out it cannot be called, and the service role gets no rows", async () => {
  await assert.rejects(states(null, "anon"), /permission denied/);
  assert.deepEqual(await states(null, "service_role"), []);
});
