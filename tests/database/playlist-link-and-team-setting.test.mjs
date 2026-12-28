import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `match_share_links.include_statistics` and `programs.players_see_insights`
 * with their setters (20261216040000). The migration runs for real against
 * the two tables, their grants and policies, and the helpers the setters
 * call, cut down from the live catalog of 2026-12-15.
 */

const MIGRATION = "20261216040000_playlist_link_and_team_setting.sql";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// People.
const OWNER = id(1); // owner of HOME
const COACH = id(2); // coach of HOME
const STAFF = id(3); // staff of HOME
const PLAYER = id(4); // player of HOME, uploaded TEAM_MATCH
const RIVAL_COACH = id(5); // coach of RIVAL, no tie to HOME
const SOLO = id(6); // owns PERSONAL_MATCH, in no program
const ADMIN = id(7); // platform admin, uploaded ADMIN_MATCH for HOME
// Programs.
const HOME = id(11);
const RIVAL = id(12);
// Matches. Every one but UNLINKED_MATCH has a public link before the migration.
const TEAM_MATCH = id(21);
const PERSONAL_MATCH = id(22);
const ADMIN_MATCH = id(23);
const UNLINKED_MATCH = id(24);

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

// `auth.uid()` reads a plain session setting (live it reads the JWT).
// `user_program_role`, `is_program_staff` and the link policies are the live
// bodies; `can_share_match` is cut to its creator, seat-one and staff arms,
// and `is_admin` to its flag. Table grants are the live ones: `authenticated`
// holds SELECT, INSERT and DELETE on the link table plus UPDATE on
// `include_visualizations` alone, and only SELECT on `programs`.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;

    create table users(
      id uuid primary key references auth.users(id),
      is_admin boolean not null default false
    );
    create table programs(
      id uuid primary key,
      org_type text not null default 'college',
      owner_user_id uuid,
      players_can_share_video boolean not null default false
    );
    create table program_members(
      program_id uuid not null references programs(id),
      user_id uuid not null references users(id),
      role text not null check (role in ('owner', 'coach', 'staff', 'player')),
      primary key (program_id, user_id)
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
      program_id uuid references programs(id),
      player1_id uuid
    );
    create table match_share_links(
      match_id uuid primary key references matches(id) on delete cascade,
      token text not null unique,
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      include_visualizations boolean not null default false,
      include_video boolean not null default false,
      video_shared_by uuid references auth.users(id) on delete set null
    );

    create function public.user_program_role(p_program_id uuid) returns text language sql stable security definer set search_path = '' as $$
      select pm.role from public.program_members pm
       where pm.program_id = p_program_id and pm.user_id = (select auth.uid());
    $$;
    create function public.is_program_staff(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce(
        public.user_program_role(p_program_id) in ('owner', 'coach', 'staff'), false);
    $$;
    create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((select u.is_admin from public.users u where u.id = (select auth.uid())), false);
    $$;
    create function public.can_share_match(p_match_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (
        select 1
        from public.matches m
        where m.id = p_match_id
          and (
            (select auth.uid()) = m.created_by
            or m.player1_id = (select auth.uid())
            or (m.program_id is not null and public.is_program_staff(m.program_id))
          )
      );
    $$;
    revoke execute on all functions in schema public from public;
    grant execute on all functions in schema public to authenticated, service_role;

    alter table programs enable row level security;
    alter table program_members enable row level security;
    alter table program_audit_log enable row level security;
    alter table match_share_links enable row level security;
    grant select on programs to anon, authenticated;
    grant all on programs, program_members, program_audit_log, matches, match_share_links to service_role;
    grant select, insert, delete on match_share_links to authenticated;
    grant update (include_visualizations) on match_share_links to authenticated;
    create policy "College programs are readable signed out" on programs
      for select to anon using (org_type = 'college');
    create policy "Programs readable: college public, custom orgs member-only" on programs
      for select to authenticated
      using (org_type = 'college' or owner_user_id = (select auth.uid()) or user_program_role(id) is not null);
    create policy "match_share_links_select_sharers" on match_share_links
      for select to authenticated using (can_share_match(match_id));
    create policy "match_share_links_insert_sharers" on match_share_links
      for insert to authenticated
      with check (can_share_match(match_id) and created_by = (select auth.uid()) and not include_video);
    create policy "match_share_links_update_sharers" on match_share_links
      for update to authenticated using (can_share_match(match_id)) with check (can_share_match(match_id));
    create policy "match_share_links_delete_sharers" on match_share_links
      for delete to authenticated using (can_share_match(match_id));

    insert into auth.users(id) values
      ('${OWNER}'), ('${COACH}'), ('${STAFF}'), ('${PLAYER}'),
      ('${RIVAL_COACH}'), ('${SOLO}'), ('${ADMIN}');
    insert into users(id, is_admin) select u.id, u.id = '${ADMIN}' from auth.users u;
    insert into programs(id) values ('${HOME}'), ('${RIVAL}');
    insert into program_members(program_id, user_id, role) values
      ('${HOME}', '${OWNER}', 'owner'),
      ('${HOME}', '${COACH}', 'coach'),
      ('${HOME}', '${STAFF}', 'staff'),
      ('${HOME}', '${PLAYER}', 'player'),
      ('${RIVAL}', '${RIVAL_COACH}', 'coach');
    insert into matches(id, created_by, program_id, player1_id) values
      ('${TEAM_MATCH}', '${PLAYER}', '${HOME}', '${PLAYER}'),
      ('${PERSONAL_MATCH}', '${SOLO}', null, '${SOLO}'),
      ('${ADMIN_MATCH}', '${ADMIN}', '${HOME}', null),
      ('${UNLINKED_MATCH}', '${PLAYER}', '${HOME}', '${PLAYER}');
    insert into match_share_links(match_id, token, created_by) values
      ('${TEAM_MATCH}', 'team-token', '${PLAYER}'),
      ('${PERSONAL_MATCH}', 'personal-token', '${SOLO}'),
      ('${ADMIN_MATCH}', 'admin-token', '${ADMIN}');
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

const setStatistics = (db, who, match, include) =>
  as(db, who, async () => {
    const { rows } = await db.query(
      "select public.set_match_share_statistics($1, $2) as stored",
      [match, include],
    );
    return rows[0].stored;
  });

const setInsights = (db, who, program, enabled) =>
  as(db, who, () =>
    db.query("select public.set_program_players_see_insights($1, $2)", [
      program,
      enabled,
    ]),
  );

const linkStatistics = async (db, match) =>
  (
    await db.query(
      "select include_statistics from match_share_links where match_id = $1",
      [match],
    )
  ).rows[0]?.include_statistics;

const programInsights = async (db, program) =>
  (
    await db.query("select players_see_insights from programs where id = $1", [
      program,
    ])
  ).rows[0]?.players_see_insights;

const auditRows = async (db) =>
  (
    await db.query(
      "select program_id, actor_user_id, action, subject_id, details from program_audit_log order by id",
    )
  ).rows;

const REFUSED = { code: "42501" };

// ── The columns ─────────────────────────────────────────────────────────────

test("every link and program that existed before the migration reads true", () =>
  withDb(async (db) => {
    const links = await db.query(
      "select match_id, include_statistics from match_share_links order by match_id",
    );
    assert.deepEqual(links.rows, [
      { match_id: TEAM_MATCH, include_statistics: true },
      { match_id: PERSONAL_MATCH, include_statistics: true },
      { match_id: ADMIN_MATCH, include_statistics: true },
    ]);
    const programs = await db.query(
      "select id, players_see_insights from programs order by id",
    );
    assert.deepEqual(programs.rows, [
      { id: HOME, players_see_insights: true },
      { id: RIVAL, players_see_insights: true },
    ]);
  }));

test("a link made after the migration starts with statistics on", () =>
  withDb(async (db) => {
    await as(db, PLAYER, () =>
      db.query(
        "insert into match_share_links(match_id, token, created_by) values ($1, 'new-token', $2)",
        [UNLINKED_MATCH, PLAYER],
      ),
    );
    assert.equal(await linkStatistics(db, UNLINKED_MATCH), true);
  }));

test("both columns are boolean, not null, default true", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public'
          and column_name in ('include_statistics', 'players_see_insights')
        order by 1`,
    );
    assert.deepEqual(rows, [
      {
        table_name: "match_share_links",
        column_name: "include_statistics",
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "true",
      },
      {
        table_name: "programs",
        column_name: "players_see_insights",
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "true",
      },
    ]);
  }));

test("the link column is readable but not writable directly, as include_video is", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select c as column,
              has_column_privilege('authenticated', 'public.match_share_links', c, 'select') as read,
              has_column_privilege('authenticated', 'public.match_share_links', c, 'insert') as insert,
              has_column_privilege('authenticated', 'public.match_share_links', c, 'update') as update,
              has_column_privilege('anon', 'public.match_share_links', c, 'select') as anon
         from unnest(array['include_statistics', 'include_video', 'include_visualizations']) c
        order by 1`,
    );
    const grant = { read: true, insert: true, update: false, anon: false };
    assert.deepEqual(rows, [
      { column: "include_statistics", ...grant },
      { column: "include_video", ...grant },
      { column: "include_visualizations", ...grant, update: true },
    ]);

    // Staff may share the match, and still cannot write the column directly.
    await assert.rejects(
      as(db, COACH, () =>
        db.query(
          "update match_share_links set include_statistics = false where match_id = $1",
          [TEAM_MATCH],
        ),
      ),
      /permission denied/,
    );
    assert.equal(await linkStatistics(db, TEAM_MATCH), true);
    // The column that does have the grant is unaffected.
    await as(db, PLAYER, () =>
      db.query(
        "update match_share_links set include_visualizations = true where match_id = $1",
        [TEAM_MATCH],
      ),
    );
    assert.deepEqual(
      await as(
        db,
        PLAYER,
        async () =>
          (
            await db.query(
              "select include_statistics, include_visualizations from match_share_links where match_id = $1",
              [TEAM_MATCH],
            )
          ).rows,
      ),
      [{ include_statistics: true, include_visualizations: true }],
    );
  }));

