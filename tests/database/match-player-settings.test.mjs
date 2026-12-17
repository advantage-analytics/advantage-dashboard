import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `match_player_settings` with its one write path, and
 * `programs.players_match_scope` with its setter (20261216120000). The
 * migration runs for real against the tables, grants, policies and helpers
 * it reads, cut down from the live catalog of 2026-12-16.
 */

const MIGRATION = "20261216120000_match_player_settings.sql";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// People.
const OWNER = id(1); // owner of HOME
const COACH = id(2); // coach of HOME
const STAFF = id(3); // staff of HOME
const PLAYER = id(4); // player of HOME, uploaded TEAM_MATCH
const RIVAL_COACH = id(5); // coach of RIVAL, no tie to HOME
const OPPONENT = id(6); // claimed the opponent's profile on TEAM_MATCH
const SOLO = id(7); // owns PERSONAL_MATCH, in no program
// Programs and the opponent's roster row.
const HOME = id(11);
const RIVAL = id(12);
const OPPONENT_PROFILE = id(13);
// Matches.
const TEAM_MATCH = id(21); // HOME's, uploaded by PLAYER
const PERSONAL_MATCH = id(22); // SOLO's
const FILM_MATCH = id(23); // HOME's scouting film
const RIVAL_MATCH = id(24); // RIVAL's
const MISSING_MATCH = id(29); // no such row

const migrationSql = () =>
  readFile(
    new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url),
    "utf8",
  );

// The audit actions the live CHECK allows, in its order. The setter must fit
// inside this list: the migration does not touch the constraint.
const AUDIT_ACTIONS = [
  "player.added",
  "player.updated",
  "player.archived",
  "player.claimed",
  "player.merged",
  "invite.created",
  "invite.revoked",
  "invite.accepted",
  "member.removed",
  "member.role_changed",
  "seats.changed",
  "member.account_deleted",
  "lineup.set",
  "ownership.transferred",
  "event.deleted",
  "player.restored",
  "match.attached",
  "member.left",
  "program.conference_changed",
  "console.result_added",
  "console.analysis_attached",
  "join_request.approved",
  "join_request.declined",
  "pilot.end_changed",
  "pilot.ended",
  "program.details_changed",
  "member.upload_changed",
  "program.crest_changed",
  "console.submission_reconciled",
  "match.detached",
  "match.round_changed",
  "pilot.eligibility_changed",
  "join_link.created",
  "join_link.revoked",
  "join_link.accepted",
  "join_link.mode_changed",
  "program.video_sharing_changed",
  "match.opponent_team_changed",
  "plan.set",
  "plan.cleared",
];

