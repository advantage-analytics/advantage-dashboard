import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `match_playlists` and `match_playlist_items` (20261215120000): a named set
 * of points from one match. The migration runs for real against the tables
 * and helpers it reads, cut down from the live catalog of 2026-12-15.
 */

const MIGRATION = "20261215120000_match_playlists.sql";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// People.
const COACH = id(1); // staff of HOME
const PLAYER = id(2); // player of HOME
const RIVAL_COACH = id(3); // coach of RIVAL, no tie to HOME
const OPPONENT = id(4); // claimed the opponent's profile on TEAM_MATCH
const SOLO = id(5); // owns a personal match
// Programs and the opponent's roster row.
const HOME = id(11);
const RIVAL = id(12);
const OPPONENT_PROFILE = id(13);
// Matches and their points.
const TEAM_MATCH = id(21); // HOME's, uploaded by PLAYER
const PERSONAL_MATCH = id(22); // SOLO's
const FILM_MATCH = id(23); // HOME's scouting film
const T1 = id(31);
const T2 = id(32);
const T3 = id(33);
const P1 = id(41);
const F1 = id(51);
// Playlists seeded by the fixture.
const HIDDEN = id(61); // TEAM_MATCH, eye off
const SHOWN = id(62); // TEAM_MATCH, eye on
const SOLO_LIST = id(63); // PERSONAL_MATCH
const FILM_LIST = id(64); // FILM_MATCH, eye on

const migrationSql = () =>
  readFile(
    new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url),
    "utf8",
  );

