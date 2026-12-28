import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// match_main_ideas (20261225184842): who writes and reads the All points
// cover's text, whose name it carries, and the playlist message's writer. The
// two migrations it builds on run first, against cut-down tables.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [COACH, STAFF, PLAYER, OUTSIDER, SOLO] = [1, 2, 3, 4, 5].map(id);
const HOME = id(11);
const [MATCH, FILM, HELD, MINE] = [21, 22, 23, 24].map(id);
const LIST = id(61);
let db;

async function as(user, sql, params = []) {
  await db.exec(
    `set request.jwt.claim.sub = '${user}'; set role authenticated;`,
  );
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role; reset request.jwt.claim.sub;");
  }
}
const run = async (file) =>
  db.exec(
    await readFile(
      new URL(`../../supabase/migrations/${file}`, import.meta.url),
      "utf8",
    ),
  );
// What PostgREST sends for the app's upsert.
const write = (user, body, match = MATCH) =>
  as(
    user,
    `insert into match_main_ideas(match_id, body) values ($1, $2)
     on conflict (match_id) do update set match_id = excluded.match_id, body = excluded.body
     returning body, written_by, written_at`,
    [match, body],
  );
const read = (user, match = MATCH) =>
  as(user, "select body from match_main_ideas where match_id = $1", [match]);
