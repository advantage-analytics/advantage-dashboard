import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `point_note_author_roles(uuid)` (20261215200000): the team role of each
 * note author on one match. The migration runs for real against the tables
 * and helpers it reads, cut down from the live catalog of 2026-12-15.
 *
 * The behaviour tests run with 20261224201934 on top, which has both note
 * author functions check the caller's workspace once instead of per point.
 */

const MIGRATION = "20261215200000_point_note_author_roles.sql";
const CHECK_ONCE = "20261224201934_point_note_authors_check_once.sql";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// People.
const COACH = id(1); // coach of HOME
const PLAYER = id(2); // player of HOME, uploaded TEAM_MATCH
const FORMER = id(3); // wrote a note on TEAM_MATCH, no longer a member of HOME
const RIVAL_COACH = id(4); // coach of RIVAL, no tie to HOME
const OPPONENT = id(5); // claimed the opponent's profile on TEAM_MATCH
const SOLO = id(6); // owns PERSONAL_MATCH
const GUEST = id(7); // wrote a note on PERSONAL_MATCH, not its creator
const HOME_OWNER = id(8); // owner of HOME, wrote no note
// Programs and the opponent's roster row.
const HOME = id(11);
const RIVAL = id(12);
const OPPONENT_PROFILE = id(13);
// Matches and their points.
const TEAM_MATCH = id(21);
const PERSONAL_MATCH = id(22);
const T1 = id(31);
const T2 = id(32);
const P1 = id(41);

const migrationSql = (file = MIGRATION) =>
  readFile(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );

