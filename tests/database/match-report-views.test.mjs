import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// match_report_views: a person reads and records only their own opened
// reports, only for matches they can read, and every match that existed when
// it shipped counts as opened.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [owner, player, outsider] = [id(1), id(2), id(3)];
const program = id(9);
const [teamMatch, soloMatch, later] = [id(20), id(21), id(22)];
const [film, held] = [id(23), id(24)];
let db;

/** Run as a signed-in person, always rolled back to a clean role after. */
async function as(user, sql, params = []) {
  await db.exec(
    `set request.jwt.claim.sub = '${user}'; set role authenticated;`,
  );
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role;");
  }
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table users(id uuid primary key);
    create table program_members(program_id uuid, user_id uuid, role text);
    create table matches(id uuid primary key, program_id uuid, created_by uuid, scouting boolean not null default false);
    create table match_player_settings(match_id uuid primary key, held_from_players boolean);
    create function visible_match_ids() returns setof uuid
      language sql stable security definer set search_path = '' as $$
      select m.id from public.matches m where m.created_by = auth.uid()
         or m.program_id in (select pm.program_id from public.program_members pm where pm.user_id = auth.uid()) $$;
    insert into users values ('${owner}'), ('${player}'), ('${outsider}');
    insert into program_members values ('${program}', '${owner}', 'owner'), ('${program}', '${player}', 'player');
    insert into matches values ('${teamMatch}', '${program}', '${owner}', false), ('${soloMatch}', null, '${outsider}', false),
      ('${film}', '${program}', '${owner}', true), ('${held}', '${program}', '${owner}', false);
    insert into match_player_settings values ('${held}', true);
  `);
  for (const file of [
    "20261223025628_match_report_views.sql",
    "20261223034815_match_report_views_hidden_matches.sql",
  ]) {
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  }
  await db.exec(
    `insert into matches values ('${later}', '${program}', '${owner}');`,
  );
});
after(() => db.close());

const mine = (user) =>
  as(user, "select match_id from match_report_views order by 1").then((rows) =>
    rows.map((row) => row.match_id),
  );

test("existing matches start opened, later ones do not", async () => {
  assert.deepEqual(await mine(owner), [teamMatch, film, held]);
  // Neither scouting film nor a held match: their ids are not the player's.
  assert.deepEqual(await mine(player), [teamMatch]);
  assert.deepEqual(await mine(outsider), [soloMatch]);
});

test("opening saves one row, for that person alone, however often", async () => {
  const open =
    "insert into match_report_views (match_id) values ($1) on conflict (user_id, match_id) do nothing";
  await as(player, open, [later]);
  await as(player, open, [later]);
  assert.deepEqual(await mine(player), [teamMatch, later]);
  assert.deepEqual(await mine(owner), [teamMatch, film, held]);
});

test("not for a match they cannot read, nor in another person's name", async () => {
  await assert.rejects(
    as(outsider, "insert into match_report_views (match_id) values ($1)", [
      later,
    ]),
    /row-level security/,
  );
  await assert.rejects(
    as(
      player,
      "insert into match_report_views (user_id, match_id) values ($1, $2)",
      [owner, later],
    ),
    /row-level security/,
  );
});

test("opened stays opened, and signed out reads nothing", async () => {
  await assert.rejects(
    as(player, "delete from match_report_views"),
    /permission denied/,
  );
  await db.exec("set role anon;");
  await assert.rejects(
    db.query("select * from match_report_views"),
    /permission denied/,
  );
  await db.exec("reset role;");
});