// `auth.uid()` reads a plain session setting (live it reads the JWT). The
// helpers and the `matches` SELECT policy are the live bodies. There is
// deliberately no `visible_match_ids()` here: a policy that called it would
// fail every test below. Table grants are the live ones: `authenticated`
// holds only SELECT on `programs`.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;

    create table users(id uuid primary key references auth.users(id));
    create table programs(
      id uuid primary key,
      org_type text not null default 'college',
      owner_user_id uuid,
      players_see_insights boolean not null default true
    );
    create table program_members(
      program_id uuid not null references programs(id),
      user_id uuid not null references users(id),
      role text not null check (role in ('owner', 'coach', 'staff', 'player')),
      primary key (program_id, user_id)
    );
    create table program_players(
      id uuid primary key,
      program_id uuid not null references programs(id),
      claimed_by_user_id uuid,
      merged_into_id uuid
    );
    create table program_audit_log(
      id bigint generated always as identity primary key,
      program_id uuid references programs(id) on delete cascade,
      actor_user_id uuid references users(id) on delete set null,
      action text not null,
      subject_id uuid,
      details jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      constraint program_audit_log_action_check check (action = any (array[
        ${AUDIT_ACTIONS.map((a) => `'${a}'`).join(", ")}
      ]))
    );
    create table matches(
      id uuid primary key,
      created_by uuid,
      program_id uuid references programs(id) on delete set null,
      player1_id uuid,
      player2_id uuid,
      scouting boolean not null default false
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
      select coalesce(
        public.user_program_role(p_program_id) in ('owner', 'coach', 'staff'), false);
    $$;
    create function public.user_program_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm
       where pm.user_id = (select auth.uid());
    $$;
    revoke execute on all functions in schema public from public;
    grant execute on all functions in schema public to authenticated, service_role;

    alter table programs enable row level security;
    alter table program_members enable row level security;
    alter table program_players enable row level security;
    alter table program_audit_log enable row level security;
    alter table matches enable row level security;
    grant select on programs to anon, authenticated;
    grant select on matches, program_members to authenticated;
    grant all on programs, program_members, program_players, program_audit_log, matches to service_role;
    create policy "College programs are readable signed out" on programs
      for select to anon using (org_type = 'college');
    create policy "Programs readable: college public, custom orgs member-only" on programs
      for select to authenticated
      using (org_type = 'college' or owner_user_id = (select auth.uid()) or user_program_role(id) is not null);
    create policy "Members are visible to program staff" on program_members for select to authenticated
      using (user_id = (select auth.uid()) or public.is_program_staff(program_id));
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

    insert into auth.users(id) values
      ('${OWNER}'), ('${COACH}'), ('${STAFF}'), ('${PLAYER}'),
      ('${RIVAL_COACH}'), ('${OPPONENT}'), ('${SOLO}');
    insert into users(id) select u.id from auth.users u;
    insert into programs(id) values ('${HOME}'), ('${RIVAL}');
    insert into program_members(program_id, user_id, role) values
      ('${HOME}', '${OWNER}', 'owner'),
      ('${HOME}', '${COACH}', 'coach'),
      ('${HOME}', '${STAFF}', 'staff'),
      ('${HOME}', '${PLAYER}', 'player'),
      ('${RIVAL}', '${RIVAL_COACH}', 'coach');
    insert into program_players(id, program_id, claimed_by_user_id) values
      ('${OPPONENT_PROFILE}', '${RIVAL}', '${OPPONENT}');
    insert into matches(id, created_by, program_id, player1_id, player2_id, scouting) values
      ('${TEAM_MATCH}', '${PLAYER}', '${HOME}', '${PLAYER}', '${OPPONENT_PROFILE}', false),
      ('${PERSONAL_MATCH}', '${SOLO}', null, '${SOLO}', null, false),
      ('${FILM_MATCH}', '${COACH}', '${HOME}', null, null, true),
      ('${RIVAL_MATCH}', '${RIVAL_COACH}', '${RIVAL}', null, null, false);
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

const COLUMNS =
  "match_id, players_see_statistics, players_see_visualizations, held_from_players";

// The setter returns the stored row; read its columns out of the composite.
const setSettings = (db, who, match, statistics, visualizations, held) =>
  as(db, who, async () => {
    const { rows } = await db.query(
      `select ${COLUMNS} from public.set_match_player_settings($1, $2, $3, $4)`,
      [match, statistics, visualizations, held],
    );
    return rows[0];
  });

// What `who` reads from the table under row security.
const readSettings = (db, who) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query(
          `select ${COLUMNS} from match_player_settings order by match_id`,
        )
      ).rows,
  );

// What is stored, read as the owner.
const storedSettings = async (db) =>
  (await db.query(`select ${COLUMNS} from match_player_settings order by 1`))
    .rows;

const setScope = (db, who, program, scope) =>
  as(db, who, () =>
    db.query("select public.set_program_players_match_scope($1, $2)", [
      program,
      scope,
    ]),
  );

const programScope = async (db, program) =>
  (
    await db.query("select players_match_scope from programs where id = $1", [
      program,
    ])
  ).rows[0]?.players_match_scope;

const auditRows = async (db) =>
  (
    await db.query(
      "select program_id, actor_user_id, action, subject_id, details from program_audit_log order by id",
    )
  ).rows;

const row = (match, statistics, visualizations, held) => ({
  match_id: match,
  players_see_statistics: statistics,
  players_see_visualizations: visualizations,
  held_from_players: held,
});

const REFUSED = { code: "42501" };

// ── The table ───────────────────────────────────────────────────────────────

