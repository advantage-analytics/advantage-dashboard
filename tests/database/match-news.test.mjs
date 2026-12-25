import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// match_news(), the opened/unopened memory behind it, and who is owed the
// "shared a playlist" email. The real playlists migration runs first.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [COACH, STAFF, PLAYER, MATE, OUTSIDER] = [1, 2, 3, 4, 5].map(id);
const HOME = id(11);
const PROFILE = id(12); // PLAYER's claimed roster row
const [MATCH, FILM, HELD] = [21, 22, 23].map(id);
const [T1, T2, T3, F1, H1] = [31, 32, 33, 34, 35].map(id);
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
const news = async (user, match = MATCH) =>
  (await as(user, "select match_news(null, $1) as n", [match]))[0].n;
const teamNews = async (user) =>
  (await as(user, "select match_news($1) as n", [HOME]))[0].n;
const due = async () =>
  (await db.query("select * from shared_playlist_mail_due()")).rows;
const note = (author, point, body, ago = "0 seconds") =>
  db.query(
    `insert into point_notes(point_id, author_id, body, created_at)
     values ($1, $2, $3, now() - $4::interval)`,
    [point, author, body, ago],
  );

const run = async (file) =>
  db.exec(
    await readFile(
      new URL(`../../supabase/migrations/${file}`, import.meta.url),
      "utf8",
    ),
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
    create function my_player_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select auth.uid() union select pp.id from public.program_players pp where pp.claimed_by_user_id = auth.uid() $$;
    create function user_program_role(p uuid) returns text language sql stable security definer set search_path = '' as $$
      select pm.role from public.program_members pm where pm.program_id = p and pm.user_id = auth.uid() $$;
    create function is_program_staff(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce(public.user_program_role(p_program_id) in ('owner','coach','staff'), false) $$;
    create function user_program_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm where pm.user_id = auth.uid() $$;
    create function visible_match_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select m.id from public.matches m join public.program_members pm on pm.program_id = m.program_id and pm.user_id = auth.uid()
       where pm.role <> 'player' or not (m.scouting or exists (select 1 from public.match_player_settings s where s.match_id = m.id and s.held_from_players)) $$;
    create function point_in_my_workspace(p uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (select 1 from public.points x where x.id = p and x.match_id in (select public.visible_match_ids())) $$;
    grant select on matches to authenticated;

    insert into auth.users select unnest(array['${COACH}','${STAFF}','${PLAYER}','${MATE}','${OUTSIDER}']::uuid[]);
    insert into users(id, email, first_name, last_name) values
      ('${COACH}','coach@x.co','Dana','Reid'), ('${STAFF}','staff@x.co','Sam','Lee'),
      ('${PLAYER}','player@x.co','Jordan','Avery'), ('${MATE}','mate@x.co','Kai','Ito'), ('${OUTSIDER}','o@x.co','Out','Sider');
    insert into programs values ('${HOME}');
    insert into program_members values ('${HOME}','${COACH}','coach'), ('${HOME}','${STAFF}','staff'),
      ('${HOME}','${PLAYER}','player'), ('${HOME}','${MATE}','player');
    insert into program_players values ('${PROFILE}','${HOME}','${PLAYER}',null);
    insert into matches values
      ('${MATCH}','${COACH}','${HOME}','${PROFILE}',null,'Jordan Avery','Sam Ellis',false),
      ('${FILM}','${COACH}','${HOME}',null,null,'A','B',true),
      ('${HELD}','${COACH}','${HOME}','${PROFILE}',null,'Jordan Avery','C',false);
    insert into match_player_settings values ('${HELD}', true);
    insert into points values ('${T1}','${MATCH}',1), ('${T2}','${MATCH}',2), ('${T3}','${MATCH}',3), ('${F1}','${FILM}',1), ('${H1}','${HELD}',1);
    insert into point_notes(point_id, author_id, body, created_at) values
      ('${T3}','${COACH}','Before launch', now() - interval '1 day'), ('${H1}','${COACH}','Held', now() - interval '1 day');
  `);
  await run("20261215120000_match_playlists.sql");
  await db.exec(
    `insert into match_playlists(match_id, name, visible_to_players, created_by) values ('${MATCH}', 'Old', true, '${COACH}');`,
  );
  await run("20261225161204_match_news.sql");
  await db.exec(
    `insert into match_playlists(id, match_id, name, created_by) values ('${LIST}', '${MATCH}', 'Break points', '${COACH}');
     insert into match_playlist_items(playlist_id, point_id, added_by) values ('${LIST}', '${T1}', '${COACH}');`,
  );
});
after(() => db.close());

test("nothing that existed on the day it ships is new", async () => {
  const n = await news(PLAYER);
  assert.deepEqual(n.playlists, []);
  assert.deepEqual(
    n.notes.map((x) => x.read),
    [true],
  );
  // No row names a match held back from the player.
  const rows = await db.query(
    "select 1 from point_note_views where user_id = $1 and point_id = $2",
    [PLAYER, H1],
  );
  assert.equal(rows.rows.length, 0);
});

test("a note in a hidden playlist is silent to players until it is shared", async () => {
  await note(COACH, T1, "Step in on the return");
  assert.equal((await news(PLAYER)).notes.length, 1);
  // Other staff hear of it at once; the author never does.
  assert.equal((await news(STAFF)).notes.length, 2);
  assert.equal((await news(COACH)).notes.length, 0);

  await as(
    COACH,
    "update match_playlists set visible_to_players = true where id = $1",
    [LIST],
  );
  const n = await news(PLAYER);
  const fresh = n.notes.find((x) => x.point_id === T1);
  assert.equal(fresh.read, false);
  assert.equal(fresh.actor_name, "Dana Reid");
  assert.deepEqual(fresh.playlist_ids, [LIST]);
  assert.equal(n.playlists.length, 1);
  assert.equal(n.playlists[0].point_count, 1);
  assert.equal(n.playlists[0].for_me, true);
});

test("a teammate sees the dots but it is not their Activity", async () => {
  const n = await teamNews(MATE);
  assert.ok(n.playlists.every((x) => !x.for_me));
  assert.ok(n.notes.every((x) => !x.for_me));
});

test("an outsider, and a call for nothing in particular, get nothing", async () => {
  assert.deepEqual(await news(OUTSIDER), { playlists: [], notes: [] });
  const [{ n }] = await as(COACH, "select match_news() as n");
  assert.deepEqual(n, { playlists: [], notes: [] });
});

test("scouting film and held matches never reach a player", async () => {
  await note(COACH, F1, "Film");
  await note(COACH, H1, "Held again");
  const ids = (await teamNews(PLAYER)).notes.map((x) => x.match_id);
  assert.ok(!ids.includes(FILM) && !ids.includes(HELD));
  assert.ok((await teamNews(STAFF)).notes.some((x) => x.match_id === FILM));
});

test("the email waits ten minutes, and goes to the player alone", async () => {
  assert.deepEqual(await due(), []);
  await db.query(
    "update match_playlists set shared_at = now() - interval '11 minutes' where id = $1",
    [LIST],
  );
  const rows = await due();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "player@x.co");
  assert.equal(rows[0].sharer_name, "Dana Reid");
  assert.deepEqual(rows[0].playlist_names, ["Break points"]);
  assert.equal(rows[0].point_count > 0, true);
  assert.equal(rows[0].opponent_name, "Sam Ellis");

  await db.query(
    "insert into user_preferences(user_id, email_shared_playlists) values ($1, false)",
    [PLAYER],
  );
  assert.deepEqual(await due(), []);
  await db.query("update user_preferences set email_shared_playlists = true");
  await db.query("insert into notification_sends values ($1)", [
    `playlist_shared:${MATCH}:${PLAYER}`,
  ]);
  assert.deepEqual(await due(), []);
  await db.query("delete from notification_sends");
});

test("opening a playlist clears it, and the email with it", async () => {
  await as(PLAYER, "select mark_playlist_opened($1)", [LIST]);
  const n = await news(PLAYER);
  assert.equal(n.playlists[0].read, true);
  assert.deepEqual(n.notes.find((x) => x.point_id === T1).playlist_ids, []);
  // The point itself is still unread until its note is.
  assert.equal(n.notes.find((x) => x.point_id === T1).read, false);
  assert.deepEqual(await due(), []);
});

test("reading a point's notes clears it; an answer makes it new again", async () => {
  await as(PLAYER, "select mark_point_notes_read($1)", [T1]);
  assert.equal(
    (await news(PLAYER)).notes.find((x) => x.point_id === T1).read,
    true,
  );

  await note(PLAYER, T1, "Got it");
  const back = (await news(COACH)).notes.find((x) => x.point_id === T1);
  assert.equal(back.replied, true);
  assert.equal(back.read, false);
});

test("nobody marks what they cannot read, or writes the tables directly", async () => {
  await as(
    OUTSIDER,
    "select mark_playlist_opened($1), mark_point_notes_read($2)",
    [LIST, T1],
  );
  await as(PLAYER, "select mark_point_notes_read($1)", [F1]);
  const { rows } = await db.query(
    "select 1 from point_note_views where user_id = $1 or point_id = $2 union all select 1 from match_playlist_views where user_id = $1",
    [OUTSIDER, F1],
  );
  assert.equal(rows.length, 0);
  await assert.rejects(
    as(PLAYER, `insert into point_note_views(point_id) values ('${T2}')`),
    /permission denied/,
  );
  assert.equal(
    (await as(COACH, "select 1 from match_playlist_views")).length,
    0,
  );
  await assert.rejects(
    as(PLAYER, "select * from shared_playlist_mail_due()"),
    /permission denied/,
  );
});

test("turning the eye off takes the news back; on again is new", async () => {
  await as(
    COACH,
    "update match_playlists set visible_to_players = false where id = $1",
    [LIST],
  );
  assert.deepEqual((await news(PLAYER)).playlists, []);
  await as(
    COACH,
    "update match_playlists set visible_to_players = true where id = $1",
    [LIST],
  );
  assert.equal((await news(PLAYER)).playlists[0].read, false);
});

// ── The chat on a playlist's cover, and "Seen" ──────────────────────────────

const reply = (user, body, list = LIST) =>
  as(
    user,
    "insert into match_playlist_notes(playlist_id, body) values ($1, $2) returning id, author_id",
    [list, body],
  );
const readers = async (user, match = MATCH) =>
  as(user, "select * from match_note_readers($1)", [match]);

// As this migration left it. 20261225190000 moves the name to whoever edits
// last (match-main-ideas.test.mjs).
test("the message keeps its first writer and time through an edit", async () => {
  const [old] = (
    await db.query(
      "select note_by, note_at from match_playlists where name = 'Old'",
    )
  ).rows;
  assert.deepEqual(old, { note_by: null, note_at: null });
  const set = (user, note) =>
    as(
      user,
      "update match_playlists set note = $2 where id = $1 returning note_by, note_at",
      [LIST, note],
    );
  const [first] = await set(COACH, "Set your feet early");
  assert.equal(first.note_by, COACH);
  const [edited] = await set(STAFF, "Set your feet early.");
  assert.deepEqual(edited, first);
  await assert.rejects(
    as(COACH, "update match_playlists set note_by = $1", [STAFF]),
    /permission denied/,
  );
});

test("whoever can open the playlist replies; nobody else, and never as someone else", async () => {
  const [mine] = await reply(PLAYER, "Should I hit more crosscourt?");
  assert.equal(mine.author_id, PLAYER);
  await reply(MATE, "I would");
  await assert.rejects(reply(OUTSIDER, "Hi"), /row-level security/);
  await assert.rejects(reply(PLAYER, "   "), /check constraint/);
  await assert.rejects(
    as(
      PLAYER,
      `insert into match_playlist_notes(playlist_id, author_id, body) values ('${LIST}', '${COACH}', 'x')`,
    ),
    /permission denied/,
  );
  assert.equal(
    (await as(OUTSIDER, "select 1 from match_playlist_notes")).length,
    0,
  );

  // Hidden from players: they neither read nor write, staff still do.
  const eye = (on) =>
    as(
      COACH,
      "update match_playlists set visible_to_players = $2 where id = $1",
      [LIST, on],
    );
  await eye(false);
  assert.equal(
    (await as(PLAYER, "select 1 from match_playlist_notes")).length,
    0,
  );
  await assert.rejects(reply(PLAYER, "Still here?"), /row-level security/);
  assert.equal(
    (await as(STAFF, "select 1 from match_playlist_notes")).length,
    2,
  );
  assert.deepEqual(
    await as(
      PLAYER,
      "select * from match_playlist_people($1) where user_id = $2",
      [MATCH, MATE],
    ),
    [],
  );
  await eye(true);
});

test("authors delete their own reply, staff any", async () => {
  const [{ id: his }] = await reply(MATE, "Delete me");
  const del = (user) =>
    as(user, "delete from match_playlist_notes where id = $1 returning id", [
      his,
    ]);
  assert.equal((await del(PLAYER)).length, 0);
  assert.equal((await del(STAFF)).length, 1);
});

test("names, pictures and roles for the people on the covers", async () => {
  const rows = await as(PLAYER, "select * from match_playlist_people($1)", [
    MATCH,
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.user_id, r]));
  assert.equal(by[COACH].display_name, "Dana Reid");
  assert.equal(by[COACH].role, "coach");
  assert.equal(by[MATE].role, "player");
  assert.deepEqual(
    await as(OUTSIDER, "select * from match_playlist_people($1)", [MATCH]),
    [],
  );
});

test("a reply is news on its playlist until the playlist is opened", async () => {
  const mine = (await news(COACH)).notes.filter((x) => x.playlist_id === LIST);
  assert.equal(mine.length, 2);
  assert.ok(mine.every((x) => !x.read && x.replied && x.point_id === null));
  assert.deepEqual(mine[0].playlist_ids, [LIST]);
  await as(COACH, "select mark_playlist_opened($1)", [LIST]);
  assert.ok(
    (await news(COACH)).notes
      .filter((x) => x.playlist_id === LIST)
      .every((x) => x.read && x.playlist_ids.length === 0),
  );
});

test("only the writer learns who has seen the newest thing they wrote", async () => {
  // The coach opened the cover after the player's reply.
  const seen = await readers(PLAYER);
  assert.deepEqual(
    seen.filter((r) => r.playlist_id === LIST).map((r) => r.display_name),
    ["Dana Reid"],
  );
  // Nobody has opened it since the teammate's own look, and an outsider asks in vain.
  assert.deepEqual(await readers(OUTSIDER), []);
  // A newer note starts over.
  await reply(PLAYER, "One more thing");
  assert.equal(
    (await readers(PLAYER)).filter((r) => r.playlist_id === LIST).length,
    0,
  );

  // Points: notes from before this shipped say nothing about who read them.
  const points = await readers(COACH);
  assert.ok(!points.some((r) => r.point_id === T3));
  await note(COACH, T2, "Split step");
  assert.ok(!(await readers(COACH)).some((r) => r.point_id === T2));
  await as(PLAYER, "select mark_point_notes_read($1)", [T2]);
  assert.deepEqual(
    (await readers(COACH))
      .filter((r) => r.point_id === T2)
      .map((r) => r.user_id),
    [PLAYER],
  );
});
