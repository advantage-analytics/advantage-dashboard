import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migrations = [
  "20261125180000_scouting_matches.sql",
  "20261125190000_scouting_access.sql",
];

const program = "00000000-0000-4000-8000-000000000001";
const rival = "00000000-0000-4000-8000-000000000002";
const rosterPlayer = "00000000-0000-4000-8000-000000000003";
const scoutedPlayer = "00000000-0000-4000-8000-000000000004";
const scoutedOpponent = "00000000-0000-4000-8000-000000000005";
const user = "00000000-0000-4000-8000-000000000006";
const entry = "00000000-0000-4000-8000-000000000007";

// `matches` as the live catalog had it on 2026-11-25, cut down to the columns,
// foreign keys and checks these migrations read or sit beside. `player1_id`
// and `player2_id` carry no foreign key live either.
//
// Around it, what the access migration replaces or calls, as the live catalog
// defined each one: the four `matches` policies, `visible_match_ids()` and the
// SELECT policies on `points`, `shots` and `match_stats` that read through it,
// the membership helpers, and Ask's scope functions. Two stand-ins: `auth.uid()`
// and `ask.viewer()` read a plain session setting (live they read the JWT and a
// signed setting), and `ask.my_matches()` starts as an empty function of the
// live signature, since the migration replaces its whole body.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role ask_reader;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;

    create table programs(id uuid primary key);
    create table program_players(
      id uuid primary key,
      program_id uuid not null references programs(id),
      claimed_by_user_id uuid,
      merged_into_id uuid,
      archived_at timestamptz
    );
    create table program_members(
      program_id uuid not null references programs(id),
      user_id uuid not null,
      role text not null check (role in ('owner', 'coach', 'staff', 'player')),
      primary key (program_id, user_id)
    );
    create table program_event_entries(id uuid primary key);
    create table matches(
      id uuid primary key default gen_random_uuid(),
      player1_name text not null,
      player2_name text not null,
      date timestamptz not null,
      player1_id uuid,
      player2_id uuid,
      created_by uuid,
      match_type text,
      program_id uuid references programs(id) on delete set null,
      event_entry_id uuid references program_event_entries(id) on delete set null,
      opponent_player_id uuid references program_players(id) on delete set null,
      opponent_program_id uuid references programs(id) on delete set null,
      opponent_school text,
      opponent_unattached boolean not null default false,
      exclude_from_training boolean not null default false,
      constraint matches_opponent_program_or_school_check check (opponent_program_id is null or opponent_school is null),
      constraint matches_opponent_unattached_exclusive_check check (not opponent_unattached or (opponent_program_id is null and opponent_school is null))
    );
    create table points(id uuid primary key default gen_random_uuid(), match_id uuid not null references matches(id) on delete cascade);
    create table shots(id uuid primary key default gen_random_uuid(), match_id uuid not null references matches(id) on delete cascade);
    create table match_stats(id uuid primary key default gen_random_uuid(), match_id uuid not null references matches(id) on delete cascade);
    grant select, insert, update, delete on matches, points, shots, match_stats to authenticated, service_role;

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
    create function public.is_program_owner(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce(public.user_program_role(p_program_id) = 'owner', false);
    $$;
    create function public.visible_match_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select m.id from public.matches m
       where (select auth.uid()) = m.created_by
          or m.player1_id in (select public.my_player_ids())
          or m.player2_id in (select public.my_player_ids())
          or m.program_id in (
            select pm.program_id from public.program_members pm
             where pm.user_id = (select auth.uid()));
    $$;

    alter table matches enable row level security;
    create policy "Users can read matches they created or played in" on matches for select to authenticated
      using ((select auth.uid()) = created_by
        or player1_id in (select my_player_ids())
        or player2_id in (select my_player_ids())
        or (program_id is not null and user_program_role(program_id) is not null));
    create policy "Users can insert own matches" on matches for insert to authenticated
      with check ((select auth.uid()) = created_by);
    create policy "Users can update own matches" on matches for update
      using ((select auth.uid()) = created_by) with check ((select auth.uid()) = created_by);
    create policy "Users can delete own matches" on matches for delete
      using ((select auth.uid()) = created_by);

    alter table points enable row level security;
    alter table shots enable row level security;
    alter table match_stats enable row level security;
    create policy "Users can view points for their own matches" on points for select to authenticated
      using (match_id in (select visible_match_ids()));
    create policy "Users can view shots for their own matches" on shots for select to authenticated
      using (match_id in (select visible_match_ids()));
    create policy "Users can view stats for their own matches" on match_stats for select to authenticated
      using (match_id in (select visible_match_ids()));

    create schema ask;
    grant usage on schema ask to ask_reader;
    create function ask.viewer() returns uuid language sql stable security definer set search_path = ''
      as $$ select nullif(pg_catalog.current_setting('ask.viewer', true), '')::uuid $$;
    create function ask.scope_program_id() returns uuid language sql stable set search_path = ''
      as $$ select nullif(pg_catalog.current_setting('ask.program_id', true), '')::uuid $$;
    create function ask.viewer_is_member(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (
        select 1 from public.program_members pm
         where pm.program_id = p_program_id and pm.user_id = (select ask.viewer()));
    $$;
    create function ask.viewer_player_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select (select ask.viewer()) where (select ask.viewer()) is not null
      union
      select pp.id from public.program_players pp
       where pp.claimed_by_user_id = (select ask.viewer()) and pp.merged_into_id is null;
    $$;
    create function ask.my_match_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select m.id from public.matches m
       where (select ask.viewer()) is not null
         and case
           when (select ask.scope_program_id()) is null then
             m.created_by = (select ask.viewer()) and m.program_id is null
           else
             m.program_id = (select ask.scope_program_id())
             and (select ask.viewer_is_member((select ask.scope_program_id())))
         end;
    $$;
    create function ask.my_matches() returns table(match_id uuid, me_is_player1 boolean)
      language sql stable security definer set search_path = ''
      as $$ select null::uuid, null::boolean where false $$;
    revoke all on function ask.viewer(), ask.viewer_is_member(uuid), ask.viewer_player_ids() from public;

    insert into programs values ('${program}'), ('${rival}');
    insert into program_players(id, program_id) values ('${rosterPlayer}', '${program}'), ('${scoutedPlayer}', '${rival}'), ('${scoutedOpponent}', '${rival}');
    insert into program_event_entries values ('${entry}');
    -- A row from before the migration: it has to pass the new check untouched.
    insert into matches(player1_name, player2_name, date, player1_id, program_id, event_entry_id)
      values ('Our Player', 'Their Player', '2026-11-01', '${rosterPlayer}', '${program}', '${entry}');
  `);
  for (const file of migrations)
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  return db;
}

const quote = (value) =>
  value === null
    ? "null"
    : typeof value === "boolean"
      ? String(value)
      : `'${value}'`;

function insert(db, columns) {
  const row = {
    player1_name: "Seat One",
    player2_name: "Seat Two",
    date: "2026-11-20",
    ...columns,
  };
  return db.query(
    `insert into matches(${Object.keys(row).join(", ")}) values (${Object.values(row).map(quote).join(", ")}) returning *`,
  );
}

const refusedByShape = (promise) =>
  assert.rejects(promise, /matches_scouting_shape/);

async function withDb(run) {
  const db = await fixture();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

test("the migration adds the four columns, their foreign keys and no audience column", () =>
  withDb(async (db) => {
    const { rows: columns } = await db.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_name = 'matches'
          and column_name in ('scouting', 'scouted_player1_id', 'player1_program_id', 'player1_school')
        order by column_name`,
    );
    assert.deepEqual(columns, [
      {
        column_name: "player1_program_id",
        data_type: "uuid",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "player1_school",
        data_type: "text",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "scouted_player1_id",
        data_type: "uuid",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "scouting",
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "false",
      },
    ]);

    const { rows: keys } = await db.query(
      `select a.attname as column_name, c.confrelid::regclass::text as target
         from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.conrelid = 'matches'::regclass and c.contype = 'f'
          and a.attname in ('scouted_player1_id', 'player1_program_id')
        order by a.attname`,
    );
    assert.deepEqual(keys, [
      { column_name: "player1_program_id", target: "programs" },
      { column_name: "scouted_player1_id", target: "program_players" },
    ]);

    const { rows: audience } = await db.query(
      `select column_name from information_schema.columns
        where table_name = 'matches' and column_name ~* 'audience|visib'`,
    );
    assert.deepEqual(audience, []);
  }));

