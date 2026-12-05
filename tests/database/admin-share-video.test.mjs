import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Who may put video on a team match's link, over the real
// `set_match_share_video` (20261012070646) and `can_share_match_video`
// migrations. `can_share_match` is a stand-in cut to its uploader and staff
// arms; the scouting suite covers the live body.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const program = id(1);
const match = id(2);
const otherMatch = id(3);
const admin = id(11);
const uploader = id(12);
const coach = id(13);

const migration = (name) =>
  readFile(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;
    create table auth.users(id uuid primary key);
    create table users(id uuid primary key, is_admin boolean not null default false);
    create table programs(id uuid primary key, players_can_share_video boolean not null default false);
    create table matches(id uuid primary key, created_by uuid, program_id uuid);
    create table program_members(program_id uuid, user_id uuid, role text);
    create table match_share_links(
      match_id uuid primary key, include_video boolean not null default false,
      created_by uuid);
    create function is_program_staff(p uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (select 1 from public.program_members m where m.program_id = p and m.user_id = auth.uid() and m.role in ('owner', 'coach', 'staff'));
    $$;
    create function is_admin() returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((select u.is_admin from public.users u where u.id = (select auth.uid())), false);
    $$;
    create function can_share_match(p_match_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (select 1 from public.matches m where m.id = p_match_id
        and (m.created_by = (select auth.uid()) or (m.program_id is not null and public.is_program_staff(m.program_id))));
    $$;
    grant execute on function can_share_match(uuid) to authenticated;
    insert into auth.users values ('${admin}'), ('${uploader}'), ('${coach}');
    insert into users values ('${admin}', true), ('${uploader}', false), ('${coach}', false);
    insert into programs values ('${program}');
    insert into program_members values ('${program}', '${coach}', 'coach');
    insert into matches values ('${match}', '${admin}', '${program}'), ('${otherMatch}', '${uploader}', '${program}');
    insert into match_share_links(match_id) values ('${match}'), ('${otherMatch}');
  `);
  await db.exec(
    await migration("20261012070646_match_share_links_video_shared_by.sql"),
  );
  await db.exec(await migration("20261201182350_admin_share_match_video.sql"));
  return db;
}

async function as(db, uid, sql) {
  await db.exec(
    `select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`,
  );
  try {
    return (await db.query(sql)).rows[0];
  } finally {
    await db.exec("reset role");
  }
}

const may = async (db, uid, matchId) =>
  (await as(db, uid, `select public.can_share_match_video('${matchId}') as ok`))
    .ok;

test("an admin may share the video of a team match they uploaded, and is recorded", async () => {
  const db = await fixture();
  assert.equal(await may(db, admin, match), true);
  await as(db, admin, `select public.set_match_share_video('${match}', true)`);
  const { rows } = await db.query(
    `select include_video, video_shared_by from match_share_links where match_id = '${match}'`,
  );
  assert.deepEqual(rows, [{ include_video: true, video_shared_by: admin }]);
});

test("the admin flag opens no match of someone else's", async () => {
  const db = await fixture();
  assert.equal(await may(db, admin, otherMatch), false);
  await assert.rejects(
    as(db, admin, `select public.set_match_share_video('${otherMatch}', true)`),
    { code: "42501" },
  );
});

test("everyone else is as before: staff yes, an uploader only where the program allows", async () => {
  const db = await fixture();
  assert.equal(await may(db, coach, otherMatch), true);
  assert.equal(await may(db, uploader, otherMatch), false);
  await assert.rejects(
    as(
      db,
      uploader,
      `select public.set_match_share_video('${otherMatch}', true)`,
    ),
    { code: "42501" },
  );
  await db.exec("update programs set players_can_share_video = true");
  assert.equal(await may(db, uploader, otherMatch), true);
});

test("signed-out callers cannot run it", async () => {
  const db = await fixture();
  const { rows } = await db.query(
    `select has_function_privilege('anon', 'public.can_share_match_video(uuid)', 'execute') as anon,
            has_function_privilege('authenticated', 'public.can_share_match_video(uuid)', 'execute') as authed`,
  );
  assert.deepEqual(rows, [{ anon: false, authed: true }]);
});