test("the team column cannot be written directly by anyone signed in", () =>
  withDb(async (db) => {
    for (const who of [OWNER, COACH, PLAYER]) {
      await assert.rejects(
        as(db, who, () =>
          db.query(
            "update programs set players_see_insights = false where id = $1",
            [HOME],
          ),
        ),
        /permission denied/,
        who,
      );
    }
    assert.equal(await programInsights(db, HOME), true);
  }));

// ── set_match_share_statistics ──────────────────────────────────────────────

test("the link setter refuses a non-staff caller on a team match, in both directions", () =>
  withDb(async (db) => {
    // PLAYER uploaded the match, plays in it and made its link: they may
    // share it, and still may not change what the link shows.
    assert.equal(
      await as(
        db,
        PLAYER,
        async () =>
          (
            await db.query("select public.can_share_match($1) as ok", [
              TEAM_MATCH,
            ])
          ).rows[0].ok,
      ),
      true,
    );
    await assert.rejects(
      setStatistics(db, PLAYER, TEAM_MATCH, false),
      (error) => {
        assert.equal(error.code, "42501");
        assert.match(error.message, /Only team staff/);
        return true;
      },
    );
    assert.equal(await linkStatistics(db, TEAM_MATCH), true);

    await db.exec(
      `update match_share_links set include_statistics = false where match_id = '${TEAM_MATCH}'`,
    );
    await assert.rejects(setStatistics(db, PLAYER, TEAM_MATCH, true), REFUSED);
    assert.equal(await linkStatistics(db, TEAM_MATCH), false);
  }));