// `auth.uid()` reads a plain session setting (live it reads the JWT). The
// helpers and point_note_authors() are the live bodies.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;

    create table users(
      id uuid primary key references auth.users(id),
      first_name text,
      last_name text,
      avatar_path text
    );
    create table programs(id uuid primary key);
    create table program_members(
      id uuid primary key default gen_random_uuid(),
      program_id uuid not null references programs(id),
      user_id uuid not null references users(id),
      role text not null check (role in ('owner', 'coach', 'staff', 'player'))
    );
    create unique index program_members_program_user_key on program_members (program_id, user_id);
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
      match_id uuid not null references matches(id) on delete cascade
    );
    create table point_notes(
      id uuid primary key default gen_random_uuid(),
      point_id uuid not null references points(id) on delete cascade,
      author_id uuid not null references auth.users(id) on delete cascade,
      body text not null
    );
    alter table program_members enable row level security;
    alter table point_notes enable row level security;
    alter table matches enable row level security;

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
    create function public.visible_match_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select m.id
        from public.matches m
       where case
               when m.scouting then
                 case
                   when m.program_id is not null then
                     m.program_id in (
                       select pm.program_id from public.program_members pm
                        where pm.user_id = (select auth.uid())
                          and pm.role in ('owner', 'coach', 'staff')
                     )
                   else (select auth.uid()) = m.created_by
                 end
               else
                 (select auth.uid()) = m.created_by
                 or m.player1_id in (select public.my_player_ids())
                 or m.player2_id in (select public.my_player_ids())
                 or m.program_id in (
                   select pm.program_id from public.program_members pm
                    where pm.user_id = (select auth.uid())
                 )
             end;
    $$;
    create function public.point_in_my_workspace(p_point_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (
        select 1
          from public.points p
          join public.matches m on m.id = p.match_id
         where p.id = p_point_id
           and m.id in (select public.visible_match_ids())
           and (
             m.created_by = auth.uid()
             or (m.program_id is not null
                 and public.user_program_role(m.program_id) is not null)
           )
      );
    $$;
    create function public.point_note_authors(p_match_id uuid)
      returns table(user_id uuid, display_name text, avatar_path text)
      language sql stable security definer set search_path = '' as $$
      select distinct u.id,
             nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
             u.avatar_path
        from public.point_notes n
        join public.points p on p.id = n.point_id
        join public.users u on u.id = n.author_id
       where p.match_id = p_match_id
         and public.point_in_my_workspace(p.id);
    $$;
    revoke execute on all functions in schema public from public;
    grant execute on all functions in schema public to authenticated, service_role;

    insert into auth.users(id) values
      ('${COACH}'), ('${PLAYER}'), ('${FORMER}'), ('${RIVAL_COACH}'),
      ('${OPPONENT}'), ('${SOLO}'), ('${GUEST}'), ('${HOME_OWNER}');
    insert into users(id, first_name) select u.id, 'Name' from auth.users u;
    insert into programs(id) values ('${HOME}'), ('${RIVAL}');
    insert into program_members(program_id, user_id, role) values
      ('${HOME}', '${HOME_OWNER}', 'owner'),
      ('${HOME}', '${COACH}', 'coach'),
      ('${HOME}', '${PLAYER}', 'player'),
      ('${RIVAL}', '${RIVAL_COACH}', 'coach'),
      -- A role in ANOTHER program must never leak onto HOME's match.
      ('${RIVAL}', '${FORMER}', 'staff');
    insert into program_players(id, program_id, claimed_by_user_id) values
      ('${OPPONENT_PROFILE}', '${RIVAL}', '${OPPONENT}');
    insert into matches(id, created_by, program_id, player1_id, player2_id) values
      ('${TEAM_MATCH}', '${PLAYER}', '${HOME}', '${PLAYER}', '${OPPONENT_PROFILE}'),
      ('${PERSONAL_MATCH}', '${SOLO}', null, '${SOLO}', null);
    insert into points(id, match_id) values
      ('${T1}', '${TEAM_MATCH}'), ('${T2}', '${TEAM_MATCH}'),
      ('${P1}', '${PERSONAL_MATCH}');
    insert into point_notes(point_id, author_id, body) values
      ('${T1}', '${COACH}', 'Split step late'),
      ('${T2}', '${COACH}', 'Better'),
      ('${T1}', '${PLAYER}', 'Felt rushed'),
      ('${T2}', '${PLAYER}', 'Agreed'),
      ('${T2}', '${FORMER}', 'From last season'),
      ('${P1}', '${SOLO}', 'Second serve'),
      ('${P1}', '${GUEST}', 'Nice one');
  `);
  return db;
}

async function migrated() {
  const db = await fixture();
  await db.exec(await migrationSql());
  return db;
}

async function withDb(fn) {
  const db = await migrated();
  try {
    await db.exec(await migrationSql(CHECK_ONCE));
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

const roles = async (db, match) =>
  (
    await db.query(
      "select user_id, role from public.point_note_author_roles($1) order by user_id",
      [match],
    )
  ).rows;

const authorIds = async (db, match) =>
  (
    await db.query(
      "select user_id from public.point_note_authors($1) order by user_id",
      [match],
    )
  ).rows.map((r) => r.user_id);

const TEAM_ROLES = [
  { user_id: COACH, role: "coach" },
  { user_id: PLAYER, role: "player" },
  { user_id: FORMER, role: null },
];

// ── Roles ───────────────────────────────────────────────────────────────────

test("a team match returns each author once: the coach, the player, and null for a non-member", () =>
  withDb(async (db) => {
    // The coach and the player each wrote two notes; FORMER holds a staff
    // role in another program, which is not this match's.
    assert.deepEqual(await as(db, COACH, () => roles(db, TEAM_MATCH)), [
      ...TEAM_ROLES,
    ]);
  }));

test("a player reads the same roles as staff, though they cannot read the members table", () =>
  withDb(async (db) => {
    assert.deepEqual(await as(db, PLAYER, () => roles(db, TEAM_MATCH)), [
      ...TEAM_ROLES,
    ]);
    // No policy and no grant: the role comes from the function alone.
    await assert.rejects(
      as(db, PLAYER, () => db.query("select * from program_members")),
      /permission denied/,
    );
  }));

test("a member who wrote no note is not returned", () =>
  withDb(async (db) => {
    const rows = await as(db, HOME_OWNER, () => roles(db, TEAM_MATCH));
    assert.deepEqual(rows, TEAM_ROLES);
    assert.ok(!rows.some((r) => r.user_id === HOME_OWNER));
  }));

test("a personal match returns owner for its creator and null for any other author", () =>
  withDb(async (db) => {
    assert.deepEqual(await as(db, SOLO, () => roles(db, PERSONAL_MATCH)), [
      { user_id: SOLO, role: "owner" },
      { user_id: GUEST, role: null },
    ]);
  }));

test("a role changes with the membership, and leaving turns it null", () =>
  withDb(async (db) => {
    await db.exec(
      `update program_members set role = 'staff' where user_id = '${COACH}' and program_id = '${HOME}';
       delete from program_members where user_id = '${PLAYER}' and program_id = '${HOME}'`,
    );
    assert.deepEqual(await as(db, COACH, () => roles(db, TEAM_MATCH)), [
      { user_id: COACH, role: "staff" },
      { user_id: PLAYER, role: null },
      { user_id: FORMER, role: null },
    ]);
  }));

// ── Who gets rows ───────────────────────────────────────────────────────────

test("a caller outside the workspace gets no rows", () =>
  withDb(async (db) => {
    // The opponent can see the match itself; that is the case that matters.
    assert.deepEqual(
      await as(db, OPPONENT, () =>
        db.query("select public.visible_match_ids() as id"),
      ).then((r) => r.rows),
      [{ id: TEAM_MATCH }],
    );
    for (const who of [RIVAL_COACH, OPPONENT, SOLO, GUEST, FORMER]) {
      assert.deepEqual(await as(db, who, () => roles(db, TEAM_MATCH)), [], who);
    }
    // Writing a note on a personal match does not put you in its workspace.
    for (const who of [COACH, PLAYER, GUEST]) {
      assert.deepEqual(
        await as(db, who, () => roles(db, PERSONAL_MATCH)),
        [],
        who,
      );
    }
    // A match that does not exist reads the same.
    assert.deepEqual(await as(db, COACH, () => roles(db, id(999))), []);
  }));

test("with no user id it returns nothing, and signed out it cannot be run", () =>
  withDb(async (db) => {
    assert.deepEqual(await roles(db, TEAM_MATCH), []);
    await db.exec("set role service_role");
    try {
      assert.deepEqual(await roles(db, TEAM_MATCH), []);
    } finally {
      await db.exec("reset role");
    }
    await db.exec("set role anon");
    try {
      await assert.rejects(roles(db, TEAM_MATCH), /permission denied/);
    } finally {
      await db.exec("reset role");
    }
  }));

test("it answers for exactly the authors point_note_authors answers for", () =>
  withDb(async (db) => {
    for (const [who, match] of [
      [COACH, TEAM_MATCH],
      [PLAYER, TEAM_MATCH],
      [SOLO, PERSONAL_MATCH],
      [RIVAL_COACH, TEAM_MATCH],
      [OPPONENT, TEAM_MATCH],
      [COACH, PERSONAL_MATCH],
    ]) {
      assert.deepEqual(
        await as(db, who, async () =>
          (await roles(db, match)).map((r) => r.user_id),
        ),
        await as(db, who, () => authorIds(db, match)),
        `${who} ${match}`,
      );
    }
  }));

// ── The file itself ─────────────────────────────────────────────────────────

test("the migration only adds: every existing function is unchanged and one is new", async () => {
  const snapshot = async (db) =>
    (
      await db.query(
        `select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def,
                coalesce(p.proacl::text, '') as acl
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname in ('public', 'auth') order by 1`,
      )
    ).rows;
  const tables = async (db) =>
    (
      await db.query(
        `select table_name, column_name, data_type from information_schema.columns
          where table_schema in ('public', 'auth') order by 1, 2`,
      )
    ).rows;

  const before = await fixture();
  const after = await migrated();
  try {
    const added = "point_note_author_roles(uuid)";
    assert.deepEqual(
      (await snapshot(after)).filter((f) => f.fn !== added),
      await snapshot(before),
    );
    assert.deepEqual(await tables(after), await tables(before));

    const { rows } = await after.query(
      `select p.prosecdef, p.provolatile, p.proconfig,
              pg_get_function_result(p.oid) as result,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service_role,
              exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as public
         from pg_proc p where p.oid = 'public.${added}'::regprocedure`,
    );
    assert.deepEqual(rows, [
      {
        prosecdef: true,
        provolatile: "s",
        proconfig: ['search_path=""'],
        result: "TABLE(user_id uuid, role text)",
        anon: false,
        authenticated: true,
        service_role: true,
        public: false,
      },
    ]);
  } finally {
    await before.close();
    await after.close();
  }
});

test("the file creates one function, replaces and drops nothing, and grants nothing to anon", async () => {
  const code = (await migrationSql())
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.equal((code.match(/\bcreate\b/g) ?? []).length, 1);
  assert.match(code, /create function public\.point_note_author_roles\(/);
  assert.doesNotMatch(code, /\b(or replace|drop|alter|delete|update|insert)\b/);
  assert.doesNotMatch(code, /\bto anon\b/);
  assert.match(code, /security definer\s+set search_path = ''/);
  assert.match(code, /public\.point_in_my_workspace\(p\.id\)/);
  assert.match(
    code,
    /revoke execute on function public\.point_note_author_roles\(uuid\) from public, anon;/,
  );
  assert.match(
    code,
    /grant execute on function public\.point_note_author_roles\(uuid\) to authenticated, service_role;/,
  );
});

// ── 20261224201934: one workspace check per call ────────────────────────────

const authors = async (db, match) =>
  (
    await db.query(
      "select * from public.point_note_authors($1) order by user_id",
      [match],
    )
  ).rows;

test("checking once answers every caller as checking every point did", async () => {
  const db = await migrated();
  try {
    // A match with points and no notes, and one with neither.
    await db.exec(`
      insert into matches(id, created_by, program_id) values
        ('${id(23)}', '${COACH}', '${HOME}'), ('${id(24)}', '${COACH}', '${HOME}');
      insert into points(id, match_id) values ('${id(51)}', '${id(23)}');
    `);
    const answers = async () => {
      const all = {};
      for (let who = 1; who <= 9; who++)
        for (const match of [TEAM_MATCH, PERSONAL_MATCH, id(23), id(24)])
          all[`${who} ${match}`] = await as(db, id(who), async () => [
            await authors(db, match),
            await roles(db, match),
          ]);
      return all;
    };
    const grants = async () =>
      (
        await db.query(
          `select proname, proacl::text, prosecdef, provolatile, proconfig
             from pg_proc where proname like 'point_note_author%' order by 1`,
        )
      ).rows;
    const before = [await answers(), await grants()];
    await db.exec(await migrationSql(CHECK_ONCE));
    assert.deepEqual([await answers(), await grants()], before);
    assert.equal(before[0][`1 ${TEAM_MATCH}`][0].length, 3);
  } finally {
    await db.close();
  }
});

test("a match of many points asks for the workspace once per call", () =>
  withDb(async (db) => {
    await db.exec(`
      insert into points(id, match_id)
        select gen_random_uuid(), '${TEAM_MATCH}' from generate_series(1, 200);
      analyze points; analyze point_notes;
      create sequence workspace_checks;
      alter function public.point_in_my_workspace(uuid) rename to point_in_my_workspace_real;
      create function public.point_in_my_workspace(p_point_id uuid) returns boolean
        language sql stable security definer set search_path = '' as $$
        select nextval('public.workspace_checks') > 0
           and public.point_in_my_workspace_real(p_point_id);
      $$;
    `);
    const checks = async () =>
      Number(
        (await db.query("select nextval('workspace_checks') as n")).rows[0].n,
      );
    for (const read of [authors, roles]) {
      const start = await checks();
      assert.equal((await as(db, COACH, () => read(db, TEAM_MATCH))).length, 3);
      // One of the two steps is this test's own nextval.
      assert.equal((await checks()) - start, 2);
    }
  }));