// `auth.uid()` reads a plain session setting (live it reads the JWT). The
// helpers and the `matches` SELECT policy are the live bodies. There is
// deliberately no `visible_match_ids()` here: a policy that called it would
// fail every test below.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;

    create table programs(id uuid primary key);
    create table program_members(
      program_id uuid not null references programs(id),
      user_id uuid not null,
      role text not null check (role in ('owner', 'coach', 'staff', 'player')),
      primary key (program_id, user_id)
    );
    create table program_players(
      id uuid primary key,
      program_id uuid not null references programs(id),
      claimed_by_user_id uuid,
      merged_into_id uuid
    );
    create table matches(
      id uuid primary key,
      created_by uuid,
      program_id uuid references programs(id) on delete set null,
      player1_id uuid,
      player2_id uuid,
      scouting boolean not null default false
    );
    create table points(
      id uuid primary key,
      match_id uuid not null references matches(id) on delete cascade,
      point_number integer not null
    );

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
    create function public.user_program_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm
       where pm.user_id = (select auth.uid());
    $$;

    alter table matches enable row level security;
    alter table program_members enable row level security;
    alter table program_players enable row level security;
    create policy "Users can read matches they created or played in" on matches for select to authenticated using (
      case
        when scouting then
          case
            when program_id is not null then public.user_program_role(program_id) in ('owner', 'coach', 'staff')
            else (select auth.uid()) = created_by
          end
        else (select auth.uid()) = created_by
          or player1_id in (select public.my_player_ids())
          or player2_id in (select public.my_player_ids())
          or (program_id is not null and public.user_program_role(program_id) is not null)
      end
    );
    create policy "Members are visible to program staff" on program_members for select to authenticated
      using (user_id = (select auth.uid()) or public.is_program_staff(program_id));
    grant select on matches, points, program_members to authenticated, service_role;

    insert into auth.users(id) values
      ('${COACH}'), ('${PLAYER}'), ('${RIVAL_COACH}'), ('${OPPONENT}'), ('${SOLO}');
    insert into programs(id) values ('${HOME}'), ('${RIVAL}');
    insert into program_members(program_id, user_id, role) values
      ('${HOME}', '${COACH}', 'coach'),
      ('${HOME}', '${PLAYER}', 'player'),
      ('${RIVAL}', '${RIVAL_COACH}', 'coach');
    insert into program_players(id, program_id, claimed_by_user_id) values
      ('${OPPONENT_PROFILE}', '${RIVAL}', '${OPPONENT}');
    insert into matches(id, created_by, program_id, player1_id, player2_id, scouting) values
      ('${TEAM_MATCH}', '${PLAYER}', '${HOME}', '${PLAYER}', '${OPPONENT_PROFILE}', false),
      ('${PERSONAL_MATCH}', '${SOLO}', null, '${SOLO}', null, false),
      ('${FILM_MATCH}', '${COACH}', '${HOME}', null, null, true);
    insert into points(id, match_id, point_number) values
      ('${T1}', '${TEAM_MATCH}', 1), ('${T2}', '${TEAM_MATCH}', 2), ('${T3}', '${TEAM_MATCH}', 3),
      ('${P1}', '${PERSONAL_MATCH}', 1),
      ('${F1}', '${FILM_MATCH}', 1);
  `);
  await db.exec(await migrationSql());
  await db.exec(`
    insert into match_playlists(id, match_id, name, visible_to_players, created_by) values
      ('${HIDDEN}', '${TEAM_MATCH}', 'Backhand errors', false, '${COACH}'),
      ('${SHOWN}', '${TEAM_MATCH}', 'Serve plus one', true, '${COACH}'),
      ('${SOLO_LIST}', '${PERSONAL_MATCH}', 'Break points', false, '${SOLO}'),
      ('${FILM_LIST}', '${FILM_MATCH}', 'Their second serves', true, '${COACH}');
    insert into match_playlist_items(playlist_id, point_id, added_by) values
      ('${HIDDEN}', '${T1}', '${COACH}'),
      ('${SHOWN}', '${T1}', '${COACH}'),
      ('${SOLO_LIST}', '${P1}', '${SOLO}'),
      ('${FILM_LIST}', '${F1}', '${COACH}');
  `);
  return db;
}

async function withDb(fn) {
  const db = await fixture();
  try {
    await fn(db);
  } finally {
    await db.close();
  }
}

// Runs `fn` as a signed-in user under row security, then returns to the owner.
async function as(db, userId, fn) {
  await db.exec(
    `set request.jwt.claim.sub = '${userId}'; set role authenticated`,
  );
  try {
    return await fn();
  } finally {
    await db.exec("reset role; reset request.jwt.claim.sub");
  }
}

const column = async (db, sql) =>
  (await db.query(sql)).rows.map((r) => Object.values(r)[0]);

const playlistIds = (db) =>
  column(db, "select id from match_playlists order by id");

const itemsOf = (db, playlist) =>
  column(
    db,
    `select point_id from match_playlist_items where playlist_id = '${playlist}' order by point_id`,
  );

const addPoints = async (db, playlist, points) =>
  (
    await db.query(
      "select public.add_match_playlist_points($1, $2::uuid[]) as added",
      [playlist, points],
    )
  ).rows[0].added;

const updatedAt = async (db, playlist) =>
  (
    await db.query(
      `select updated_at from match_playlists where id = '${playlist}'`,
    )
  ).rows[0].updated_at.getTime();

// `now()` is the transaction's start; a short wait keeps two statements from
// landing on the same microsecond.
const tick = (db) => db.exec("select pg_sleep(0.01)");

// ── The item trigger ────────────────────────────────────────────────────────

test("an item whose point is in another match is refused, for the owner and for staff", () =>
  withDb(async (db) => {
    await assert.rejects(
      db.exec(
        `insert into match_playlist_items(playlist_id, point_id) values ('${HIDDEN}', '${P1}')`,
      ),
      /only holds points from its own match/,
    );
    await as(db, COACH, () =>
      assert.rejects(
        db.exec(
          `insert into match_playlist_items(playlist_id, point_id) values ('${HIDDEN}', '${F1}')`,
        ),
        /only holds points from its own match/,
      ),
    );
    // Moving an existing item onto another match's point is the same refusal.
    await assert.rejects(
      db.exec(
        `update match_playlist_items set point_id = '${P1}' where playlist_id = '${HIDDEN}'`,
      ),
      /only holds points from its own match/,
    );
    assert.deepEqual(await itemsOf(db, HIDDEN), [T1]);
  }));

test("a point of the playlist's own match is accepted", () =>
  withDb(async (db) => {
    await as(db, COACH, () =>
      db.exec(
        `insert into match_playlist_items(playlist_id, point_id) values ('${HIDDEN}', '${T2}')`,
      ),
    );
    assert.deepEqual(await itemsOf(db, HIDDEN), [T1, T2]);
  }));

// ── Adding many ─────────────────────────────────────────────────────────────

test("adding many returns only the count that was new", () =>
  withDb(async (db) => {
    // T1 is already in; T2 and T3 are new.
    assert.equal(
      await as(db, COACH, () => addPoints(db, HIDDEN, [T1, T2, T3])),
      2,
    );
    assert.deepEqual(await itemsOf(db, HIDDEN), [T1, T2, T3]);
    // Again: nothing is new.
    assert.equal(
      await as(db, COACH, () => addPoints(db, HIDDEN, [T1, T2, T3])),
      0,
    );
    const { rows } = await db.query(
      `select distinct added_by from match_playlist_items where playlist_id = '${HIDDEN}'`,
    );
    assert.deepEqual(rows, [{ added_by: COACH }]);
  }));

test("adding many skips points of another match and counts none of them", () =>
  withDb(async (db) => {
    assert.equal(
      await as(db, COACH, () => addPoints(db, HIDDEN, [T2, P1, F1, id(999)])),
      1,
    );
    assert.deepEqual(await itemsOf(db, HIDDEN), [T1, T2]);
  }));

test("adding many checks the caller itself", () =>
  withDb(async (db) => {
    // The function bypasses row security, so each refusal is its own check.
    for (const who of [PLAYER, RIVAL_COACH, OPPONENT, SOLO]) {
      await assert.rejects(
        as(db, who, () => addPoints(db, SHOWN, [T2])),
        /cannot change this playlist/,
        who,
      );
    }
    // A playlist that does not exist reads the same as one that is not yours.
    await assert.rejects(
      as(db, COACH, () => addPoints(db, id(998), [T2])),
      /cannot change this playlist/,
    );
    // No user id at all: the service role and the database owner.
    await assert.rejects(addPoints(db, SHOWN, [T2]), /Sign in/);
    assert.deepEqual(await itemsOf(db, SHOWN), [T1]);
    // The owner of a personal match may.
    assert.equal(await as(db, SOLO, () => addPoints(db, SOLO_LIST, [P1])), 0);
  }));

test("signed-out callers cannot run the function or read either table", () =>
  withDb(async (db) => {
    await db.exec("set role anon");
    try {
      await assert.rejects(addPoints(db, SHOWN, [T2]), /permission denied/);
      await assert.rejects(
        db.query("select * from match_playlists"),
        /permission denied/,
      );
      await assert.rejects(
        db.query("select * from match_playlist_items"),
        /permission denied/,
      );
    } finally {
      await db.exec("reset role");
    }
  }));

// ── Cascades ────────────────────────────────────────────────────────────────

test("deleting a match removes its playlists and their items, and no one else's", () =>
  withDb(async (db) => {
    await db.exec(`delete from matches where id = '${TEAM_MATCH}'`);
    assert.deepEqual(await playlistIds(db), [SOLO_LIST, FILM_LIST]);
    assert.deepEqual(
      await column(
        db,
        "select playlist_id from match_playlist_items order by playlist_id",
      ),
      [SOLO_LIST, FILM_LIST],
    );
  }));

test("deleting a point removes it from every playlist and keeps the playlists", () =>
  withDb(async (db) => {
    await db.exec(
      `insert into match_playlist_items(playlist_id, point_id) values ('${HIDDEN}', '${T2}')`,
    );
    await db.exec(`delete from points where id = '${T1}'`);
    assert.deepEqual(await itemsOf(db, HIDDEN), [T2]);
    assert.deepEqual(await itemsOf(db, SHOWN), []);
    assert.deepEqual(await playlistIds(db), [
      HIDDEN,
      SHOWN,
      SOLO_LIST,
      FILM_LIST,
    ]);
  }));

test("deleting a playlist removes its items; deleting a user keeps their playlists", () =>
  withDb(async (db) => {
    await as(db, COACH, () =>
      db.exec(`delete from match_playlists where id = '${SHOWN}'`),
    );
    assert.deepEqual(await itemsOf(db, SHOWN), []);
    await db.exec(`delete from auth.users where id = '${COACH}'`);
    const { rows } = await db.query(
      `select pl.created_by, i.added_by from match_playlists pl
         join match_playlist_items i on i.playlist_id = pl.id where pl.id = '${HIDDEN}'`,
    );
    assert.deepEqual(rows, [{ created_by: null, added_by: null }]);
  }));

// ── updated_at ──────────────────────────────────────────────────────────────

test("updated_at moves when items are added, added in bulk and removed", () =>
  withDb(async (db) => {
    let before = await updatedAt(db, HIDDEN);
    const untouched = await updatedAt(db, SHOWN);

    await tick(db);
    await as(db, COACH, () =>
      db.exec(
        `insert into match_playlist_items(playlist_id, point_id) values ('${HIDDEN}', '${T2}')`,
      ),
    );
    let after = await updatedAt(db, HIDDEN);
    assert.ok(after > before, "insert");

    before = after;
    await tick(db);
    await as(db, COACH, () => addPoints(db, HIDDEN, [T3]));
    after = await updatedAt(db, HIDDEN);
    assert.ok(after > before, "add many");

    before = after;
    await tick(db);
    await as(db, COACH, () =>
      db.exec(
        `delete from match_playlist_items where playlist_id = '${HIDDEN}' and point_id = '${T2}'`,
      ),
    );
    after = await updatedAt(db, HIDDEN);
    assert.ok(after > before, "delete");

    // A point deleted under the playlist changes its items too.
    before = after;
    await tick(db);
    await db.exec(`delete from points where id = '${T3}'`);
    after = await updatedAt(db, HIDDEN);
    assert.ok(after > before, "point delete");

    // Only the playlists whose items changed. SHOWN held nothing that moved.
    assert.equal(await updatedAt(db, SHOWN), untouched);
  }));

test("updated_at moves on the playlist's own update, and a client cannot set it or move the playlist", () =>
  withDb(async (db) => {
    const before = await updatedAt(db, HIDDEN);
    await tick(db);
    await as(db, COACH, () =>
      db.exec(
        `update match_playlists set name = 'Backhand', note = 'Watch the feet', visible_to_players = true where id = '${HIDDEN}'`,
      ),
    );
    assert.ok((await updatedAt(db, HIDDEN)) > before);

    await as(db, COACH, async () => {
      for (const set of [
        "updated_at = now() - interval '1 year'",
        `match_id = '${FILM_MATCH}'`,
        `created_by = '${PLAYER}'`,
      ]) {
        await assert.rejects(
          db.exec(`update match_playlists set ${set} where id = '${HIDDEN}'`),
          /permission denied/,
          set,
        );
      }
    });
    // Even the owner's update leaves the match and created_at where they were.
    await db.exec(
      `update match_playlists set match_id = '${FILM_MATCH}', created_at = 'epoch' where id = '${HIDDEN}'`,
    );
    const { rows } = await db.query(
      `select match_id, created_at > 'epoch' as kept from match_playlists where id = '${HIDDEN}'`,
    );
    assert.deepEqual(rows, [{ match_id: TEAM_MATCH, kept: true }]);
  }));

// ── Access rules ────────────────────────────────────────────────────────────

test("staff read every playlist of their program's matches, hidden or not", () =>
  withDb(async (db) => {
    assert.deepEqual(await as(db, COACH, () => playlistIds(db)), [
      HIDDEN,
      SHOWN,
      FILM_LIST,
    ]);
  }));

test("a player reads a playlist only once it is shown, and its items with it", () =>
  withDb(async (db) => {
    assert.deepEqual(await as(db, PLAYER, () => playlistIds(db)), [SHOWN]);
    assert.deepEqual(
      await as(db, PLAYER, () =>
        column(db, "select playlist_id from match_playlist_items"),
      ),
      [SHOWN],
    );
    await db.exec(
      `update match_playlists set visible_to_players = true where id = '${HIDDEN}'`,
    );
    assert.deepEqual(await as(db, PLAYER, () => playlistIds(db)), [
      HIDDEN,
      SHOWN,
    ]);
    await db.exec(`update match_playlists set visible_to_players = false`);
    assert.deepEqual(await as(db, PLAYER, () => playlistIds(db)), []);
    assert.deepEqual(
      await as(db, PLAYER, () =>
        column(db, "select playlist_id from match_playlist_items"),
      ),
      [],
    );
  }));

test("a shown playlist on scouting film still reaches no player", () =>
  withDb(async (db) => {
    // FILM_LIST has its eye on; the fixture's player reads only SHOWN.
    assert.ok(
      !(await as(db, PLAYER, () => playlistIds(db))).includes(FILM_LIST),
    );
  }));

test("another program's coach and an opponent with a claimed profile read nothing", () =>
  withDb(async (db) => {
    // The opponent can read the match itself; that is the case that matters.
    assert.deepEqual(
      await as(db, OPPONENT, () => column(db, "select id from matches")),
      [TEAM_MATCH],
    );
    for (const who of [RIVAL_COACH, OPPONENT]) {
      assert.deepEqual(await as(db, who, () => playlistIds(db)), [], who);
      assert.deepEqual(
        await as(db, who, () =>
          column(db, "select playlist_id from match_playlist_items"),
        ),
        [],
        who,
      );
    }
  }));

test("a personal match's owner reads and writes its playlists; nobody else does", () =>
  withDb(async (db) => {
    assert.deepEqual(await as(db, SOLO, () => playlistIds(db)), [SOLO_LIST]);
    await as(db, SOLO, () =>
      db.exec(
        `insert into match_playlists(match_id, name) values ('${PERSONAL_MATCH}', 'Second serves');
         update match_playlists set visible_to_players = true where id = '${SOLO_LIST}';
         delete from match_playlist_items where playlist_id = '${SOLO_LIST}'`,
      ),
    );
    assert.deepEqual(await itemsOf(db, SOLO_LIST), []);
    assert.equal((await playlistIds(db)).length, 5);
    assert.deepEqual(await as(db, COACH, () => playlistIds(db)), [
      HIDDEN,
      SHOWN,
      FILM_LIST,
    ]);
  }));

test("a new playlist starts hidden and is stamped with its creator", () =>
  withDb(async (db) => {
    const { rows } = await as(db, COACH, () =>
      db.query(
        `insert into match_playlists(match_id, name) values ('${TEAM_MATCH}', 'Returns')
         returning visible_to_players, created_by`,
      ),
    );
    assert.deepEqual(rows, [{ visible_to_players: false, created_by: COACH }]);
    // Nor in someone else's name.
    await assert.rejects(
      as(db, COACH, () =>
        db.exec(
          `insert into match_playlists(match_id, name, created_by) values ('${TEAM_MATCH}', 'Returns', '${PLAYER}')`,
        ),
      ),
      /row-level security/,
    );
  }));

test("a player cannot create, edit, delete or fill a playlist, even on a match they uploaded", () =>
  withDb(async (db) => {
    await as(db, PLAYER, async () => {
      await assert.rejects(
        db.exec(
          `insert into match_playlists(match_id, name) values ('${TEAM_MATCH}', 'Mine')`,
        ),
        /row-level security/,
      );
      await assert.rejects(
        db.exec(
          `insert into match_playlist_items(playlist_id, point_id) values ('${SHOWN}', '${T2}')`,
        ),
        /row-level security/,
      );
      // Row security filters these rather than raising: nothing changes.
      await db.exec(
        `update match_playlists set name = 'Renamed' where id = '${SHOWN}';
         delete from match_playlist_items where playlist_id = '${SHOWN}';
         delete from match_playlists where id = '${SHOWN}'`,
      );
    });
    const { rows } = await db.query(
      `select name from match_playlists where id = '${SHOWN}'`,
    );
    assert.deepEqual(rows, [{ name: "Serve plus one" }]);
    assert.deepEqual(await itemsOf(db, SHOWN), [T1]);
  }));

test("the name and note limits hold", () =>
  withDb(async (db) => {
    const insert = (name, note = null) =>
      db.query(
        `insert into match_playlists(match_id, name, note) values ('${TEAM_MATCH}', $1, $2)`,
        [name, note],
      );
    await assert.rejects(insert("   "), /check constraint/);
    await assert.rejects(insert("x".repeat(61)), /check constraint/);
    await assert.rejects(insert("ok", "x".repeat(601)), /check constraint/);
    await insert("x".repeat(60), "x".repeat(600));
  }));

// ── The file itself ─────────────────────────────────────────────────────────

test("the migration never calls visible_match_ids, and its definer functions pin search_path", async () => {
  const sql = await migrationSql();
  const code = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.doesNotMatch(code, /visible_match_ids/);
  assert.doesNotMatch(code, /\bto anon\b/);
  const definers = code.match(/security definer\s+set search_path = ''/g) ?? [];
  assert.equal(definers.length, (code.match(/security definer/g) ?? []).length);
  assert.equal(definers.length, 3);
});

test("both tables have row security on, every foreign key is indexed, and grants stop at authenticated and service_role", () =>
  withDb(async (db) => {
    assert.deepEqual(
      await column(
        db,
        `select relrowsecurity from pg_class
          where relname in ('match_playlists', 'match_playlist_items')`,
      ),
      [true, true],
    );
    assert.deepEqual(
      await column(
        db,
        `select indexname from pg_indexes
          where tablename in ('match_playlists', 'match_playlist_items') order by 1`,
      ),
      [
        "match_playlist_items_added_by_idx",
        "match_playlist_items_pkey",
        "match_playlist_items_point_id_idx",
        "match_playlists_created_by_idx",
        "match_playlists_match_id_idx",
        "match_playlists_pkey",
      ],
    );
    assert.deepEqual(
      await column(
        db,
        `select distinct grantee from information_schema.table_privileges
          where table_name in ('match_playlists', 'match_playlist_items')
            and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') order by 1`,
      ),
      ["authenticated", "service_role"],
    );
  }));