test("the link setter refuses anyone who cannot share the match", () =>
  withDb(async (db) => {
    for (const [who, match] of [
      [RIVAL_COACH, TEAM_MATCH],
      [SOLO, TEAM_MATCH],
      [COACH, PERSONAL_MATCH],
      [PLAYER, PERSONAL_MATCH],
      // The admin flag opens no match of someone else's.
      [ADMIN, TEAM_MATCH],
      [ADMIN, PERSONAL_MATCH],
      // A match that does not exist reads the same.
      [COACH, id(999)],
    ]) {
      await assert.rejects(
        setStatistics(db, who, match, false),
        (error) => {
          assert.equal(error.code, "42501");
          assert.match(error.message, /not authorized to share this match/);
          return true;
        },
        `${who} ${match}`,
      );
    }
    for (const match of [TEAM_MATCH, PERSONAL_MATCH]) {
      assert.equal(await linkStatistics(db, match), true);
    }
  }));

test("owner, coach and staff each change a team link, and get back what was stored", () =>
  withDb(async (db) => {
    for (const who of [OWNER, COACH, STAFF]) {
      assert.equal(await setStatistics(db, who, TEAM_MATCH, false), false);
      assert.equal(await linkStatistics(db, TEAM_MATCH), false, who);
      assert.equal(await setStatistics(db, who, TEAM_MATCH, true), true);
      assert.equal(await linkStatistics(db, TEAM_MATCH), true, who);
    }
    // Nothing else on the row moved, and no other link did.
    const { rows } = await db.query(
      "select match_id, token, created_by, include_visualizations, include_video, video_shared_by, include_statistics from match_share_links order by match_id",
    );
    assert.deepEqual(rows, [
      {
        match_id: TEAM_MATCH,
        token: "team-token",
        created_by: PLAYER,
        include_visualizations: false,
        include_video: false,
        video_shared_by: null,
        include_statistics: true,
      },
      {
        match_id: PERSONAL_MATCH,
        token: "personal-token",
        created_by: SOLO,
        include_visualizations: false,
        include_video: false,
        video_shared_by: null,
        include_statistics: true,
      },
      {
        match_id: ADMIN_MATCH,
        token: "admin-token",
        created_by: ADMIN,
        include_visualizations: false,
        include_video: false,
        video_shared_by: null,
        include_statistics: true,
      },
    ]);
  }));