test("the table is match_id plus three settings, two of them nullable", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'match_player_settings'
        order by ordinal_position`,
    );
    assert.deepEqual(rows, [
      {
        column_name: "match_id",
        data_type: "uuid",
        is_nullable: "NO",
        column_default: null,
      },
      {
        column_name: "players_see_statistics",
        data_type: "boolean",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "players_see_visualizations",
        data_type: "boolean",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "held_from_players",
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "false",
      },
    ]);
    const keys = await db.query(
      `select contype, pg_get_constraintdef(oid) as def
         from pg_constraint
        where conrelid = 'public.match_player_settings'::regclass order by 1`,
    );
    assert.deepEqual(keys.rows, [
      {
        contype: "f",
        def: "FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE",
      },
      { contype: "p", def: "PRIMARY KEY (match_id)" },
    ]);
  }));

test("row security is on, with one SELECT policy and no way to write", () =>
  withDb(async (db) => {
    const { rows: table } = await db.query(
      `select relrowsecurity from pg_class where oid = 'public.match_player_settings'::regclass`,
    );
    assert.deepEqual(table, [{ relrowsecurity: true }]);
    const { rows: policies } = await db.query(
      `select policyname, cmd, roles::text as roles from pg_policies
        where schemaname = 'public' and tablename = 'match_player_settings'`,
    );
    assert.deepEqual(policies, [
      {
        policyname: "The match's workspace reads its player settings",
        cmd: "SELECT",
        roles: "{authenticated}",
      },
    ]);
    const { rows: grants } = await db.query(
      `select r as role, p as privilege,
              has_table_privilege(r, 'public.match_player_settings', p) as held
         from unnest(array['anon', 'authenticated', 'service_role']) r,
              unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p
        where has_table_privilege(r, 'public.match_player_settings', p)
        order by 1, 2`,
    );
    assert.deepEqual(
      grants.map((g) => `${g.role} ${g.privilege}`),
      [
        "authenticated select",
        "service_role delete",
        "service_role insert",
        "service_role select",
        "service_role truncate",
        "service_role update",
      ],
    );
  }));

// ── The staff upsert ────────────────────────────────────────────────────────

test("staff insert a match's settings, then update the same row", () =>
  withDb(async (db) => {
    assert.deepEqual(await storedSettings(db), []);

    // First call inserts. Null is stored as null: follow the team.
    assert.deepEqual(
      await setSettings(db, COACH, TEAM_MATCH, false, null, false),
      row(TEAM_MATCH, false, null, false),
    );
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, null, false),
    ]);

    // Second call updates that row: every value is replaced, so a null puts
    // a setting back to following the team.
    assert.deepEqual(
      await setSettings(db, COACH, TEAM_MATCH, null, true, true),
      row(TEAM_MATCH, null, true, true),
    );
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, null, true, true),
    ]);
  }));

test("owner, coach and staff may each write; a null held flag reads as false", () =>
  withDb(async (db) => {
    for (const who of [OWNER, COACH, STAFF]) {
      assert.deepEqual(
        await setSettings(db, who, TEAM_MATCH, true, false, null),
        row(TEAM_MATCH, true, false, false),
        who,
      );
    }
    // Scouting film is a team match too: staff may store a row for it.
    await setSettings(db, STAFF, FILM_MATCH, null, null, true);
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, true, false, false),
      row(FILM_MATCH, null, null, true),
    ]);
  }));

test("deleting a match takes its settings with it", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, false, true);
    await db.query("delete from matches where id = $1", [TEAM_MATCH]);
    assert.deepEqual(await storedSettings(db), []);
  }));

// ── A player reads, and cannot write ────────────────────────────────────────

test("a player reads the team match's settings, a held match included", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, null, true);
    // Held is applied by the app's loaders, which read the flag as the player.
    assert.deepEqual(await readSettings(db, PLAYER), [
      row(TEAM_MATCH, false, null, true),
    ]);
    for (const who of [OWNER, COACH, STAFF]) {
      assert.deepEqual(
        await readSettings(db, who),
        [row(TEAM_MATCH, false, null, true)],
        who,
      );
    }
  }));

test("a player does not read the settings of scouting film", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, FILM_MATCH, null, null, true);
    assert.deepEqual(await readSettings(db, PLAYER), []);
    assert.deepEqual(await readSettings(db, COACH), [
      row(FILM_MATCH, null, null, true),
    ]);
  }));

test("a player is refused by the function, even on a match they uploaded", () =>
  withDb(async (db) => {
    await assert.rejects(
      setSettings(db, PLAYER, TEAM_MATCH, true, true, false),
      REFUSED,
    );
    assert.deepEqual(await storedSettings(db), []);

    // Nor can they change a row staff already stored.
    await setSettings(db, COACH, TEAM_MATCH, false, false, true);
    await assert.rejects(
      setSettings(db, PLAYER, TEAM_MATCH, null, null, false),
      REFUSED,
    );
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, false, true),
    ]);
  }));

test("nobody signed in writes the table directly, staff included", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, false, true);
    for (const who of [PLAYER, COACH, OWNER]) {
      await assert.rejects(
        as(db, who, () =>
          db.query(
            "insert into match_player_settings(match_id, held_from_players) values ($1, false)",
            [FILM_MATCH],
          ),
        ),
        /permission denied/,
        who,
      );
      await assert.rejects(
        as(db, who, () =>
          db.query(
            "update match_player_settings set held_from_players = false where match_id = $1",
            [TEAM_MATCH],
          ),
        ),
        /permission denied/,
        who,
      );
      await assert.rejects(
        as(db, who, () =>
          db.query("delete from match_player_settings where match_id = $1", [
            TEAM_MATCH,
          ]),
        ),
        /permission denied/,
        who,
      );
    }
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, false, true),
    ]);
  }));

// ── Another program ─────────────────────────────────────────────────────────

test("another program reads nothing and cannot write", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, null, true);
    await setSettings(db, COACH, FILM_MATCH, null, null, true);

    assert.deepEqual(await readSettings(db, RIVAL_COACH), []);
    assert.deepEqual(await readSettings(db, SOLO), []);
    await assert.rejects(
      setSettings(db, RIVAL_COACH, TEAM_MATCH, true, true, false),
      REFUSED,
    );
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, null, true),
      row(FILM_MATCH, null, null, true),
    ]);

    // And the other way round: RIVAL's own row is RIVAL's alone.
    await setSettings(db, RIVAL_COACH, RIVAL_MATCH, null, false, false);
    assert.deepEqual(await readSettings(db, RIVAL_COACH), [
      row(RIVAL_MATCH, null, false, false),
    ]);
    assert.deepEqual(
      (await readSettings(db, COACH)).map((r) => r.match_id),
      [TEAM_MATCH, FILM_MATCH],
    );
  }));

test("the opponent who claimed a profile on the match reads the match, not its settings", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, false, true);
    // They do see the match itself: that is the reader the policy leaves out.
    const seen = await as(
      db,
      OPPONENT,
      async () => (await db.query("select id from matches order by id")).rows,
    );
    assert.deepEqual(seen, [{ id: TEAM_MATCH }]);
    assert.deepEqual(await readSettings(db, OPPONENT), []);
    await assert.rejects(
      setSettings(db, OPPONENT, TEAM_MATCH, true, true, false),
      REFUSED,
    );
  }));

test("a personal match and a match that does not exist get the same refusal", () =>
  withDb(async (db) => {
    const refusals = [];
    for (const [who, match] of [
      [SOLO, PERSONAL_MATCH],
      [COACH, PERSONAL_MATCH],
      [COACH, MISSING_MATCH],
      [COACH, RIVAL_MATCH],
    ]) {
      await assert.rejects(
        setSettings(db, who, match, false, false, true),
        (error) => {
          refusals.push(`${error.code} ${error.message}`);
          return true;
        },
      );
    }
    assert.deepEqual(
      refusals,
      Array(4).fill(
        "42501 Only team staff can change what players see on this match.",
      ),
    );
    assert.deepEqual(await storedSettings(db), []);
  }));

// ── programs.players_match_scope ────────────────────────────────────────────

test("every program starts on 'all', and the column takes only 'all' or 'own'", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      "select id, players_match_scope from programs order by id",
    );
    assert.deepEqual(rows, [
      { id: HOME, players_match_scope: "all" },
      { id: RIVAL, players_match_scope: "all" },
    ]);
    const { rows: column } = await db.query(
      `select data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'programs'
          and column_name = 'players_match_scope'`,
    );
    assert.deepEqual(column, [
      { data_type: "text", is_nullable: "NO", column_default: "'all'::text" },
    ]);
    // The check holds for every writer, the table's owner included.
    await assert.rejects(
      db.query(
        "update programs set players_match_scope = 'none' where id = $1",
        [HOME],
      ),
      { code: "23514", constraint: "programs_players_match_scope_check" },
    );
    await assert.rejects(
      db.query("update programs set players_match_scope = null where id = $1", [
        HOME,
      ]),
      { code: "23502" },
    );
  }));

test("the scope column cannot be written directly by anyone signed in", () =>
  withDb(async (db) => {
    for (const who of [OWNER, COACH, PLAYER]) {
      await assert.rejects(
        as(db, who, () =>
          db.query(
            "update programs set players_match_scope = 'own' where id = $1",
            [HOME],
          ),
        ),
        /permission denied/,
        who,
      );
    }
    assert.equal(await programScope(db, HOME), "all");
  }));

test("staff set the scope, with one audit row each time it moves", () =>
  withDb(async (db) => {
    const expected = [];
    let value = "all";
    for (const [who, next] of [
      [OWNER, "own"],
      [COACH, "all"],
      [STAFF, "own"],
    ]) {
      await setScope(db, who, HOME, next);
      assert.equal(await programScope(db, HOME), next);
      expected.push({
        program_id: HOME,
        actor_user_id: who,
        action: "program.details_changed",
        subject_id: null,
        details: {
          changed: { players_match_scope: { from: value, to: next } },
        },
      });
      value = next;
    }
    assert.deepEqual(await auditRows(db), expected);
    // Another program's row never moved.
    assert.equal(await programScope(db, RIVAL), "all");
  }));

test("setting the scope it already has writes nothing", () =>
  withDb(async (db) => {
    await setScope(db, COACH, HOME, "all");
    assert.deepEqual(await auditRows(db), []);
    await setScope(db, COACH, HOME, "own");
    await setScope(db, COACH, HOME, "own");
    assert.equal(await programScope(db, HOME), "own");
    assert.equal((await auditRows(db)).length, 1);
  }));

test("the scope setter refuses a player, another program's staff and a bad value", () =>
  withDb(async (db) => {
    await assert.rejects(setScope(db, PLAYER, HOME, "own"), REFUSED);
    await assert.rejects(setScope(db, RIVAL_COACH, HOME, "own"), REFUSED);
    await assert.rejects(setScope(db, SOLO, HOME, "own"), REFUSED);
    for (const bad of ["none", "ALL", "", null]) {
      await assert.rejects(
        setScope(db, COACH, HOME, bad),
        { code: "22023" },
        String(bad),
      );
    }
    assert.equal(await programScope(db, HOME), "all");
    assert.deepEqual(await auditRows(db), []);

    await setScope(db, RIVAL_COACH, RIVAL, "own");
    assert.equal(await programScope(db, RIVAL), "own");
    assert.equal(await programScope(db, HOME), "all");
  }));

// ── Who may run them ────────────────────────────────────────────────────────

test("both functions are for authenticated and service_role only, never anon", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig,
              pg_get_function_result(p.oid) as result,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service_role,
              exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as public
         from pg_proc p
        where p.oid in (
          'public.set_match_player_settings(uuid, boolean, boolean, boolean)'::regprocedure,
          'public.set_program_players_match_scope(uuid, text)'::regprocedure)
        order by 1`,
    );
    const shape = {
      prosecdef: true,
      proconfig: ['search_path=""'],
      anon: false,
      authenticated: true,
      service_role: true,
      public: false,
    };
    assert.deepEqual(rows, [
      {
        fn: "set_match_player_settings(uuid,boolean,boolean,boolean)",
        result: "match_player_settings",
        ...shape,
      },
      {
        fn: "set_program_players_match_scope(uuid,text)",
        result: "void",
        ...shape,
      },
    ]);
  }));