const people = async (user, match = MATCH) =>
  (await as(user, "select * from match_playlist_people($1)", [match])).map(
    (p) => p.display_name,
  );

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;
    create table users(id uuid primary key, email text, first_name text, last_name text, avatar_path text);
    create table user_preferences(user_id uuid primary key);
    create table notification_sends(dedupe_key text primary key);
    create table programs(id uuid primary key);
    create table program_members(program_id uuid, user_id uuid, role text, primary key (program_id, user_id));
    create table program_players(id uuid primary key, program_id uuid, claimed_by_user_id uuid, merged_into_id uuid);
    create table matches(id uuid primary key, created_by uuid, program_id uuid, player1_id uuid, player2_id uuid,
      player1_name text, player2_name text, scouting boolean not null default false, date timestamptz);
    create table match_player_settings(match_id uuid primary key, held_from_players boolean);
    create table points(id uuid primary key, match_id uuid references matches(id) on delete cascade, point_number int);
    create table point_notes(id uuid primary key default gen_random_uuid(), point_id uuid references points(id) on delete cascade,
      author_id uuid, body text, created_at timestamptz default now());
    create function my_player_ids() returns setof uuid language sql stable as $$ select auth.uid() $$;
    create function user_program_role(p uuid) returns text language sql stable security definer set search_path = '' as $$
      select pm.role from public.program_members pm where pm.program_id = p and pm.user_id = auth.uid() $$;
    create function is_program_staff(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce(public.user_program_role(p_program_id) in ('owner','coach','staff'), false) $$;
    create function user_program_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm where pm.user_id = auth.uid() $$;
    create function visible_match_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select m.id from public.matches m
        left join public.program_members pm on pm.program_id = m.program_id and pm.user_id = auth.uid()
       where (m.program_id is null and m.created_by = auth.uid())
          or (m.player1_id = auth.uid() and not m.scouting)
          or pm.role <> 'player'
          or (pm.role = 'player' and not m.scouting and not exists (
               select 1 from public.match_player_settings s where s.match_id = m.id and s.held_from_players)) $$;
    create function point_in_my_workspace(p uuid) returns boolean language sql stable as $$ select false $$;
    grant select on matches to authenticated;
    -- Scouting film is left to the idea's own rule: this lets a player see the
    -- match row, so the test fails if the policy leans on it.
    alter table matches enable row level security;
    create policy "read" on matches for select to authenticated
      using (scouting or id in (select visible_match_ids()));

    insert into auth.users select unnest(array['${COACH}','${STAFF}','${PLAYER}','${OUTSIDER}','${SOLO}']::uuid[]);
    insert into users(id, first_name, last_name) values
      ('${COACH}','Dana','Reid'), ('${STAFF}','Sam','Lee'), ('${PLAYER}','Jordan','Avery'),
      ('${OUTSIDER}','Out','Sider'), ('${SOLO}','Kai','Ito');
    insert into programs values ('${HOME}');
    insert into program_members values ('${HOME}','${COACH}','coach'), ('${HOME}','${STAFF}','staff'), ('${HOME}','${PLAYER}','player');
    insert into matches(id, created_by, program_id, scouting) values
      ('${MATCH}','${PLAYER}','${HOME}',false), ('${FILM}','${COACH}','${HOME}',true),
      ('${HELD}','${COACH}','${HOME}',false), ('${MINE}','${SOLO}',null,false);
    insert into match_player_settings values ('${HELD}', true);
  `);
  await run("20261215120000_match_playlists.sql");
  await run("20261225161204_match_news.sql");
  await run("20261225184842_match_main_ideas.sql");
});
after(() => db.close());

test("staff write it, the team reads it at once, and nobody else does", async () => {
  const [row] = await write(COACH, "Return crosscourt.");
  assert.equal(row.written_by, COACH);
  assert.equal((await read(PLAYER)).length, 1);
  assert.equal((await read(STAFF)).length, 1);
  assert.equal((await read(OUTSIDER)).length, 0);
  assert.deepEqual(await people(PLAYER), ["Dana Reid"]);
  assert.deepEqual(await people(OUTSIDER), []);
});

test("a player never writes, even on a match they uploaded", async () => {
  await assert.rejects(write(PLAYER, "Mine"), /row-level security/);
  await as(PLAYER, "update match_main_ideas set body = 'Mine'");
  await as(PLAYER, "delete from match_main_ideas");
  assert.deepEqual(await read(COACH), [{ body: "Return crosscourt." }]);
});

test("the name over the words is whoever last changed them", async () => {
  const [same] = await write(STAFF, "Return crosscourt.");
  assert.equal(same.written_by, COACH);
  const [edited] = await write(STAFF, "Return deep.");
  assert.equal(edited.written_by, STAFF);
  assert.deepEqual(await people(PLAYER), ["Sam Lee"]);
  await assert.rejects(
    as(COACH, "update match_main_ideas set written_by = $1", [COACH]),
    /permission denied/,
  );
  // A deleted account leaves the words, unsigned.
  await db.query("update match_main_ideas set written_by = null");
  assert.deepEqual(
    (await db.query("select body, written_by from match_main_ideas")).rows,
    [{ body: "Return deep.", written_by: null }],
  );
});

test("an idea never moves to another match", async () => {
  await as(
    COACH,
    "update match_main_ideas set match_id = $1 where match_id = $2",
    [HELD, MATCH],
  );
  assert.equal((await read(COACH)).length, 1);
  assert.equal((await read(COACH, HELD)).length, 0);
});

test("scouting film and a held match keep theirs from players", async () => {
  for (const match of [FILM, HELD]) {
    await write(COACH, "For staff", match);
    assert.equal((await read(STAFF, match)).length, 1);
    assert.equal((await read(PLAYER, match)).length, 0);
    assert.deepEqual(await people(PLAYER, match), []);
  }
});

test("a personal match is its owner's alone", async () => {
  await write(SOLO, "Play the backhand", MINE);
  assert.equal((await read(SOLO, MINE)).length, 1);
  assert.equal((await read(COACH, MINE)).length, 0);
  await assert.rejects(write(COACH, "Hi", MINE), /row-level security/);
  assert.deepEqual(await people(SOLO, MINE), ["Kai Ito"]);
});

test("clearing deletes the row; blank and long text are refused", async () => {
  await as(STAFF, "delete from match_main_ideas where match_id = $1", [MATCH]);
  assert.equal((await read(COACH)).length, 0);
  await assert.rejects(write(COACH, "   "), /check constraint/);
  await assert.rejects(write(COACH, "x".repeat(601)), /check constraint/);
});

test("signed out reads nothing", async () => {
  await db.exec("set role anon");
  try {
    await assert.rejects(
      db.query("select * from match_main_ideas"),
      /permission denied/,
    );
  } finally {
    await db.exec("reset role");
  }
});

test("who has seen your words is told only while you can still open them", async () => {
  const POINT = id(31);
  const SHOWN = id(62);
  await db.query("update matches set player1_id = $1 where id = $2", [
    PLAYER,
    MATCH,
  ]);
  await db.query(
    "insert into points(id, match_id, point_number) values ($1, $2, 1)",
    [POINT, MATCH],
  );
  await db.query(
    "insert into point_notes(point_id, author_id, body, created_at) values ($1, $2, 'Hi', now() - interval '1 hour')",
    [POINT, PLAYER],
  );
  await db.query(
    "insert into match_playlists(id, match_id, name, visible_to_players, created_by) values ($1, $2, 'Shown', true, $3)",
    [SHOWN, MATCH, COACH],
  );
  await db.query(
    "insert into match_playlist_notes(playlist_id, author_id, body, created_at) values ($1, $2, 'Hi', now() - interval '1 hour')",
    [SHOWN, PLAYER],
  );
  await db.query(
    "insert into point_note_views(user_id, point_id, opened) values ($1, $2, true) on conflict do nothing",
    [COACH, POINT],
  );
  await db.query(
    "insert into match_playlist_views(user_id, playlist_id) values ($1, $2) on conflict do nothing",
    [COACH, SHOWN],
  );
  const readers = async () =>
    (await as(PLAYER, "select * from match_note_readers($1)", [MATCH])).map(
      (r) => (r.point_id ? "point" : "playlist"),
    );
  assert.deepEqual((await readers()).sort(), ["playlist", "point"]);
  await db.query(
    "update match_playlists set visible_to_players = false where id = $1",
    [SHOWN],
  );
  assert.deepEqual(await readers(), ["point"]);
  // Off the team, still seated on the match.
  await db.query("delete from program_members where user_id = $1", [PLAYER]);
  assert.deepEqual(await readers(), []);
  await db.query("insert into program_members values ($1, $2, 'player')", [
    HOME,
    PLAYER,
  ]);
});

test("a playlist's message carries its last writer too", async () => {
  await db.query(
    "insert into match_playlists(id, match_id, name, created_by) values ($1, $2, 'Break points', $3)",
    [LIST, MATCH, COACH],
  );
  const set = async (user, patch) =>
    (
      await as(
        user,
        `update match_playlists set ${patch} where id = $1 returning note_by, note_at`,
        [LIST],
      )
    )[0];
  assert.equal((await set(COACH, "note = 'Early feet'")).note_by, COACH);
  assert.equal((await set(STAFF, "note = 'Early feet'")).note_by, COACH);
  assert.equal((await set(STAFF, "name = 'Big points'")).note_by, COACH);
  assert.equal((await set(STAFF, "note = 'Early feet.'")).note_by, STAFF);
  assert.deepEqual(await set(STAFF, "note = null"), {
    note_by: null,
    note_at: null,
  });
});

test("the replies the app no longer has are closed to everyone signed in", async () => {
  await run("20261225203700_close_match_playlist_notes.sql");
  for (const [user, sql] of [
    [COACH, "select 1 from match_playlist_notes"],
    [
      PLAYER,
      `insert into match_playlist_notes(playlist_id, body) values ('${LIST}', 'x')`,
    ],
    [COACH, "delete from match_playlist_notes"],
  ])
    await assert.rejects(as(user, sql), /permission denied/);
  // The functions that read it for the app still answer.
  assert.ok((await people(COACH)).length > 0);
});