test("a personal match has no staff: whoever may share it decides", () =>
  withDb(async (db) => {
    assert.equal(await setStatistics(db, SOLO, PERSONAL_MATCH, false), false);
    assert.equal(await linkStatistics(db, PERSONAL_MATCH), false);
    assert.equal(await setStatistics(db, SOLO, PERSONAL_MATCH, true), true);
    assert.equal(await linkStatistics(db, PERSONAL_MATCH), true);
  }));

test("an admin changes the link of a team match they uploaded", () =>
  withDb(async (db) => {
    assert.equal(await setStatistics(db, ADMIN, ADMIN_MATCH, false), false);
    assert.equal(await linkStatistics(db, ADMIN_MATCH), false);
  }));

test("a null argument turns statistics off, the smaller exposure", () =>
  withDb(async (db) => {
    assert.equal(await setStatistics(db, COACH, TEAM_MATCH, null), false);
    assert.equal(await linkStatistics(db, TEAM_MATCH), false);
  }));

test("a match with no link is refused with P0002 and gets none", () =>
  withDb(async (db) => {
    await assert.rejects(
      setStatistics(db, COACH, UNLINKED_MATCH, false),
      (error) => {
        assert.equal(error.code, "P0002");
        assert.match(error.message, /no public link/);
        return true;
      },
    );
    const { rows } = await db.query(
      "select 1 from match_share_links where match_id = $1",
      [UNLINKED_MATCH],
    );
    assert.deepEqual(rows, []);
  }));

// ── set_program_players_see_insights ────────────────────────────────────────

test("the team setter refuses a non-staff caller", () =>
  withDb(async (db) => {
    for (const who of [
      PLAYER, // a member of the program, but not staff
      RIVAL_COACH, // staff of another program
      SOLO, // in no program
      ADMIN, // the admin flag is not a program role
    ]) {
      await assert.rejects(
        setInsights(db, who, HOME, false),
        (error) => {
          assert.equal(error.code, "42501");
          assert.match(error.message, /not authorized to change this program/);
          return true;
        },
        who,
      );
    }
    // A program that does not exist has no staff, so it reads the same.
    await assert.rejects(setInsights(db, COACH, id(999), false), REFUSED);
    assert.equal(await programInsights(db, HOME), true);
    assert.deepEqual(await auditRows(db), []);
  }));

test("owner, coach and staff each change it, and each change is recorded once", () =>
  withDb(async (db) => {
    const expected = [];
    let value = true;
    for (const who of [OWNER, COACH, STAFF]) {
      const next = !value;
      await setInsights(db, who, HOME, next);
      assert.equal(await programInsights(db, HOME), next, who);
      expected.push({
        program_id: HOME,
        actor_user_id: who,
        action: "program.details_changed",
        subject_id: null,
        details: {
          changed: { players_see_insights: { from: value, to: next } },
        },
      });
      value = next;
    }
    assert.deepEqual(await auditRows(db), expected);
    // Another program's row never moved.
    assert.equal(await programInsights(db, RIVAL), true);
  }));

test("setting the value it already has writes nothing", () =>
  withDb(async (db) => {
    await setInsights(db, COACH, HOME, true);
    assert.equal(await programInsights(db, HOME), true);
    assert.deepEqual(await auditRows(db), []);

    await setInsights(db, COACH, HOME, false);
    await setInsights(db, COACH, HOME, false);
    // Null reads as false, so it is the same value again.
    await setInsights(db, COACH, HOME, null);
    assert.equal(await programInsights(db, HOME), false);
    assert.equal((await auditRows(db)).length, 1);
  }));