test("signed out neither can be run or read, and with no user id each refuses", () =>
  withDb(async (db) => {
    await setSettings(db, COACH, TEAM_MATCH, false, false, true);
    await db.exec("set role anon");
    try {
      await assert.rejects(
        db.query(
          "select public.set_match_player_settings($1, true, true, false)",
          [TEAM_MATCH],
        ),
        /permission denied/,
      );
      await assert.rejects(
        db.query("select public.set_program_players_match_scope($1, 'own')", [
          HOME,
        ]),
        /permission denied/,
      );
      await assert.rejects(
        db.query("select * from match_player_settings"),
        /permission denied/,
      );
    } finally {
      await db.exec("reset role");
    }
    // The service role on its own is nobody's staff: the check is inside.
    await db.exec("set role service_role");
    try {
      await assert.rejects(
        db.query(
          "select public.set_match_player_settings($1, true, true, false)",
          [TEAM_MATCH],
        ),
        REFUSED,
      );
      await assert.rejects(
        db.query("select public.set_program_players_match_scope($1, 'own')", [
          HOME,
        ]),
        REFUSED,
      );
    } finally {
      await db.exec("reset role");
    }
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, false, true),
    ]);
    assert.equal(await programScope(db, HOME), "all");
  }));

// ── The file itself ─────────────────────────────────────────────────────────