test("rows from before the migration default to not scouting", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      "select scouting, scouted_player1_id, player1_program_id, player1_school from matches",
    );
    assert.deepEqual(rows, [
      {
        scouting: false,
        scouted_player1_id: null,
        player1_program_id: null,
        player1_school: null,
      },
    ]);
  }));

test("a scouting match is accepted with both seats and the event entry empty", () =>
  withDb(async (db) => {
    const { rows } = await insert(db, {
      scouting: true,
      program_id: program,
      scouted_player1_id: scoutedPlayer,
      player1_program_id: rival,
      opponent_player_id: scoutedOpponent,
      opponent_program_id: rival,
    });
    assert.equal(rows[0].scouting, true);
    assert.equal(rows[0].scouted_player1_id, scoutedPlayer);

    // Name-only seat one, with a typed school.
    await insert(db, {
      scouting: true,
      program_id: program,
      player1_school: "Somewhere State",
    });
  }));

test("a scouting match is refused when it seats a player in player1_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, {
        scouting: true,
        program_id: program,
        player1_id: rosterPlayer,
      }),
    );
  }));

test("a scouting match is refused when it seats a player in player2_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { scouting: true, program_id: program, player2_id: user }),
    );
  }));

test("a scouting match is refused when it is an event entry", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, {
        scouting: true,
        program_id: program,
        event_entry_id: entry,
      }),
    );
  }));