test("staff of one program cannot change another's", () =>
  withDb(async (db) => {
    await assert.rejects(setInsights(db, COACH, RIVAL, false), REFUSED);
    await setInsights(db, RIVAL_COACH, RIVAL, false);
    assert.equal(await programInsights(db, RIVAL), false);
    assert.equal(await programInsights(db, HOME), true);
  }));

// ── Who may run them ────────────────────────────────────────────────────────

test("both setters are for authenticated and service_role only, never anon", () =>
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
          'public.set_match_share_statistics(uuid, boolean)'::regprocedure,
          'public.set_program_players_see_insights(uuid, boolean)'::regprocedure)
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
        fn: "set_match_share_statistics(uuid,boolean)",
        result: "boolean",
        ...shape,
      },
      {
        fn: "set_program_players_see_insights(uuid,boolean)",
        result: "void",
        ...shape,
      },
    ]);
  }));

test("signed out neither can be run, and with no user id each refuses", () =>
  withDb(async (db) => {
    await db.exec("set role anon");
    try {
      await assert.rejects(
        db.query("select public.set_match_share_statistics($1, false)", [
          TEAM_MATCH,
        ]),
        /permission denied/,
      );
      await assert.rejects(
        db.query("select public.set_program_players_see_insights($1, false)", [
          HOME,
        ]),
        /permission denied/,
      );
    } finally {
      await db.exec("reset role");
    }
    // The service role on its own is nobody's staff: the check is inside.
    await db.exec("set role service_role");
    try {
      await assert.rejects(
        db.query("select public.set_match_share_statistics($1, false)", [
          TEAM_MATCH,
        ]),
        REFUSED,
      );
      await assert.rejects(
        db.query("select public.set_program_players_see_insights($1, false)", [
          HOME,
        ]),
        REFUSED,
      );
    } finally {
      await db.exec("reset role");
    }
    assert.equal(await linkStatistics(db, TEAM_MATCH), true);
    assert.equal(await programInsights(db, HOME), true);
  }));

// ── The file itself ─────────────────────────────────────────────────────────

test("the migration only adds: two columns and two functions, everything else unchanged", async () => {
  const added = [
    "set_match_share_statistics(uuid,boolean)",
    "set_program_players_see_insights(uuid,boolean)",
  ];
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
      (await columns(after)).filter(
        (c) =>
          !(
            c.table_name === "match_share_links" &&
            c.column_name === "include_statistics"
          ) &&
          !(
            c.table_name === "programs" &&
            c.column_name === "players_see_insights"
          ),
      ),
      await columns(before),
    );
    assert.equal(
      (await columns(after)).length,
      (await columns(before)).length + 2,
    );
    assert.deepEqual(await policies(after), await policies(before));
    assert.deepEqual(await constraints(after), await constraints(before));
    assert.deepEqual(await grants(after), await grants(before));
  } finally {
    await before.close();
    await after.close();
  }
});

test("the file replaces and removes nothing, touches no policy, and grants nothing to anon", async () => {
  const code = (await migrationSql())
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.equal((code.match(/\bcreate\b/g) ?? []).length, 2);
  assert.match(code, /create function public\.set_match_share_statistics\(/);
  assert.match(
    code,
    /create function public\.set_program_players_see_insights\(/,
  );
  assert.deepEqual(code.match(/\balter\b[^;]*;/g), [
    "alter table public.match_share_links\n  add column include_statistics boolean not null default true;",
    "alter table public.programs\n  add column players_see_insights boolean not null default true;",
  ]);
  assert.doesNotMatch(code, /\b(or replace|drop|delete|truncate|policy)\b/);
  assert.doesNotMatch(code, /\bto\s+(anon|public)\b/);
  assert.equal(
    (code.match(/security definer\s+set search_path = ''/g) ?? []).length,
    2,
  );
  // Every grant in the file is one of these two.
  assert.deepEqual(code.match(/^grant\b[^;]*;/gm), [
    "grant execute on function public.set_match_share_statistics(uuid, boolean) to authenticated, service_role;",
    "grant execute on function public.set_program_players_see_insights(uuid, boolean) to authenticated, service_role;",
  ]);
  assert.deepEqual(code.match(/^revoke\b[^;]*;/gm), [
    "revoke execute on function public.set_match_share_statistics(uuid, boolean) from public, anon;",
    "revoke execute on function public.set_program_players_see_insights(uuid, boolean) from public, anon;",
  ]);
  // The audit action is one the live constraint already allows.
  const actions = [...code.matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(actions, ["program.details_changed"]);
  assert.ok(AUDIT_ACTIONS.includes(actions[0]));
});