test("the migration only adds: one table, one column and two functions, everything else unchanged", async () => {
  const added = [
    "set_match_player_settings(uuid,boolean,boolean,boolean)",
    "set_program_players_match_scope(uuid,text)",
  ];
  const isNew = (table, column) =>
    table === "match_player_settings" ||
    (table === "programs" && column === "players_match_scope");
  const functions = async (db) =>
    (
      await db.query(
        `select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def,
                coalesce(p.proacl::text, '') as acl
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname in ('public', 'auth') order by 1`,
      )
    ).rows;
  const columns = async (db) =>
    (
      await db.query(
        `select table_name, column_name, data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema in ('public', 'auth') order by 1, 2`,
      )
    ).rows;
  const policies = async (db) =>
    (
      await db.query(
        `select tablename, policyname, cmd, roles::text as roles, qual, with_check
           from pg_policies where schemaname = 'public' order by 1, 2`,
      )
    ).rows;
  const constraints = async (db) =>
    (
      await db.query(
        `select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def
           from pg_constraint
          where connamespace = 'public'::regnamespace order by 1, 2`,
      )
    ).rows;
  // Table-level grants, and column grants on every column that was there.
  const grants = async (db) =>
    (
      await db.query(
        `select c.relname, coalesce(c.relacl::text, '') as acl,
                (select coalesce(string_agg(a.attname || '=' || a.attacl::text, '; ' order by a.attname), '')
                   from pg_attribute a
                  where a.attrelid = c.oid and a.attnum > 0 and a.attacl is not null) as column_acl
           from pg_class c
          where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`,
      )
    ).rows;

  const before = await fixture();
  const after = await migrated();
  try {
    assert.deepEqual(
      (await functions(after)).filter((f) => !added.includes(f.fn)),
      await functions(before),
    );
    assert.deepEqual(
      (await columns(after)).filter((c) => !isNew(c.table_name, c.column_name)),
      await columns(before),
    );
    assert.equal(
      (await columns(after)).length,
      (await columns(before)).length + 5,
    );
    assert.deepEqual(
      (await policies(after)).filter(
        (p) => p.tablename !== "match_player_settings",
      ),
      await policies(before),
    );
    assert.deepEqual(
      (await constraints(after)).filter(
        (c) =>
          c.tbl !== "match_player_settings" &&
          c.conname !== "programs_players_match_scope_check",
      ),
      await constraints(before),
    );
    assert.deepEqual(
      (await grants(after)).filter(
        (g) => g.relname !== "match_player_settings",
      ),
      await grants(before),
    );
  } finally {
    await before.close();
    await after.close();
  }
});