test("a scouting match may have no program", () =>
  withDb(async (db) => {
    const { rows } = await insert(db, {
      scouting: true,
      program_id: null,
      created_by: user,
      player1_school: "Somewhere State",
    });
    assert.equal(rows[0].program_id, null);
  }));

test("an ordinary match is accepted with its seats, its event entry and no seat-one scouting columns", () =>
  withDb(async (db) => {
    await insert(db, {
      program_id: program,
      player1_id: rosterPlayer,
      player2_id: user,
      event_entry_id: entry,
    });
    // Personal: no program at all.
    await insert(db, { player1_id: user, created_by: user });
  }));

test("an ordinary match is refused a scouted_player1_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, scouted_player1_id: scoutedPlayer }),
    );
  }));

test("an ordinary match is refused a player1_program_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, player1_program_id: rival }),
    );
  }));

test("an ordinary match is refused a player1_school", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, player1_school: "Somewhere State" }),
    );
  }));

test("flipping an existing row is held to the same shape", () =>
  withDb(async (db) => {
    await refusedByShape(
      db.query(
        "update matches set scouting = true where player1_id is not null",
      ),
    );
    const { rows } = await insert(db, {
      scouting: true,
      program_id: program,
      scouted_player1_id: scoutedPlayer,
    });
    await refusedByShape(
      db.query("update matches set scouting = false where id = $1", [
        rows[0].id,
      ]),
    );
  }));

test("scouting rows have a partial index on program_id", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select indexdef from pg_indexes
        where tablename = 'matches' and indexname = 'matches_program_scouting_idx'`,
    );
    assert.equal(rows.length, 1);
    assert.match(rows[0].indexdef, /\(program_id\) WHERE scouting$/);
  }));

test("the migration runs twice without error", () =>
  withDb(async (db) => {
    for (const file of migrations)
      await db.exec(
        await readFile(
          new URL(`../../supabase/migrations/${file}`, import.meta.url),
          "utf8",
        ),
      );
  }));

// ── Access (20261125190000_scouting_access) ────────────────────────────────

const owner = "00000000-0000-4000-8000-0000000000a1";
const coach = "00000000-0000-4000-8000-0000000000a2";
const staff = "00000000-0000-4000-8000-0000000000a3";
const player = "00000000-0000-4000-8000-0000000000a4";
// Uploaded the scouting film as a coach, and is a player on the roster now.
const demoted = "00000000-0000-4000-8000-0000000000a5";
// Runs the rival program: staff somewhere, a member of nothing here.
const rivalOwner = "00000000-0000-4000-8000-0000000000a6";
// Belongs to no program at all.
const stranger = "00000000-0000-4000-8000-0000000000a7";
// Created a match of their own and belongs to no program.
const former = "00000000-0000-4000-8000-0000000000a8";

// Each match is named for the one reason it is readable.
const rows = {
  scouting: "00000000-0000-4000-8000-0000000000b1",
  personalScouting: "00000000-0000-4000-8000-0000000000b2",
  teamMatch: "00000000-0000-4000-8000-0000000000b3",
  createdByFormer: "00000000-0000-4000-8000-0000000000b4",
  seatOneClaimed: "00000000-0000-4000-8000-0000000000b5",
  seatTwoLogin: "00000000-0000-4000-8000-0000000000b6",
};

async function accessFixture() {
  const db = await fixture();
  await db.exec(`
    -- The fixture's own pre-migration row would only add noise to every list.
    delete from matches;
    insert into program_members(program_id, user_id, role) values
      ('${program}', '${owner}', 'owner'),
      ('${program}', '${coach}', 'coach'),
      ('${program}', '${staff}', 'staff'),
      ('${program}', '${player}', 'player'),
      ('${program}', '${demoted}', 'player'),
      ('${rival}', '${rivalOwner}', 'owner');
    -- The stranger claimed a roster profile once: the seat-one arm.
    update program_players set claimed_by_user_id = '${stranger}' where id = '${rosterPlayer}';

    insert into matches(id, player1_name, player2_name, date, scouting, program_id, created_by, scouted_player1_id, player1_program_id) values
      ('${rows.scouting}', 'scouting', 'x', '2026-11-20', true, '${program}', '${demoted}', '${scoutedPlayer}', '${rival}');
    insert into matches(id, player1_name, player2_name, date, scouting, program_id, created_by) values
      ('${rows.personalScouting}', 'personalScouting', 'x', '2026-11-20', true, null, '${coach}');
    insert into matches(id, player1_name, player2_name, date, program_id, created_by, player1_id, player2_id) values
      ('${rows.teamMatch}', 'teamMatch', 'x', '2026-11-20', '${program}', null, null, null),
      ('${rows.createdByFormer}', 'createdByFormer', 'x', '2026-11-20', null, '${former}', null, null),
      ('${rows.seatOneClaimed}', 'seatOneClaimed', 'x', '2026-11-20', null, null, '${rosterPlayer}', null),
      ('${rows.seatTwoLogin}', 'seatTwoLogin', 'x', '2026-11-20', null, null, null, '${stranger}');

    insert into points(match_id) values ('${rows.scouting}'), ('${rows.teamMatch}');
    insert into shots(match_id) values ('${rows.scouting}'), ('${rows.teamMatch}');
    insert into match_stats(match_id) values ('${rows.scouting}'), ('${rows.teamMatch}');
  `);
  return db;
}

async function withAccessDb(run) {
  const db = await accessFixture();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

// Runs as a signed-in user, the way PostgREST does: the `authenticated` role
// with the login in the JWT claim.
async function as(db, uid, run) {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`,
  );
  try {
    return await run();
  } finally {
    await db.exec(
      "reset role; select set_config('request.jwt.claim.sub', '', false);",
    );
  }
}

// Runs as Ask does: role `ask_reader`, the viewer and the selected program
// pinned in session settings. `scope` null is the personal workspace.
async function asAsk(db, uid, scope, run) {
  await db.exec(
    `set role ask_reader;
     select set_config('ask.viewer', '${uid}', false), set_config('ask.program_id', '${scope ?? ""}', false);`,
  );
  try {
    return await run();
  } finally {
    await db.exec(
      "reset role; select set_config('ask.viewer', '', false), set_config('ask.program_id', '', false);",
    );
  }
}

const readable = (db, uid) =>
  as(db, uid, async () =>
    (await db.query("select player1_name from matches order by 1")).rows.map(
      (row) => row.player1_name,
    ),
  );

const nameOf = Object.fromEntries(
  Object.entries(rows).map(([name, id]) => [id, name]),
);

const matchIdsIn = (db, uid, table) =>
  as(db, uid, async () =>
    (await db.query(`select match_id from ${table}`)).rows
      .map((row) => nameOf[row.match_id])
      .sort(),
  );

const askRows = (db, uid, scope, fn) =>
  asAsk(db, uid, scope, async () =>
    (await db.query(`select * from ask.${fn}() as t(match_id)`)).rows
      .map((row) => nameOf[row.match_id])
      .sort(),
  );