test("the file replaces and removes nothing, and grants nothing to anon", async () => {
  const code = (await migrationSql())
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.deepEqual(code.match(/^create \w+ \S+/gm), [
    "create table public.match_player_settings",
    'create policy "The',
    "create function public.set_match_player_settings(",
    "create function public.set_program_players_match_scope(",
  ]);
  // The one policy is on the new table.
  assert.deepEqual(code.match(/^ {2}on public\.\S+ for \w+ to \w+/gm), [
    "  on public.match_player_settings for select to authenticated",
  ]);
  assert.deepEqual(
    code.match(/^alter\b[^;]*;/gm).map((s) => s.replace(/\s+/g, " ")),
    [
      "alter table public.match_player_settings enable row level security;",
      "alter table public.programs add column players_match_scope text not null default 'all' constraint programs_players_match_scope_check check (players_match_scope in ('all', 'own'));",
    ],
  );
  assert.doesNotMatch(code, /\b(or replace|drop|truncate)\b/);
  assert.doesNotMatch(code, /\bdelete from\b/);
  assert.doesNotMatch(code, /\bto\s+(anon|public)\b/);
  assert.doesNotMatch(code, /visible_match_ids/);
  assert.equal(
    (code.match(/security definer\s+set search_path = ''/g) ?? []).length,
    2,
  );
  assert.deepEqual(code.match(/^grant\b[^;]*;/gm), [
    "grant select on public.match_player_settings to authenticated;",
    "grant all on public.match_player_settings to service_role;",
    "grant execute on function public.set_match_player_settings(uuid, boolean, boolean, boolean) to authenticated, service_role;",
    "grant execute on function public.set_program_players_match_scope(uuid, text) to authenticated, service_role;",
  ]);
  // Every revoke is on an object this file created.
  assert.deepEqual(code.match(/^revoke\b[^;]*;/gm), [
    "revoke all on public.match_player_settings from public, anon, authenticated;",
    "revoke execute on function public.set_match_player_settings(uuid, boolean, boolean, boolean) from public, anon;",
    "revoke execute on function public.set_program_players_match_scope(uuid, text) from public, anon;",
  ]);
  // The audit action is one the live constraint already allows.
  const actions = [...code.matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(actions, ["program.details_changed"]);
  assert.ok(AUDIT_ACTIONS.includes(actions[0]));
});

// ── patch_match_player_settings (20261217090100) ────────────────────────────

const PATCH_MIGRATION = "20261217090100_patch_match_player_settings.sql";

async function withPatchDb(fn) {
  const db = await migrated();
  try {
    await db.exec(
      await readFile(
        new URL(
          `../../supabase/migrations/${PATCH_MIGRATION}`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await fn(db);
  } finally {
    await db.close();
  }
}

const patchSettings = (db, who, match, patch) =>
  as(db, who, async () => {
    const { rows } = await db.query(
      `select ${COLUMNS} from public.patch_match_player_settings($1, $2::jsonb)`,
      [match, JSON.stringify(patch)],
    );
    return rows[0];
  });

test("a patch changes only the keys it carries, null included", () =>
  withPatchDb(async (db) => {
    // No row yet: the keys left out start as follow-the-team and not held.
    assert.deepEqual(
      await patchSettings(db, COACH, TEAM_MATCH, { statistics: false }),
      row(TEAM_MATCH, false, null, false),
    );
    // Holding keeps the views as they are.
    assert.deepEqual(
      await patchSettings(db, STAFF, TEAM_MATCH, { held: true }),
      row(TEAM_MATCH, false, null, true),
    );
    // A null is a value: back to following the team, hold kept.
    assert.deepEqual(
      await patchSettings(db, OWNER, TEAM_MATCH, { statistics: null }),
      row(TEAM_MATCH, null, null, true),
    );
    // An empty patch changes nothing.
    assert.deepEqual(
      await patchSettings(db, COACH, TEAM_MATCH, {}),
      row(TEAM_MATCH, null, null, true),
    );
  }));

test("two staff changing different settings both land, in either order", () =>
  withPatchDb(async (db) => {
    // Each call reads nothing first, so neither can put back the other's
    // stale value: the race the read-then-write helper had.
    await patchSettings(db, COACH, TEAM_MATCH, { held: true });
    await patchSettings(db, STAFF, TEAM_MATCH, { statistics: false });
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, null, true),
    ]);
    await patchSettings(db, STAFF, TEAM_MATCH, { visualizations: false });
    await patchSettings(db, COACH, TEAM_MATCH, { held: false });
    assert.deepEqual(await storedSettings(db), [
      row(TEAM_MATCH, false, false, false),
    ]);
  }));

test("the patch is refused as the old function refuses, and to a non-object", () =>
  withPatchDb(async (db) => {
    for (const [who, match] of [
      [PLAYER, TEAM_MATCH],
      [RIVAL_COACH, TEAM_MATCH],
      [COACH, PERSONAL_MATCH],
      [COACH, MISSING_MATCH],
    ]) {
      await assert.rejects(
        patchSettings(db, who, match, { held: true }),
        REFUSED,
        `${who} on ${match}`,
      );
    }
    await assert.rejects(
      as(db, COACH, () =>
        db.query("select public.patch_match_player_settings($1, $2::jsonb)", [
          TEAM_MATCH,
          "[]",
        ]),
      ),
      { code: "22023" },
    );
    assert.deepEqual(await storedSettings(db), []);
  }));

test("the patch is for authenticated and service_role only, never anon", () =>
  withPatchDb(async (db) => {
    const { rows } = await db.query(`
      select r.rolname,
             has_function_privilege(r.rolname,
               'public.patch_match_player_settings(uuid, jsonb)', 'execute') as can
        from pg_roles r
       where r.rolname in ('anon', 'authenticated', 'service_role')
       order by r.rolname`);
    assert.deepEqual(
      rows.map((r) => [r.rolname, r.can]),
      [
        ["anon", false],
        ["authenticated", true],
        ["service_role", true],
      ],
    );
  }));