test("the SELECT policy and visible_match_ids() both call can_read_match", () =>
  withAccessDb(async (db) => {
    const { rows: policy } = await db.query(
      `select pg_get_expr(polqual, polrelid) as using,
              (select array_agg(rolname::text) from pg_roles where oid = any(polroles)) as roles
         from pg_policy
        where polrelid = 'matches'::regclass and polcmd = 'r'`,
    );
    assert.equal(policy.length, 1);
    assert.equal(policy[0].using, "can_read_match(matches.*)");
    assert.deepEqual(policy[0].roles, ["authenticated"]);

    const { rows: fn } = await db.query(
      `select prosrc, prosecdef from pg_proc where oid = 'public.visible_match_ids()'::regprocedure`,
    );
    assert.match(fn[0].prosrc, /where public\.can_read_match\(m\);\s*$/);
    assert.equal(fn[0].prosecdef, true);
  }));

test("owner, coach and staff read a program's scouting match", () =>
  withAccessDb(async (db) => {
    for (const uid of [owner, coach, staff])
      assert.ok(
        (await readable(db, uid)).includes("scouting"),
        `${uid} should read the scouting match`,
      );
    assert.deepEqual(await readable(db, owner), ["scouting", "teamMatch"]);
    assert.deepEqual(await readable(db, staff), ["scouting", "teamMatch"]);
  }));

test("a player of the program reads its matches but not its scouting film", () =>
  withAccessDb(async (db) => {
    assert.deepEqual(await readable(db, player), ["teamMatch"]);
    await as(db, player, async () => {
      const { rows: byId } = await db.query(
        "select id from matches where id = $1",
        [rows.scouting],
      );
      assert.deepEqual(byId, []);
    });
  }));

test("a non-member reads no scouting match, staff of another program included", () =>
  withAccessDb(async (db) => {
    assert.deepEqual(await readable(db, rivalOwner), []);
    assert.ok(!(await readable(db, stranger)).includes("scouting"));
    assert.ok(!(await readable(db, former)).includes("scouting"));
  }));

test("the uploader stops reading a program's scouting match once demoted, and reads it again as staff", () =>
  withAccessDb(async (db) => {
    assert.deepEqual(await readable(db, demoted), ["teamMatch"]);

    await db.query(
      "update program_members set role = 'coach' where user_id = $1",
      [demoted],
    );
    assert.deepEqual(await readable(db, demoted), ["scouting", "teamMatch"]);

    // Removed from the program altogether: having created it is not enough.
    await db.query("delete from program_members where user_id = $1", [demoted]);
    assert.deepEqual(await readable(db, demoted), []);
  }));

test("a personal scouting match is read by its creator only", () =>
  withAccessDb(async (db) => {
    assert.deepEqual(await readable(db, coach), [
      "personalScouting",
      "scouting",
      "teamMatch",
    ]);
    for (const uid of [owner, staff, player, rivalOwner, stranger])
      assert.ok(
        !(await readable(db, uid)).includes("personalScouting"),
        `${uid} should not read a personal scouting match`,
      );
  }));

test("a match that is not scouting keeps its four ways in", () =>
  withAccessDb(async (db) => {
    // Its creator.
    assert.deepEqual(await readable(db, former), ["createdByFormer"]);
    // Seat one by a claimed roster profile, seat two by the login itself.
    assert.deepEqual(await readable(db, stranger), [
      "seatOneClaimed",
      "seatTwoLogin",
    ]);
    // Any member of the match's program, the player role included.
    assert.deepEqual(await readable(db, player), ["teamMatch"]);
    // And nobody those four do not name.
    assert.deepEqual(await readable(db, rivalOwner), []);
  }));

test("points, shots and match_stats of a scouting match are hidden from the player", () =>
  withAccessDb(async (db) => {
    for (const table of ["points", "shots", "match_stats"]) {
      assert.deepEqual(
        await matchIdsIn(db, player, table),
        ["teamMatch"],
        `${table} as the player`,
      );
      assert.deepEqual(
        await matchIdsIn(db, demoted, table),
        ["teamMatch"],
        `${table} as the demoted uploader`,
      );
      assert.deepEqual(
        await matchIdsIn(db, rivalOwner, table),
        [],
        `${table} as a non-member`,
      );
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await matchIdsIn(db, uid, table),
          ["scouting", "teamMatch"],
          `${table} as staff ${uid}`,
        );
    }

    const visible = (uid) =>
      as(db, uid, async () =>
        (await db.query("select visible_match_ids() as id")).rows
          .map((row) => nameOf[row.id])
          .sort(),
      );
    assert.deepEqual(await visible(player), ["teamMatch"]);
    assert.deepEqual(await visible(coach), [
      "personalScouting",
      "scouting",
      "teamMatch",
    ]);
  }));

test("Ask returns no scouting row to a player", () =>
  withAccessDb(async (db) => {
    for (const fn of ["my_matches", "my_match_ids"]) {
      assert.deepEqual(
        await askRows(db, player, program, fn),
        ["teamMatch"],
        `${fn} as the player`,
      );
      assert.deepEqual(
        await askRows(db, demoted, program, fn),
        ["teamMatch"],
        `${fn} as the demoted uploader`,
      );
      // A non-member who names the program gets nothing at all.
      assert.deepEqual(await askRows(db, rivalOwner, program, fn), [], fn);
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["scouting", "teamMatch"],
          `${fn} as staff ${uid}`,
        );
      // The personal workspace: a personal scouting match is its creator's.
      assert.deepEqual(await askRows(db, coach, null, fn), [
        "personalScouting",
      ]);
      assert.deepEqual(await askRows(db, player, null, fn), [], fn);
      assert.deepEqual(await askRows(db, demoted, null, fn), [], fn);
    }
  }));

test("a program owner updates and deletes the program's scouting matches, and nobody else's", () =>
  withAccessDb(async (db) => {
    const update = (uid, id) =>
      as(
        db,
        uid,
        async () =>
          (
            await db.query(
              "update matches set player2_name = 'edited' where id = $1 returning id",
              [id],
            )
          ).rows.length,
      );
    const remove = (uid, id) =>
      as(
        db,
        uid,
        async () =>
          (
            await db.query("delete from matches where id = $1 returning id", [
              id,
            ])
          ).rows.length,
      );

    // Not the creator, and not an owner: nothing to write.
    for (const uid of [coach, staff, player, rivalOwner]) {
      assert.equal(await update(uid, rows.scouting), 0, `update as ${uid}`);
      assert.equal(await remove(uid, rows.scouting), 0, `delete as ${uid}`);
    }
    // Ownership reaches scouting film only: a team match and a coach's
    // personal scouting match stay creator-only.
    assert.equal(await update(owner, rows.teamMatch), 0);
    assert.equal(await remove(owner, rows.teamMatch), 0);
    assert.equal(await update(owner, rows.personalScouting), 0);
    assert.equal(await remove(owner, rows.personalScouting), 0);

    assert.equal(await update(owner, rows.scouting), 1);
    // The owner cannot hand the film to a program they do not own.
    await assert.rejects(
      as(db, owner, () =>
        db.query("update matches set program_id = $1 where id = $2", [
          rival,
          rows.scouting,
        ]),
      ),
      /row-level security/,
    );
    assert.equal(await remove(owner, rows.scouting), 1);
    const { rows: left } = await db.query(
      "select id from matches where id = $1",
      [rows.scouting],
    );
    assert.deepEqual(left, []);
  }));

test("the access functions are open to the roles that had them, and not to anon", () =>
  withAccessDb(async (db) => {
    const { rows: grants } = await db.query(
      `select f, r, has_function_privilege(r, f, 'execute') as allowed
         from unnest(array['public.can_read_match(public.matches)', 'public.visible_match_ids()', 'ask.my_matches()', 'ask.my_match_ids()']) f,
              unnest(array['anon', 'authenticated', 'service_role', 'ask_reader']) r
        order by f, r`,
    );
    const open = grants
      .filter((grant) => grant.allowed)
      .map((grant) => `${grant.f} → ${grant.r}`);
    assert.deepEqual(open, [
      "ask.my_match_ids() → ask_reader",
      "ask.my_matches() → ask_reader",
      "public.can_read_match(public.matches) → authenticated",
      "public.can_read_match(public.matches) → service_role",
      "public.visible_match_ids() → authenticated",
      "public.visible_match_ids() → service_role",
    ]);

    const { rows: fn } = await db.query(
      `select proconfig, prosecdef from pg_proc where oid = 'public.can_read_match(public.matches)'::regprocedure`,
    );
    assert.deepEqual(fn[0].proconfig, ['search_path=""']);
    assert.equal(fn[0].prosecdef, false);
  }));
