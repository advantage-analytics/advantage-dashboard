import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const SCOUTED_PLAYERS_MIGRATION = "20261129090000_scouted_players.sql";

// The five scouting migrations as first written. `fixture()` then runs
// SCOUTED_PLAYERS_MIGRATION on top unless told not to, so every test below
// reads the schema as it ends up.
const migrations = [
  "20261125180000_scouting_matches.sql",
  "20261125190000_scouting_access.sql",
  "20261125200000_scouting_trigger.sql",
  "20261125210000_scouted_player_read.sql",
  // Redefines three of the functions above; see its own section below.
  "20261128120000_scouting_review_fixes.sql",
];

const program = "00000000-0000-4000-8000-000000000001";
const rival = "00000000-0000-4000-8000-000000000002";
const rosterPlayer = "00000000-0000-4000-8000-000000000003";
const scoutedPlayer = "00000000-0000-4000-8000-000000000004";
const scoutedOpponent = "00000000-0000-4000-8000-000000000005";
const user = "00000000-0000-4000-8000-000000000006";
const entry = "00000000-0000-4000-8000-000000000007";
// Home University's own scouted_players rows for the two rival players.
const scoutedOne = "00000000-0000-4000-8000-000000000008";
const scoutedTwo = "00000000-0000-4000-8000-000000000009";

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
//
// For the registry migration: `program_players` carries the columns
// `scouted_player()` returns and the two checks `set_scouted_lineup()` writes
// under, and `programs` the three header columns. Its SELECT policy ("members
// of the row's program") is added by the registry fixture below, where it is
// the reason the function exists.
//
// For the trigger migration: the two `matches` triggers it touches, by their
// live definitions, and the functions they call. `upload_eligibility_refusal()`
// is the live body byte for byte, because the scouting rule is held to its
// sentences. `matches_block_client_regraft()` starts as a pass-through for the
// same reason `ask.my_matches()` does. `users` is the three columns
// `training_excluded_for()` reads.
async function fixture({ scoutedPlayers = true } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role ask_reader;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;

    create table programs(
      id uuid primary key,
      school_name text not null,
      school_abbrev text,
      conference text,
      crest_path text,
      status text not null default 'unclaimed' check (status in ('unclaimed', 'claim_pending', 'active', 'suspended')),
      upload_policy text not null default 'everyone' check (upload_policy in ('owner', 'owner_coaches', 'staff', 'everyone')),
      events_policy text,
      org_type text not null default 'college' check (org_type in ('college', 'club', 'high_school', 'academy', 'other')),
      owner_user_id uuid,
      players_can_share_video boolean not null default false
    );
    create table users(id uuid primary key, role text, guardian_consent_at timestamptz, dob date);
    create table program_players(
      id uuid primary key,
      program_id uuid not null references programs(id),
      first_name text not null,
      last_name text not null,
      lineup_spot integer check (lineup_spot is null or lineup_spot > 0),
      hand text check (hand in ('right', 'left')),
      backhand text check (backhand in ('one-handed', 'two-handed')),
      contributed_by_program_id uuid references programs(id) on delete set null,
      claimed_by_user_id uuid,
      merged_into_id uuid,
      archived_at timestamptz,
      updated_at timestamptz not null default now(),
      constraint program_players_contributor_check check (contributed_by_program_id is distinct from program_id)
    );
    create table program_members(
      program_id uuid not null references programs(id),
      user_id uuid not null,
      role text not null check (role in ('owner', 'coach', 'staff', 'player')),
      upload_enabled boolean not null default true,
      primary key (program_id, user_id)
    );
    create table program_event_entries(id uuid primary key, program_id uuid, event_id uuid);
    create table matches(
      id uuid primary key default gen_random_uuid(),
      player1_name text not null,
      player2_name text not null,
      date timestamptz not null,
      player1_id uuid,
      player2_id uuid,
      created_by uuid,
      match_type text,
      source_provider text,
      analysis_method text,
      round text,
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

    -- 20260926221500's body, with the grants the later migrations left it.
    create function public.can_share_match(p_match_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select exists (
        select 1
        from public.matches m
        where m.id = p_match_id
          and (
            (select auth.uid()) = m.created_by
            or m.player1_id in (select public.my_player_ids())
            or m.player2_id in (select public.my_player_ids())
            or (m.program_id is not null and public.is_program_staff(m.program_id))
          )
      );
    $$;
    revoke all on function public.can_share_match(uuid) from public;
    grant execute on function public.can_share_match(uuid) to authenticated;

    create function public.user_program_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm
       where pm.user_id = (select auth.uid());
    $$;
    create function public.can_manage_program_schedule(p_program_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((
        select case p.events_policy
                 when 'owner'         then m.role = 'owner'
                 when 'owner_coaches' then m.role in ('owner', 'coach')
                 else                      m.role in ('owner', 'coach', 'staff')
               end
          from public.program_members m
          join public.programs p on p.id = m.program_id
         where m.program_id = p_program_id
           and m.user_id = (select auth.uid())
      ), false);
    $$;
    create function public.match_is_upload_shaped(p_source_provider text, p_analysis_method text) returns boolean language sql immutable set search_path = '' as $$
      select p_source_provider is not null
          or p_analysis_method is distinct from 'manual';
    $$;
    create function public.training_excluded_for(p_program_id uuid, p_created_by uuid, p_player1_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
      select
        exists (
          select 1 from public.programs p
           where p.id = p_program_id
             and p.org_type in ('high_school', 'academy')
        )
        or exists (
          select 1 from public.users u
           where u.id in (
               p_created_by,
               p_player1_id,
               (select pp.claimed_by_user_id
                  from public.program_players pp
                 where pp.id = p_player1_id)
             )
             and (
               u.role = 'parent'
               or u.guardian_consent_at is not null
               or u.dob > (current_date - interval '18 years')
             )
        );
    $$;
    create function public.upload_eligibility_refusal(p_program_id uuid, p_player1_id uuid, p_created_by uuid, p_uploader uuid)
      returns text language plpgsql stable security definer set search_path = '' as $function$
declare
  v_program record;
  v_member  record;
  v_name    text;
  v_policy  text;
  v_may     boolean;
begin
  if p_uploader is null then
    return 'Sign in to record a match.';
  end if;

  -- 1 · WORKSPACE, personal. The uploader is the athlete, by definition
  --     (\`upload-eligibility.ts\`, question 5): the row is the uploader's own,
  --     and if it names an athlete it names them. There is no claim, policy or
  --     roster to ask about.
  if p_program_id is null then
    if p_created_by is distinct from p_uploader then
      return 'A personal match can only be uploaded by the account that recorded it.';
    end if;
    if p_player1_id is not null and p_player1_id <> p_uploader then
      return 'A personal match is recorded against your own account.';
    end if;
    return null;
  end if;

  -- 1 · WORKSPACE, team. Not a member = no workspace, the same sentence
  --     \`billingWorkspaceFor()\` returning undefined produces on the page.
  select p.status, p.upload_policy, p.school_name
    into v_program
    from public.programs p
   where p.id = p_program_id;
  if not found then
    return 'You do not have access to the workspace this match belongs to.';
  end if;
  v_name := v_program.school_name;

  select pm.role, pm.upload_enabled
    into v_member
    from public.program_members pm
   where pm.program_id = p_program_id
     and pm.user_id = p_uploader;
  if not found then
    return 'You do not have access to the workspace this match belongs to.';
  end if;

  -- 2 · APPROVAL. Only \`active\` records. \`claim_pending\` is the notice the
  --     wizard shows (PENDING_APPROVAL_NOTICE, one spelling); the other two
  --     are a different sentence, as on the page.
  if v_program.status = 'claim_pending' then
    return 'Your team is awaiting approval. You can upload matches once your claim has been approved.';
  elsif v_program.status = 'suspended' then
    return v_name || ' is suspended, so matches can''t be recorded for it until that''s resolved.';
  elsif v_program.status <> 'active' then
    return v_name || ' isn''t an active program, so matches can''t be recorded for it.';
  end if;

  -- 3 · ROLE — \`canUploadForProgram()\`, verbatim: the ladder, then a player's
  --     own switch under \`everyone\`. Staff never reach the switch.
  v_may := case v_program.upload_policy
    when 'owner'         then v_member.role = 'owner'
    when 'owner_coaches' then v_member.role in ('owner', 'coach')
    when 'staff'         then v_member.role in ('owner', 'coach', 'staff')
    else                      v_member.role in ('owner', 'coach', 'staff')
                              or (v_member.role = 'player' and v_member.upload_enabled)
  end;
  if not coalesce(v_may, false) then
    v_policy := case v_program.upload_policy
      when 'owner'         then 'owner only'
      when 'owner_coaches' then 'owner and coaches'
      when 'staff'         then 'all staff'
      else                      'everyone on the team'
    end;
    if v_member.role in ('owner', 'coach', 'staff') then
      return v_name || ' limits uploads to ' || v_policy
        || ', so a match can''t be recorded from your account. The owner can widen it in Team settings.';
    elsif v_program.upload_policy <> 'everyone' then
      return v_name || ' limits uploads to ' || v_policy
        || ', so a match can''t be recorded from your account. A coach can record it, or the program can open uploads to players in Team settings.';
    else
      return 'Uploading for ' || v_name
        || ' isn''t switched on for your account. A coach can turn on "Can send video" on your roster row.';
    end if;
  end if;

  -- 4 · LINE is the regraft trigger's own rule (staff-only event_entry_id)
  --     and is not repeated here.

  -- 5 · ATHLETE. Null is allowed (see the header). Otherwise a live profile on
  --     this roster, or a login that is a player here or holds a live profile
  --     here. A login that is only staff satisfies none of these.
  if p_player1_id is null then
    return null;
  end if;

  if exists (
       select 1 from public.program_players pp
        where pp.id = p_player1_id
          and pp.program_id = p_program_id
          and pp.merged_into_id is null
          and pp.archived_at is null
     )
     or exists (
       select 1 from public.program_members pm
        where pm.user_id = p_player1_id
          and pm.program_id = p_program_id
          and pm.role = 'player'
     )
     or exists (
       select 1 from public.program_players pp
        where pp.claimed_by_user_id = p_player1_id
          and pp.program_id = p_program_id
          and pp.merged_into_id is null
          and pp.archived_at is null
     ) then
    return null;
  end if;

  return 'That player isn''t on ' || v_name
    || '''s roster, so the match can''t be recorded for them.';
end;
$function$;
    create function public.matches_block_client_regraft() returns trigger language plpgsql security definer set search_path = ''
      as $$ begin return new; end; $$;
    create function public.stamp_match_training_exclusion() returns trigger language plpgsql security definer set search_path = '' as $$
    begin
      new.exclude_from_training :=
        coalesce(new.exclude_from_training, false)
        or (tg_op = 'UPDATE' and old.exclude_from_training)
        or public.training_excluded_for(
          new.program_id, new.created_by, new.player1_id
        );
      return new;
    end;
    $$;
    create trigger matches_block_client_regraft
      before insert or update of program_id, event_entry_id, player1_id, player2_id, source_provider, analysis_method, round
      on public.matches for each row execute function matches_block_client_regraft();
    create trigger matches_training_exclusion
      before insert or update on public.matches
      for each row execute function stamp_match_training_exclusion();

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

    insert into programs(id, school_name, status) values ('${program}', 'Home University', 'active'), ('${rival}', 'Rival College', 'active');
    insert into program_players(id, program_id, first_name, last_name) values
      ('${rosterPlayer}', '${program}', 'Our', 'Player'),
      ('${scoutedPlayer}', '${rival}', 'Rival', 'One'),
      ('${scoutedOpponent}', '${rival}', 'Rival', 'Two');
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
  if (!scoutedPlayers) return db;
  await db.exec(
    await readFile(
      new URL(
        `../../supabase/migrations/${SCOUTED_PLAYERS_MIGRATION}`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(`
    insert into scouted_players(id, program_id, school_program_id, first_name, last_name) values
      ('${scoutedOne}', '${program}', '${rival}', 'Rival', 'One'),
      ('${scoutedTwo}', '${program}', '${rival}', 'Rival', 'Two');
  `);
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

test("the migrations add the five columns, their foreign keys and no audience column", () =>
  withDb(async (db) => {
    const { rows: columns } = await db.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_name = 'matches'
          and column_name in ('scouting', 'scouted_player1_id', 'scouted_player2_id', 'player1_program_id', 'player1_school')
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
        column_name: "scouted_player2_id",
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

    // Each scouted seat is half of a composite key with the match's own
    // program, so the pair is what is checked. The old seat-one key, which
    // pointed at program_players, is gone.
    const { rows: keys } = await db.query(
      `select c.conname::text as name, c.confrelid::regclass::text as target,
              (select array_agg(a.attname::text order by k.ord)
                 from unnest(c.conkey) with ordinality k(attnum, ord)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns,
              c.confdeltype::text as on_delete
         from pg_constraint c
        where c.conrelid = 'matches'::regclass and c.contype = 'f'
          and c.conname in ('matches_player1_program_id_fkey', 'matches_scouted_player1_fkey', 'matches_scouted_player2_fkey', 'matches_scouted_player1_id_fkey')
        order by c.conname`,
    );
    assert.deepEqual(keys, [
      {
        name: "matches_player1_program_id_fkey",
        target: "programs",
        columns: ["player1_program_id"],
        on_delete: "n",
      },
      {
        name: "matches_scouted_player1_fkey",
        target: "scouted_players",
        columns: ["program_id", "scouted_player1_id"],
        on_delete: "n",
      },
      {
        name: "matches_scouted_player2_fkey",
        target: "scouted_players",
        columns: ["program_id", "scouted_player2_id"],
        on_delete: "n",
      },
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
      scouted_player1_id: scoutedOne,
      player1_program_id: rival,
      scouted_player2_id: scoutedTwo,
      opponent_program_id: rival,
    });
    assert.equal(rows[0].scouting, true);
    assert.equal(rows[0].scouted_player1_id, scoutedOne);
    assert.equal(rows[0].scouted_player2_id, scoutedTwo);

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
      insert(db, { program_id: program, scouted_player1_id: scoutedOne }),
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
      scouted_player1_id: scoutedOne,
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

// Before the scouted players migration: once it has run, `scouted_player()`
// has new return columns and the two earlier files that define it cannot be
// replayed over it. Its own second run is tested with the rest of it, below.
test("the first five migrations run twice without error", async () => {
  const db = await fixture({ scoutedPlayers: false });
  try {
    for (const file of migrations)
      await db.exec(
        await readFile(
          new URL(`../../supabase/migrations/${file}`, import.meta.url),
          "utf8",
        ),
      );
  } finally {
    await db.close();
  }
});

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

async function accessFixture({ scoutedPlayers = true } = {}) {
  const db = await fixture({ scoutedPlayers });
  // Before the scouted players migration, seat one pointed at program_players.
  const seatOne = scoutedPlayers ? scoutedOne : scoutedPlayer;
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
      ('${rows.scouting}', 'scouting', 'x', '2026-11-20', true, '${program}', '${demoted}', '${seatOne}', '${rival}');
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

test("the SELECT policy and visible_match_ids() write the rule inline, with no per-row can_read_match", () =>
  withAccessDb(async (db) => {
    const { rows: policy } = await db.query(
      `select pg_get_expr(polqual, polrelid) as using,
              (select array_agg(rolname::text) from pg_roles where oid = any(polroles)) as roles
         from pg_policy
        where polrelid = 'matches'::regclass and polcmd = 'r'`,
    );
    assert.equal(policy.length, 1);
    assert.deepEqual(policy[0].roles, ["authenticated"]);
    const using = policy[0].using;
    assert.doesNotMatch(using, /can_read_match/);
    // The once-per-statement forms: a scalar sub-select and two IN sub-selects.
    assert.match(using, /\( ?SELECT auth\.uid\(\)/i);
    assert.equal(using.match(/SELECT my_player_ids\(\)/gi)?.length, 2);
    assert.match(using, /CASE\s+WHEN scouting THEN/);

    const { rows: fn } = await db.query(
      `select prosrc, prosecdef, proconfig from pg_proc where oid = 'public.visible_match_ids()'::regprocedure`,
    );
    assert.doesNotMatch(fn[0].prosrc, /can_read_match/);
    assert.match(fn[0].prosrc, /when m\.scouting then/);
    assert.equal(fn[0].prosecdef, true);
    assert.deepEqual(fn[0].proconfig, ['search_path=""']);

    // can_read_match is still there for the callers that test one match.
    const { rows: rule } = await db.query(
      `select prosecdef from pg_proc where oid = 'public.can_read_match(public.matches)'::regprocedure`,
    );
    assert.equal(rule[0].prosecdef, false);
  }));

test("the policy plans the viewer and their seats once per statement, not once per row", () =>
  withAccessDb(async (db) => {
    const plan = await as(db, owner, async () =>
      (await db.query("explain (costs off) select id from matches")).rows
        .map((row) => row["QUERY PLAN"])
        .join("\n"),
    );
    assert.match(plan, /InitPlan/);
    assert.equal(plan.match(/hashed SubPlan/g)?.length, 2, plan);
    assert.doesNotMatch(plan, /can_read_match/);
  }));

// Every way a login can stand to a match, against every kind of match. The
// rule is written three times (can_read_match, the SELECT policy and
// visible_match_ids()); this is what holds them to one answer.
test("the inline policy, visible_match_ids() and can_read_match agree for every viewer on every match", () =>
  withAccessDb(async (db) => {
    const seatLogin = "00000000-0000-4000-8000-0000000000a9";
    await db.exec(`
      -- A second claimed profile, on the rival's roster.
      update program_players set claimed_by_user_id = '${seatLogin}' where id = '${scoutedPlayer}';
      -- A merged profile no longer seats the login that claimed it.
      insert into program_players(id, program_id, first_name, last_name, claimed_by_user_id, merged_into_id) values
        ('00000000-0000-4000-8000-0000000000c9', '${program}', 'Merged', 'Away', '${former}', '${rosterPlayer}');

      insert into matches(player1_name, player2_name, date, scouting, program_id, created_by, player1_id, player2_id) values
        -- Scouting, in each program and in none, with and without a creator.
        ('scouting home by owner', 'x', '2026-11-22', true, '${program}', '${owner}', null, null),
        ('scouting home by player', 'x', '2026-11-22', true, '${program}', '${player}', null, null),
        ('scouting home no creator', 'x', '2026-11-22', true, '${program}', null, null, null),
        ('scouting rival by rival owner', 'x', '2026-11-22', true, '${rival}', '${rivalOwner}', null, null),
        ('scouting rival by home coach', 'x', '2026-11-22', true, '${rival}', '${coach}', null, null),
        ('scouting programless by stranger', 'x', '2026-11-22', true, null, '${stranger}', null, null),
        ('scouting programless by player', 'x', '2026-11-22', true, null, '${player}', null, null),
        ('scouting programless no creator', 'x', '2026-11-22', true, null, null, null, null),
        -- Not scouting: each arm alone, and several together.
        ('team by player', 'x', '2026-11-22', false, '${program}', '${player}', null, null),
        ('team by outsider', 'x', '2026-11-22', false, '${program}', '${former}', null, null),
        ('rival team', 'x', '2026-11-22', false, '${rival}', null, null, null),
        ('rival team seats home login', 'x', '2026-11-22', false, '${rival}', null, '${player}', null),
        ('rival team seats claimed profile', 'x', '2026-11-22', false, '${rival}', null, null, '${scoutedPlayer}'),
        ('personal by player seats stranger', 'x', '2026-11-22', false, null, '${player}', '${stranger}', null),
        ('personal seats merged profile', 'x', '2026-11-22', false, null, null, '00000000-0000-4000-8000-0000000000c9', null),
        ('personal seats unclaimed profile', 'x', '2026-11-22', false, null, null, '${scoutedOpponent}', null),
        ('nobody', 'x', '2026-11-22', false, null, null, null, null);
    `);
    const { rows: all } = await db.query(
      "select id, player1_name as name from matches order by 2",
    );
    assert.equal(all.length, 23);

    const viewers = {
      owner,
      coach,
      staff,
      player,
      demoted,
      rivalOwner,
      stranger,
      former,
      seatLogin,
      nobody: "00000000-0000-4000-8000-0000000000af",
    };
    const names = (rows) => rows.map((row) => row.name).sort();
    const seen = {};
    for (const [who, uid] of Object.entries(viewers)) {
      // What RLS shows: the policy itself.
      const policy = await as(db, uid, async () =>
        names(
          (await db.query("select player1_name as name from matches")).rows,
        ),
      );
      // The function, for every row: as the table owner, past RLS, with the
      // same login in the JWT claim.
      await db.exec(
        `select set_config('request.jwt.claim.sub', '${uid}', false)`,
      );
      let byFunction, byVisible;
      try {
        byFunction = names(
          (
            await db.query(
              "select m.player1_name as name from matches m where public.can_read_match(m)",
            )
          ).rows,
        );
        byVisible = names(
          (
            await db.query(
              "select m.player1_name as name from matches m where m.id in (select public.visible_match_ids())",
            )
          ).rows,
        );
      } finally {
        await db.exec("select set_config('request.jwt.claim.sub', '', false)");
      }
      assert.deepEqual(policy, byFunction, `policy vs can_read_match, ${who}`);
      assert.deepEqual(
        byVisible,
        byFunction,
        `visible_match_ids vs can_read_match, ${who}`,
      );
      seen[who] = policy;
    }

    // Signed out of any login: the three agree on nothing at all.
    await db.exec("set role authenticated");
    try {
      assert.deepEqual((await db.query("select id from matches")).rows, []);
      assert.deepEqual(
        (await db.query("select public.visible_match_ids()")).rows,
        [],
      );
    } finally {
      await db.exec("reset role");
    }

    // Agreement on an empty answer would prove nothing, so a few answers are
    // spelled out: one per kind of viewer.
    assert.deepEqual(seen.nobody, []);
    assert.deepEqual(seen.player, [
      "personal by player seats stranger",
      "rival team seats home login",
      "scouting programless by player",
      "team by outsider",
      "team by player",
      "teamMatch",
    ]);
    assert.deepEqual(seen.rivalOwner, [
      "rival team",
      "rival team seats claimed profile",
      "rival team seats home login",
      "scouting rival by home coach",
      "scouting rival by rival owner",
    ]);
    assert.deepEqual(seen.seatLogin, ["rival team seats claimed profile"]);
    assert.deepEqual(seen.former, ["createdByFormer", "team by outsider"]);
    assert.deepEqual(seen.coach, [
      "personalScouting",
      "scouting",
      "scouting home by owner",
      "scouting home by player",
      "scouting home no creator",
      "team by outsider",
      "team by player",
      "teamMatch",
    ]);
    // Every row is read by somebody except the four nobody can reach.
    const read = new Set(Object.values(seen).flat());
    assert.deepEqual(
      all.map((row) => row.name).filter((name) => !read.has(name)),
      [
        "nobody",
        "personal seats merged profile",
        "personal seats unclaimed profile",
        "scouting programless no creator",
      ],
    );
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

// ── Review fixes (20261128120000_scouting_review_fixes) ────────────────────

// What every view that turns a match to the viewer reads: ask.match_stats,
// ask.points, ask.point_plays and ask.shots all start from this filter.
const sideTurned = (db, uid, scope) =>
  asAsk(db, uid, scope, async () =>
    (
      await db.query(
        "select match_id, me_is_player1 from ask.my_matches() where me_is_player1 is not null",
      )
    ).rows.map((row) => [nameOf[row.match_id], row.me_is_player1]),
  );

const sides = (db, uid, scope) =>
  asAsk(db, uid, scope, async () =>
    Object.fromEntries(
      (
        await db.query("select match_id, me_is_player1 from ask.my_matches()")
      ).rows.map((row) => [nameOf[row.match_id], row.me_is_player1]),
    ),
  );

test("a scouting row has no side in any Ask scope, so no side-turned view counts it", () =>
  withAccessDb(async (db) => {
    // Personal scope: the creator still gets the row, with no side. Before
    // the fix "both seats empty, created by me" read as seat one.
    assert.deepEqual(await sides(db, coach, null), { personalScouting: null });
    assert.deepEqual(await sideTurned(db, coach, null), []);
    // Program scope, as staff: the film is there, and is nobody's own.
    for (const uid of [owner, coach, staff]) {
      assert.deepEqual(await sides(db, uid, program), {
        scouting: null,
        teamMatch: null,
      });
      assert.deepEqual(await sideTurned(db, uid, program), []);
    }
    // The arm it sits in front of still works for a match that is not
    // scouting: both seats empty, created by the viewer.
    assert.deepEqual(await sides(db, former, null), { createdByFormer: true });
    assert.deepEqual(await sideTurned(db, former, null), [
      ["createdByFormer", true],
    ]);
  }));

test("a program's scouting film left without a program is not its uploader's own match", () =>
  withAccessDb(async (db) => {
    // What deleting the program does: program_id is `on delete set null`.
    await db.query("update matches set program_id = null where id = $1", [
      rows.scouting,
    ]);
    // The uploader reads the row in their personal scope, as can_read_match
    // says a programless scouting match is its creator's...
    assert.deepEqual(await sides(db, demoted, null), { scouting: null });
    assert.deepEqual(await askRows(db, demoted, null, "my_match_ids"), [
      "scouting",
    ]);
    // ...and it is turned to nobody.
    assert.deepEqual(await sideTurned(db, demoted, null), []);
    for (const uid of [owner, coach, player]) {
      const mine = await sides(db, uid, null);
      assert.ok(!("scouting" in mine), uid);
    }
  }));

const mayShare = (db, uid, id, fn = "can_share_match") =>
  as(
    db,
    uid,
    async () =>
      (await db.query(`select public.${fn}($1) as allowed`, [id])).rows[0]
        .allowed,
  );

test("nobody shares a match they cannot read: the demoted uploader is refused, staff are not", () =>
  withAccessDb(async (db) => {
    // The uploader created the film as a coach and is a player now. Being
    // its creator used to be enough.
    assert.equal(await mayShare(db, demoted, rows.scouting), false);
    for (const uid of [owner, coach, staff])
      assert.equal(await mayShare(db, uid, rows.scouting), true, uid);
    for (const uid of [player, rivalOwner, stranger, former])
      assert.equal(await mayShare(db, uid, rows.scouting), false, uid);

    // Staff again, the same login shares it again.
    await db.query(
      "update program_members set role = 'coach' where user_id = $1",
      [demoted],
    );
    assert.equal(await mayShare(db, demoted, rows.scouting), true);

    // Gone from the program altogether: still the creator, still refused.
    await db.query("delete from program_members where user_id = $1", [demoted]);
    assert.equal(await mayShare(db, demoted, rows.scouting), false);

    // A personal scouting match is its creator's to read, and so to share.
    assert.equal(await mayShare(db, coach, rows.personalScouting), true);
    assert.equal(await mayShare(db, owner, rows.personalScouting), false);
  }));

test("sharing a match that is not scouting is as it was", () =>
  withAccessDb(async (db) => {
    const allowed = async (id) => {
      const who = [];
      for (const [name, uid] of Object.entries({
        owner,
        coach,
        staff,
        player,
        demoted,
        rivalOwner,
        stranger,
        former,
      }))
        if (await mayShare(db, uid, id)) who.push(name);
      return who;
    };
    // Staff of the program, and not its players: narrower than reading.
    assert.deepEqual(await allowed(rows.teamMatch), [
      "owner",
      "coach",
      "staff",
    ]);
    assert.deepEqual(await allowed(rows.createdByFormer), ["former"]);
    // The stranger claimed the roster profile in seat one, and is the login
    // in seat two.
    assert.deepEqual(await allowed(rows.seatOneClaimed), ["stranger"]);
    assert.deepEqual(await allowed(rows.seatTwoLogin), ["stranger"]);
    // An unknown match is nobody's.
    assert.deepEqual(await allowed("00000000-0000-4000-8000-0000000000ff"), []);
  }));

test("the video switch follows can_share_match, so the demoted uploader cannot add video either", () =>
  withAccessDb(async (db) => {
    // can_share_match_video() by its own statement in 20261012065311.
    const video = await readFile(
      new URL(
        "../../supabase/migrations/20261012065311_match_share_links_include_video.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const from = video.indexOf(
      "create or replace function public.can_share_match_video(p_match_id uuid)",
    );
    const to = video.indexOf(
      "create or replace function public.set_match_share_video(",
    );
    assert.ok(from > 0 && to > from);
    await db.exec(video.slice(from, to));
    // The program lets its players put video on a link, so the only thing
    // between the demoted uploader and this film's video is can_share_match.
    await db.query(
      "update programs set players_can_share_video = true where id = $1",
      [program],
    );

    assert.equal(
      await mayShare(db, demoted, rows.scouting, "can_share_match_video"),
      false,
    );
    for (const uid of [owner, coach, staff])
      assert.equal(
        await mayShare(db, uid, rows.scouting, "can_share_match_video"),
        true,
        uid,
      );
  }));

// On the schema as that migration left it: see "the first five migrations
// run twice" for why it cannot be replayed over the scouted players one.
test("the review fixes migration runs twice without error", async () => {
  const db = await accessFixture({ scoutedPlayers: false });
  try {
    await db.exec(
      await readFile(
        new URL(
          "../../supabase/migrations/20261128120000_scouting_review_fixes.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.equal(await mayShare(db, demoted, rows.scouting), false);
    assert.equal(await mayShare(db, owner, rows.scouting), true);
    assert.deepEqual(await sides(db, coach, null), { personalScouting: null });
  } finally {
    await db.close();
  }
});

test("can_share_match keeps its signature, its definer settings and its grants", () =>
  withAccessDb(async (db) => {
    const { rows: fn } = await db.query(
      `select p.prosecdef as definer, p.provolatile::text as volatility, p.proconfig as config,
              pg_get_function_result(p.oid) as result,
              pg_get_function_identity_arguments(p.oid) as args,
              pg_get_functiondef(p.oid) as def
         from pg_proc p where p.oid = 'public.can_share_match(uuid)'::regprocedure`,
    );
    const { def, ...shape } = fn[0];
    assert.deepEqual(shape, {
      definer: true,
      volatility: "s",
      config: ['search_path=""'],
      result: "boolean",
      args: "p_match_id uuid",
    });
    assert.match(def, /public\.can_read_match\(m\)/);
    const { rows: grants } = await db.query(
      `select r, has_function_privilege(r, 'public.can_share_match(uuid)', 'execute') as allowed
         from unnest(array['anon', 'authenticated', 'ask_reader']) r order by 1`,
    );
    assert.deepEqual(grants, [
      { r: "anon", allowed: false },
      { r: "ask_reader", allowed: false },
      { r: "authenticated", allowed: true },
    ]);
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
    // The owner cannot hand the film to a program they do not own. While it
    // seats one of their scouted players that is refused before RLS is asked:
    // the seat belongs to the program the film is leaving.
    const handOver = () =>
      as(db, owner, () =>
        db.query("update matches set program_id = $1 where id = $2", [
          rival,
          rows.scouting,
        ]),
      );
    await assert.rejects(
      handOver(),
      /a match can only seat scouted players of its own program/,
    );
    // With the seat empty, the policy's own check is what refuses.
    await db.query(
      "update matches set scouted_player1_id = null where id = $1",
      [rows.scouting],
    );
    await assert.rejects(handOver(), /row-level security/);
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

// ── Who may create one (20261125200000_scouting_trigger) ───────────────────

const HOME = "Home University";
const sentence = {
  signIn: "Sign in to record a match.",
  personal: "Scouting is for team workspaces for now.",
  noWorkspace: "You do not have access to the workspace this match belongs to.",
  pending:
    "Your team is awaiting approval. You can upload matches once your claim has been approved.",
  suspended: `${HOME} is suspended, so matches can't be recorded for it until that's resolved.`,
  inactive: `${HOME} isn't an active program, so matches can't be recorded for it.`,
  player:
    "Scouting film is uploaded by a team's owner, coaches and staff, so it can't be recorded from a player account.",
  ownerOnly: `${HOME} limits uploads to owner only, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
  ownerCoaches: `${HOME} limits uploads to owner and coaches, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
  flip: "whether a match is scouting film is set when it is created",
};

// Runs as a browser client does. `as()` sets the login only; the regraft
// trigger tells a client from the service role by the `role` claim, so this
// sets that too. The claims go back to an empty object, not an empty string:
// the trigger casts the setting to jsonb.
async function asClient(db, uid, run) {
  await db.exec(
    `select set_config('request.jwt.claims', '{"role":"authenticated"}', false);`,
  );
  try {
    return await as(db, uid, run);
  } finally {
    await db.exec("select set_config('request.jwt.claims', '{}', false);");
  }
}

const refusedWith = (promise, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, message);
    assert.equal(error.code, "42501");
    return true;
  });

// A hand-recorded scouting row unless `columns` says otherwise, so the upload
// rule has no say and any refusal is the scouting rule's.
const scout = (db, uid, columns = {}) =>
  asClient(db, uid, () =>
    insert(db, {
      scouting: true,
      program_id: program,
      created_by: uid,
      analysis_method: "manual",
      ...columns,
    }),
  );

const refusal = async (db, programId, uploader) =>
  (
    await db.query("select public.scouting_upload_refusal($1, $2) as refusal", [
      programId,
      uploader,
    ])
  ).rows[0].refusal;

// What the ordinary upload rule says to the same uploader about a match with
// no athlete: steps 1–3 are meant to be the same sentences.
const uploadRefusal = async (db, uploader) =>
  (
    await db.query(
      "select public.upload_eligibility_refusal($1, null, $2, $2) as refusal",
      [program, uploader],
    )
  ).rows[0].refusal;

const setPolicy = (db, policy) =>
  db.query("update programs set upload_policy = $1 where id = $2", [
    policy,
    program,
  ]);

test("owner, coach and staff create a scouting match, and it is stamped exclude_from_training", () =>
  withAccessDb(async (db) => {
    for (const uid of [owner, coach, staff]) {
      const { rows: made } = await scout(db, uid, {
        scouted_player1_id: scoutedOne,
        player1_program_id: rival,
      });
      assert.equal(made[0].scouting, true, `insert as ${uid}`);
      assert.equal(made[0].exclude_from_training, true, `stamp as ${uid}`);
      assert.equal(await refusal(db, program, uid), null);
    }
  }));

test("a player's scouting insert is refused, even where players may upload their own matches", () =>
  withAccessDb(async (db) => {
    // `everyone` with the player's own switch on: the widest the ladder goes.
    const { rows: policy } = await db.query(
      `select p.upload_policy, pm.upload_enabled
         from programs p join program_members pm on pm.program_id = p.id
        where p.id = $1 and pm.user_id = $2`,
      [program, player],
    );
    assert.deepEqual(policy, [
      { upload_policy: "everyone", upload_enabled: true },
    ]);
    assert.equal(await uploadRefusal(db, player), null);

    await refusedWith(scout(db, player), sentence.player);
    await refusedWith(
      scout(db, player, {
        source_provider: "splitstep",
        analysis_method: "ai",
      }),
      sentence.player,
    );
    // Under a narrower policy too: never the ladder's "open uploads to
    // players", which would not let them scout.
    for (const narrower of ["owner", "owner_coaches", "staff"]) {
      await setPolicy(db, narrower);
      await refusedWith(scout(db, player), sentence.player);
    }
    await setPolicy(db, "everyone");

    // The same player still uploads a match of their own.
    const { rows: own } = await asClient(db, player, () =>
      insert(db, {
        program_id: program,
        created_by: player,
        player1_id: player,
        source_provider: "splitstep",
        analysis_method: "ai",
      }),
    );
    assert.equal(own[0].scouting, false);
    assert.equal(own[0].exclude_from_training, false);
  }));

test("an owner-only program refuses a coach's scouting insert, in the upload rule's own sentence", () =>
  withAccessDb(async (db) => {
    await setPolicy(db, "owner");
    for (const uid of [coach, staff]) {
      await refusedWith(scout(db, uid), sentence.ownerOnly);
      assert.equal(await uploadRefusal(db, uid), sentence.ownerOnly);
    }
    assert.equal((await scout(db, owner)).rows.length, 1);

    await setPolicy(db, "owner_coaches");
    await refusedWith(scout(db, staff), sentence.ownerCoaches);
    assert.equal(await uploadRefusal(db, staff), sentence.ownerCoaches);
    assert.equal((await scout(db, coach)).rows.length, 1);

    await setPolicy(db, "staff");
    assert.equal((await scout(db, staff)).rows.length, 1);
  }));

test("personal scouting is refused", () =>
  withAccessDb(async (db) => {
    for (const uid of [coach, stranger])
      await refusedWith(
        scout(db, uid, { program_id: null }),
        sentence.personal,
      );
    assert.equal(await refusal(db, null, coach), sentence.personal);
  }));

test("scouting is refused outside the uploader's workspace and before the program is approved", () =>
  withAccessDb(async (db) => {
    assert.equal(await refusal(db, program, null), sentence.signIn);
    assert.equal(await refusal(db, null, null), sentence.signIn);
    // Not a member, and a program that does not exist: one sentence.
    assert.equal(await refusal(db, rival, coach), sentence.noWorkspace);
    assert.equal(await refusal(db, program, stranger), sentence.noWorkspace);
    assert.equal(
      await refusal(db, "00000000-0000-4000-8000-0000000000ff", coach),
      sentence.noWorkspace,
    );
    // From a client the regraft trigger's membership rule answers first.
    await refusedWith(
      scout(db, coach, { program_id: rival }),
      "a match can only be filed under a program you belong to",
    );

    // Approval comes before role: a player hears about the program first.
    for (const [status, expected] of [
      ["claim_pending", sentence.pending],
      ["suspended", sentence.suspended],
      ["unclaimed", sentence.inactive],
    ]) {
      await db.query("update programs set status = $1 where id = $2", [
        status,
        program,
      ]);
      for (const uid of [owner, coach, player]) {
        await refusedWith(scout(db, uid), expected);
        assert.equal(await uploadRefusal(db, uid), expected);
      }
    }
  }));

test("a client cannot flip scouting in either direction", () =>
  withAccessDb(async (db) => {
    // Both rows satisfy matches_scouting_shape either way round, so the CHECK
    // has nothing to refuse: the trigger is what answers.
    const { rows: film } = await scout(db, coach);
    const { rows: ordinary } = await asClient(db, coach, () =>
      insert(db, {
        program_id: program,
        created_by: coach,
        analysis_method: "manual",
      }),
    );
    const flip = (uid, id, to) =>
      asClient(db, uid, () =>
        db.query("update matches set scouting = $1 where id = $2", [to, id]),
      );

    await refusedWith(flip(coach, ordinary[0].id, true), sentence.flip);
    await refusedWith(flip(coach, film[0].id, false), sentence.flip);
    // The program's owner may edit the film, and still may not flip it.
    await refusedWith(flip(owner, film[0].id, false), sentence.flip);

    const { rows: after } = await db.query(
      "select id, scouting from matches where id in ($1, $2) order by scouting",
      [ordinary[0].id, film[0].id],
    );
    assert.deepEqual(after, [
      { id: ordinary[0].id, scouting: false },
      { id: film[0].id, scouting: true },
    ]);

    // An update that leaves `scouting` alone is not refused.
    await asClient(db, coach, () =>
      db.query("update matches set player2_name = 'edited' where id = $1", [
        film[0].id,
      ]),
    );
  }));

test("the regraft trigger lists scouting among its columns", () =>
  withAccessDb(async (db) => {
    const { rows: triggers } = await db.query(
      `select pg_get_triggerdef(oid) as def from pg_trigger
        where tgrelid = 'matches'::regclass and tgname = 'matches_block_client_regraft'`,
    );
    assert.equal(triggers.length, 1);
    assert.match(
      triggers[0].def,
      /BEFORE INSERT OR UPDATE OF program_id, event_entry_id, player1_id, player2_id, source_provider, analysis_method, round, scouting ON /,
    );
  }));

test("every scouting row is stamped exclude_from_training, and the stamp cannot be cleared", () =>
  withAccessDb(async (db) => {
    // The service path skips the regraft trigger, not the stamp.
    const { rows: film } = await insert(db, {
      scouting: true,
      program_id: program,
      exclude_from_training: false,
    });
    assert.equal(film[0].exclude_from_training, true);
    const { rows: personal } = await insert(db, {
      scouting: true,
      program_id: null,
      created_by: coach,
    });
    assert.equal(personal[0].exclude_from_training, true);

    const { rows: cleared } = await db.query(
      "update matches set exclude_from_training = false where id = $1 returning exclude_from_training",
      [film[0].id],
    );
    assert.equal(cleared[0].exclude_from_training, true);

    // The accessFixture's own scouting rows were stamped on the way in.
    const { rows: seeded } = await db.query(
      "select bool_and(exclude_from_training) as stamped, count(*)::int as n from matches where scouting",
    );
    assert.equal(seeded[0].stamped, true);
    assert.ok(seeded[0].n >= 4);

    // An ordinary match is left alone.
    const { rows: ordinary } = await insert(db, {
      program_id: program,
      player1_id: rosterPlayer,
    });
    assert.equal(ordinary[0].exclude_from_training, false);
    const { rows: others } = await db.query(
      "select bool_or(exclude_from_training) as stamped from matches where not scouting",
    );
    assert.equal(others[0].stamped, false);
  }));

test("scouting_upload_refusal is server-only, like the upload rule it follows", () =>
  withAccessDb(async (db) => {
    const { rows: grants } = await db.query(
      `select r, has_function_privilege(r, 'public.scouting_upload_refusal(uuid, uuid)', 'execute') as allowed
         from unnest(array['anon', 'authenticated', 'service_role']) r order by r`,
    );
    assert.deepEqual(grants, [
      { r: "anon", allowed: false },
      { r: "authenticated", allowed: false },
      { r: "service_role", allowed: true },
    ]);
    const { rows: fn } = await db.query(
      `select proconfig, prosecdef, provolatile from pg_proc
        where oid = 'public.scouting_upload_refusal(uuid, uuid)'::regprocedure`,
    );
    assert.deepEqual(fn[0], {
      proconfig: ['search_path=""'],
      prosecdef: true,
      provolatile: "s",
    });
  }));

// ── Scouted players (20261129090000_scouted_players) ───────────────────────

// A school nobody has claimed: in the directory, with no members.
const unclaimed = "00000000-0000-4000-8000-0000000000c1";
// Scouts too, and holds its own row for a player Home also scouted.
const third = "00000000-0000-4000-8000-0000000000c2";
const thirdCoach = "00000000-0000-4000-8000-0000000000a9";

const scouted = {
  // Home's row for Sam Seatone of the unclaimed school; seat one of its film.
  sam: "00000000-0000-4000-8000-0000000000d1",
  // Home's row for Tess Seattwo of Rival College, a school on the platform
  // with an owner of its own; seat two of the same film.
  tess: "00000000-0000-4000-8000-0000000000d2",
  // Home's row for a single-token name at a typed school.
  kim: "00000000-0000-4000-8000-0000000000d3",
  // The third program's own row for the same Sam Seatone.
  thirdSam: "00000000-0000-4000-8000-0000000000d4",
};

const STAMP = "2026-11-01T12:00:00.000Z";

async function scoutedFixture() {
  const db = await accessFixture();
  await db.exec(`
    -- The live policy on program_members, which the scouted_players policy
    -- reads through: a member sees their own row, staff the whole program.
    alter table program_members enable row level security;
    grant select on program_members to authenticated;
    create policy "Members are visible to program staff" on program_members for select to authenticated
      using (user_id = (select auth.uid()) or public.is_program_staff(program_id));
    -- Live, the service role skips RLS.
    alter role service_role bypassrls;

    insert into programs(id, school_name, school_abbrev, conference, crest_path, status) values
      ('${unclaimed}', 'Unclaimed State University', 'USU', 'Big Sky', 'crests/usu.png', 'unclaimed'),
      ('${third}', 'Third College', null, null, null, 'active');
    insert into program_members(program_id, user_id, role) values ('${third}', '${thirdCoach}', 'coach');
    -- scouted_players.created_by points at users.
    insert into users(id) values ('${owner}'), ('${coach}'), ('${staff}'), ('${thirdCoach}');

    insert into scouted_players(id, program_id, school_program_id, school, first_name, last_name, hand, backhand, lineup_spot, lineup_as_of, updated_at) values
      ('${scouted.sam}', '${program}', '${unclaimed}', null, 'Sam', 'Seatone', 'left', 'one-handed', 2, '${STAMP}', '${STAMP}'),
      ('${scouted.tess}', '${program}', '${rival}', null, 'Tess', 'Seattwo', null, null, null, null, '${STAMP}'),
      ('${scouted.kim}', '${program}', null, 'Somewhere State', null, 'Kim', null, null, null, null, '${STAMP}'),
      ('${scouted.thirdSam}', '${third}', '${unclaimed}', null, 'Sam', 'Seatone', null, null, 5, '${STAMP}', '${STAMP}');

    insert into matches(player1_name, player2_name, date, scouting, program_id, created_by, scouted_player1_id, scouted_player2_id) values
      ('homeFilm', 'x', '2026-11-21', true, '${program}', '${coach}', '${scouted.sam}', '${scouted.tess}'),
      ('thirdFilm', 'x', '2026-11-21', true, '${third}', '${thirdCoach}', '${scouted.thirdSam}', null);
  `);
  return db;
}

async function withScoutedDb(run) {
  const db = await scoutedFixture();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

const scoutedPlayerRows = (db, uid, id) =>
  as(
    db,
    uid,
    async () =>
      (await db.query("select * from public.scouted_player($1)", [id])).rows,
  );

// The table itself, as a signed-in user: what RLS lets through.
const scoutedTableIds = (db, uid) =>
  as(db, uid, async () =>
    (await db.query("select id from scouted_players order by id")).rows.map(
      (row) => row.id,
    ),
  );

const setLineup = (db, uid, id, spot) =>
  as(db, uid, () =>
    db.query("select public.set_scouted_lineup($1, $2)", [id, spot]),
  );

const record = (db, uid, args) =>
  as(db, uid, async () => {
    const { rows } = await db.query(
      `select public.record_scouted_player(
         p_program_id => $1, p_first_name => $2, p_last_name => $3,
         p_school_program_id => $4, p_school => $5, p_hand => $6, p_backhand => $7) as id`,
      [
        args.program ?? program,
        args.first ?? null,
        args.last ?? null,
        args.schoolProgram ?? null,
        args.school ?? null,
        args.hand ?? null,
        args.backhand ?? null,
      ],
    );
    return rows[0].id;
  });

// Read as the database owner, past RLS: what is stored, whoever asks.
const storedLineup = async (db, id) => {
  const { rows } = await db.query(
    "select lineup_spot, lineup_as_of from scouted_players where id = $1",
    [id],
  );
  return {
    spot: rows[0].lineup_spot,
    stamp: rows[0].lineup_as_of?.toISOString() ?? null,
  };
};

const refusedLineup = (promise, message, code = "42501") =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, message);
    assert.equal(error.code, code);
    return true;
  });

const NOT_YOURS = "not authorized to set this player's lineup";
const NOT_YOUR_PROGRAM =
  "not authorized to record scouted players for this program";
const OWN_PROGRAM_ONLY =
  "a match can only seat scouted players of its own program";

test("owner, coach and staff read their team's scouted players, from the table and the function", () =>
  withScoutedDb(async (db) => {
    const homeRows = [
      scoutedOne,
      scoutedTwo,
      scouted.sam,
      scouted.tess,
      scouted.kim,
    ].sort();
    for (const uid of [owner, coach, staff]) {
      assert.deepEqual(await scoutedTableIds(db, uid), homeRows, uid);
      const rows = await scoutedPlayerRows(db, uid, scouted.sam);
      assert.equal(rows.length, 1, uid);
      const { updated_at: updatedAt, lineup_as_of: asOf, ...row } = rows[0];
      assert.deepEqual(row, {
        id: scouted.sam,
        first_name: "Sam",
        last_name: "Seatone",
        hand: "left",
        backhand: "one-handed",
        lineup_spot: 2,
        program_id: program,
        school_program_id: unclaimed,
        school_name: "Unclaimed State University",
        school_abbrev: "USU",
        conference: "Big Sky",
        crest_path: "crests/usu.png",
        can_set_lineup: true,
      });
      assert.equal(updatedAt.toISOString(), STAMP);
      assert.equal(asOf.toISOString(), STAMP);
    }
    // A typed school is the team's own note: returned as the name, alone.
    const [kim] = await scoutedPlayerRows(db, staff, scouted.kim);
    assert.deepEqual(
      [
        kim.first_name,
        kim.last_name,
        kim.school_program_id,
        kim.school_name,
        kim.school_abbrev,
        kim.crest_path,
      ],
      [null, "Kim", null, "Somewhere State", null, null],
    );
  }));

test("scouted_player returns exactly these columns, in order", () =>
  withScoutedDb(async (db) => {
    const { rows } = await db.query(
      `select pg_get_function_result('public.scouted_player(uuid)'::regprocedure) as result,
              pg_get_function_identity_arguments('public.record_scouted_player(uuid, text, text, uuid, text, text, text)'::regprocedure) as record_args,
              pg_get_function_result('public.record_scouted_player(uuid, text, text, uuid, text, text, text)'::regprocedure) as record_result,
              pg_get_function_result('public.set_scouted_lineup(uuid, integer)'::regprocedure) as lineup_result`,
    );
    assert.deepEqual(rows[0], {
      result:
        "TABLE(id uuid, first_name text, last_name text, hand text, backhand text, lineup_spot integer, lineup_as_of timestamp with time zone, updated_at timestamp with time zone, program_id uuid, school_program_id uuid, school_name text, school_abbrev text, conference text, crest_path text, can_set_lineup boolean)",
      record_args:
        "p_program_id uuid, p_first_name text, p_last_name text, p_school_program_id uuid, p_school text, p_hand text, p_backhand text",
      record_result: "uuid",
      lineup_result: "void",
    });
  }));

test("two programs scouting the same player each hold their own row, and neither reads the other's", () =>
  withScoutedDb(async (db) => {
    assert.deepEqual(await scoutedTableIds(db, thirdCoach), [scouted.thirdSam]);
    for (const uid of [owner, coach, staff]) {
      assert.ok(!(await scoutedTableIds(db, uid)).includes(scouted.thirdSam));
      assert.deepEqual(await scoutedPlayerRows(db, uid, scouted.thirdSam), []);
      await refusedLineup(setLineup(db, uid, scouted.thirdSam, 1), NOT_YOURS);
    }
    assert.deepEqual(await scoutedPlayerRows(db, thirdCoach, scouted.sam), []);
    await refusedLineup(setLineup(db, thirdCoach, scouted.sam, 1), NOT_YOURS);

    // Each team's lineup note is its own: one moving leaves the other alone.
    await setLineup(db, thirdCoach, scouted.thirdSam, 1);
    assert.equal((await storedLineup(db, scouted.thirdSam)).spot, 1);
    assert.deepEqual(await storedLineup(db, scouted.sam), {
      spot: 2,
      stamp: STAMP,
    });

    // Recording the same name at the same school from each team converges
    // inside the team and never across it.
    const fromHome = await record(db, coach, {
      first: "sam",
      last: "SEATONE",
      schoolProgram: unclaimed,
    });
    const fromThird = await record(db, thirdCoach, {
      program: third,
      first: "Sam",
      last: "Seatone",
      schoolProgram: unclaimed,
    });
    assert.equal(fromHome, scouted.sam);
    assert.equal(fromThird, scouted.thirdSam);
  }));

test("the player's own school, on the platform, reads nothing", () =>
  withScoutedDb(async (db) => {
    // Tess plays for Rival College, and rivalOwner runs it.
    assert.deepEqual(await scoutedTableIds(db, rivalOwner), []);
    for (const id of Object.values(scouted))
      assert.deepEqual(await scoutedPlayerRows(db, rivalOwner, id), [], id);
    await refusedLineup(setLineup(db, rivalOwner, scouted.tess, 1), NOT_YOURS);
    // Nor does the school running its own roster stop Home ranking its row:
    // that refusal guarded program_players, which this never writes.
    await setLineup(db, owner, scouted.tess, 3);
    assert.equal((await storedLineup(db, scouted.tess)).spot, 3);
    const [tess] = await scoutedPlayerRows(db, owner, scouted.tess);
    assert.deepEqual(
      [tess.school_name, tess.lineup_spot, tess.can_set_lineup],
      ["Rival College", 3, true],
    );
  }));

test("a player-role member of the scouting program reads nothing and writes nothing", () =>
  withScoutedDb(async (db) => {
    for (const uid of [player, demoted]) {
      assert.deepEqual(await scoutedTableIds(db, uid), [], uid);
      for (const id of Object.values(scouted))
        assert.deepEqual(await scoutedPlayerRows(db, uid, id), [], uid);
      await refusedLineup(setLineup(db, uid, scouted.sam, 1), NOT_YOURS);
      await refusedLineup(
        record(db, uid, { first: "New", last: "Player" }),
        NOT_YOUR_PROGRAM,
      );
    }
    assert.deepEqual(await storedLineup(db, scouted.sam), {
      spot: 2,
      stamp: STAMP,
    });
  }));

test("a stranger, a signed-out caller and an unknown id get no row", () =>
  withScoutedDb(async (db) => {
    for (const uid of [stranger, former]) {
      assert.deepEqual(await scoutedTableIds(db, uid), [], uid);
      assert.deepEqual(await scoutedPlayerRows(db, uid, scouted.sam), [], uid);
      await refusedLineup(
        record(db, uid, { first: "New", last: "Player" }),
        NOT_YOUR_PROGRAM,
      );
    }
    assert.deepEqual(
      await scoutedPlayerRows(
        db,
        owner,
        "00000000-0000-4000-8000-0000000000ff",
      ),
      [],
    );
    // A roster id is not a scouted player's.
    assert.deepEqual(await scoutedPlayerRows(db, owner, rosterPlayer), []);
    await refusedLineup(setLineup(db, owner, rosterPlayer, 1), NOT_YOURS);

    // Signed out of any login at all.
    await db.exec("set role authenticated");
    try {
      assert.deepEqual(
        (await db.query("select id from scouted_players")).rows,
        [],
      );
      assert.deepEqual(
        (
          await db.query("select * from public.scouted_player($1)", [
            scouted.sam,
          ])
        ).rows,
        [],
      );
      await refusedLineup(
        db.query("select public.set_scouted_lineup($1, 1)", [scouted.sam]),
        "not authenticated",
        "28000",
      );
      await refusedLineup(
        db.query("select public.record_scouted_player($1, 'A', 'B')", [
          program,
        ]),
        "not authenticated",
        "28000",
      );
    } finally {
      await db.exec("reset role");
    }
  }));

test("the SELECT policy resolves staff membership once per statement, with program_members under its own RLS", () =>
  withScoutedDb(async (db) => {
    const { rows } = await db.query(
      `select pg_get_expr(polqual, polrelid) as rule, polcmd::text as cmd, polroles::regrole[]::text[] as roles
         from pg_policy where polrelid = 'public.scouted_players'::regclass`,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].cmd, "r");
    assert.deepEqual(rows[0].roles, ["authenticated"]);
    assert.doesNotMatch(rows[0].rule, /is_program_staff|user_program_role/);
    assert.match(rows[0].rule, /SELECT auth\.uid\(\)/i);

    const plan = await as(db, owner, async () =>
      (
        await db.query("explain (costs off) select id from scouted_players")
      ).rows
        .map((row) => row["QUERY PLAN"])
        .join("\n"),
    );
    assert.match(plan, /InitPlan/, plan);
    assert.match(plan, /hashed SubPlan/, plan);

    // The same answer as is_program_staff(), row for row, for every login.
    for (const uid of [
      owner,
      coach,
      staff,
      player,
      demoted,
      rivalOwner,
      thirdCoach,
      stranger,
    ]) {
      const viaPolicy = await scoutedTableIds(db, uid);
      const staffed = await as(db, uid, async () => {
        const out = [];
        for (const id of [program, rival, third])
          if (
            (await db.query("select public.is_program_staff($1) as ok", [id]))
              .rows[0].ok
          )
            out.push(id);
        return out;
      });
      const viaHelper = (
        await db.query(
          "select id from scouted_players where program_id = any($1) order by id",
          [staffed],
        )
      ).rows.map((row) => row.id);
      assert.deepEqual(viaPolicy, viaHelper, uid);
    }
  }));

test("a match seats only scouted players of its own program, for every caller, on insert and update", () =>
  withScoutedDb(async (db) => {
    const refused = (promise) =>
      assert.rejects(promise, (error) => {
        assert.equal(error.message, OWN_PROGRAM_ONLY);
        assert.equal(error.code, "23503");
        return true;
      });
    const callers = {
      owner: (run) => run(),
      service_role: async (run) => {
        await db.exec("set role service_role");
        try {
          return await run();
        } finally {
          await db.exec("reset role");
        }
      },
      client: (run) => asClient(db, coach, run),
    };
    for (const [name, call] of Object.entries(callers)) {
      const base = {
        scouting: true,
        program_id: program,
        created_by: coach,
        analysis_method: "manual",
      };
      // Insert: another team's row in either seat.
      await refused(
        call(() =>
          insert(db, { ...base, scouted_player1_id: scouted.thirdSam }),
        ),
      );
      await refused(
        call(() =>
          insert(db, { ...base, scouted_player2_id: scouted.thirdSam }),
        ),
      );
      await refused(
        call(() =>
          insert(db, {
            ...base,
            scouted_player1_id: scouted.sam,
            scouted_player2_id: scouted.thirdSam,
          }),
        ),
      );
      // Its own team's rows are accepted.
      const { rows: made } = await call(() =>
        insert(db, {
          ...base,
          scouted_player1_id: scouted.sam,
          scouted_player2_id: scouted.tess,
        }),
      );
      const id = made[0].id;
      // Update: re-pointing either seat at another team's row.
      await refused(
        call(() =>
          db.query("update matches set scouted_player1_id = $1 where id = $2", [
            scouted.thirdSam,
            id,
          ]),
        ),
      );
      await refused(
        call(() =>
          db.query("update matches set scouted_player2_id = $1 where id = $2", [
            scouted.thirdSam,
            id,
          ]),
        ),
      );
      const { rows: after } = await db.query(
        "select scouted_player1_id, scouted_player2_id from matches where id = $1",
        [id],
      );
      assert.deepEqual(
        after[0],
        { scouted_player1_id: scouted.sam, scouted_player2_id: scouted.tess },
        name,
      );
    }

    // Moving the match to another program while it holds its seats. A client
    // is stopped earlier, by the regraft trigger; the owner and the service
    // role reach this rule.
    const { rows: held } = await db.query(
      "select id from matches where player1_name = 'homeFilm'",
    );
    for (const name of ["owner", "service_role"])
      await refused(
        callers[name](() =>
          db.query("update matches set program_id = $1 where id = $2", [
            third,
            held[0].id,
          ]),
        ),
      );

    // No program at all: the composite key would not look, so the trigger does.
    await assert.rejects(
      callers.service_role(() =>
        insert(db, {
          scouting: true,
          program_id: null,
          scouted_player1_id: scouted.sam,
        }),
      ),
      /a match with no program cannot seat a scouted player/,
    );

    // The key itself, with the trigger out of the way: still refused.
    await db.exec(
      "alter table matches disable trigger matches_scouted_players_same_program",
    );
    await assert.rejects(
      insert(db, {
        scouting: true,
        program_id: program,
        scouted_player1_id: scouted.thirdSam,
      }),
      /matches_scouted_player1_fkey/,
    );
    await assert.rejects(
      insert(db, {
        scouting: true,
        program_id: program,
        scouted_player2_id: scouted.thirdSam,
      }),
      /matches_scouted_player2_fkey/,
    );
  }));

test("a match that loses its program loses its scouted seats with it, and a deleted scouted player empties only the seat", () =>
  withScoutedDb(async (db) => {
    await db.exec(
      `delete from program_members where program_id = '${third}'; delete from programs where id = '${third}';`,
    );
    const { rows: film } = await db.query(
      "select program_id, scouted_player1_id, scouted_player2_id, scouting from matches where player1_name = 'thirdFilm'",
    );
    assert.deepEqual(film, [
      {
        program_id: null,
        scouted_player1_id: null,
        scouted_player2_id: null,
        scouting: true,
      },
    ]);
    assert.deepEqual(
      (
        await db.query("select id from scouted_players where id = $1", [
          scouted.thirdSam,
        ])
      ).rows,
      [],
    );

    await db.query("delete from scouted_players where id = $1", [scouted.tess]);
    const { rows: home } = await db.query(
      "select program_id, scouted_player1_id, scouted_player2_id from matches where player1_name = 'homeFilm'",
    );
    assert.deepEqual(home, [
      {
        program_id: program,
        scouted_player1_id: scouted.sam,
        scouted_player2_id: null,
      },
    ]);
  }));

test("the shape check keeps opponent_player_id off scouting rows and both scouted ids off every other row", () =>
  withScoutedDb(async (db) => {
    await refusedByShape(
      insert(db, {
        scouting: true,
        program_id: program,
        opponent_player_id: scoutedOpponent,
      }),
    );
    await refusedByShape(
      insert(db, { program_id: program, scouted_player1_id: scouted.sam }),
    );
    await refusedByShape(
      insert(db, { program_id: program, scouted_player2_id: scouted.sam }),
    );
    // A played match keeps its opponent's registry row, as before.
    const { rows } = await insert(db, {
      program_id: program,
      player1_id: rosterPlayer,
      opponent_player_id: scoutedOpponent,
    });
    assert.equal(rows[0].opponent_player_id, scoutedOpponent);
    await refusedByShape(
      db.query(
        "update matches set scouting = true, player1_id = null where id = $1",
        [rows[0].id],
      ),
    );
  }));

test("record_scouted_player converges within the team by school and name", () =>
  withScoutedDb(async (db) => {
    const count = async () =>
      (
        await db.query(
          "select count(*)::int as n from scouted_players where program_id = $1",
          [program],
        )
      ).rows[0].n;
    const before = await count();

    // Case, padding and inner whitespace are noise; so is who records it.
    assert.equal(
      await record(db, owner, {
        first: "  SAM ",
        last: "seatone",
        schoolProgram: unclaimed,
      }),
      scouted.sam,
    );
    assert.equal(
      await record(db, staff, {
        first: "Sam",
        last: " Seatone  ",
        schoolProgram: unclaimed,
      }),
      scouted.sam,
    );
    // However the name is split.
    const mary = await record(db, coach, {
      first: "Mary Ann",
      last: "Smith",
      schoolProgram: unclaimed,
    });
    assert.equal(
      await record(db, coach, {
        first: "mary",
        last: "ann   smith",
        schoolProgram: unclaimed,
      }),
      mary,
    );
    // A typed school, compared the same way.
    assert.equal(
      await record(db, coach, { last: "KIM", school: " somewhere   STATE " }),
      scouted.kim,
    );
    // No school on either side.
    const lone = await record(db, coach, { first: "No", last: "School" });
    assert.equal(
      await record(db, coach, { first: "no", last: "school" }),
      lone,
    );
    assert.equal(await count(), before + 2);

    // A different school is a different player, whatever the name.
    const elsewhere = await record(db, coach, {
      first: "Sam",
      last: "Seatone",
      schoolProgram: rival,
    });
    const typed = await record(db, coach, {
      first: "Sam",
      last: "Seatone",
      school: "Somewhere State",
    });
    const none = await record(db, coach, { first: "Sam", last: "Seatone" });
    assert.equal(new Set([scouted.sam, elsewhere, typed, none]).size, 4);
    assert.equal(await count(), before + 5);

    // A directory school wins over a typed one sent beside it.
    assert.equal(
      await record(db, coach, {
        first: "Sam",
        last: "Seatone",
        schoolProgram: unclaimed,
        school: "Typed Too",
      }),
      scouted.sam,
    );
    const { rows } = await db.query(
      "select school_program_id, school, created_by from scouted_players where id = $1",
      [elsewhere],
    );
    assert.deepEqual(rows[0], {
      school_program_id: rival,
      school: null,
      created_by: coach,
    });
  }));

test("record_scouted_player fills hand and backhand only where the row has none", () =>
  withScoutedDb(async (db) => {
    const style = async (id) =>
      (
        await db.query(
          "select hand, backhand from scouted_players where id = $1",
          [id],
        )
      ).rows[0];
    // Sam already has both: a later upload does not overwrite them.
    await record(db, coach, {
      first: "Sam",
      last: "Seatone",
      schoolProgram: unclaimed,
      hand: "right",
      backhand: "two-handed",
    });
    assert.deepEqual(await style(scouted.sam), {
      hand: "left",
      backhand: "one-handed",
    });
    // Tess has neither: each is filled when given, one at a time.
    await record(db, coach, {
      first: "Tess",
      last: "Seattwo",
      schoolProgram: rival,
      hand: "right",
    });
    assert.deepEqual(await style(scouted.tess), {
      hand: "right",
      backhand: null,
    });
    await record(db, coach, {
      first: "Tess",
      last: "Seattwo",
      schoolProgram: rival,
      hand: "left",
      backhand: "two-handed",
    });
    assert.deepEqual(await style(scouted.tess), {
      hand: "right",
      backhand: "two-handed",
    });
    // A new row takes what it is given.
    const made = await record(db, coach, {
      first: "New",
      last: "Lefty",
      hand: "left",
    });
    assert.deepEqual(await style(made), { hand: "left", backhand: null });
    // Recording never touches the lineup.
    assert.deepEqual(await storedLineup(db, scouted.sam), {
      spot: 2,
      stamp: STAMP,
    });
  }));

test("record_scouted_player refuses a blank name, the team's own school and an unknown style", () =>
  withScoutedDb(async (db) => {
    const invalid = (promise, message) =>
      refusedLineup(promise, message, "22023");
    await invalid(
      record(db, coach, { first: "Only", last: "   " }),
      "a scouted player needs a name",
    );
    await invalid(
      record(db, coach, {
        first: "Our",
        last: "Player",
        schoolProgram: program,
      }),
      "a program does not scout its own players",
    );
    await invalid(
      record(db, coach, { first: "A", last: "B", hand: "both" }),
      "hand is right or left",
    );
    await invalid(
      record(db, coach, { first: "A", last: "B", backhand: "none" }),
      "backhand is one-handed or two-handed",
    );
    // Staff of one program do not record for another.
    await refusedLineup(
      record(db, coach, { program: third, first: "A", last: "B" }),
      NOT_YOUR_PROGRAM,
    );
    await refusedLineup(
      record(db, thirdCoach, { first: "A", last: "B" }),
      NOT_YOUR_PROGRAM,
    );
  }));

test("one row per team per player is a database guarantee where the school is known", () =>
  withScoutedDb(async (db) => {
    const { rows } = await db.query(
      `select indexname::text as name, indexdef from pg_indexes
        where tablename = 'scouted_players' and indexdef like 'CREATE UNIQUE%' and indexname like '%name_key' order by 1`,
    );
    assert.deepEqual(
      rows.map((row) => row.name),
      [
        "scouted_players_directory_school_name_key",
        "scouted_players_typed_school_name_key",
      ],
    );
    assert.match(
      rows[0].indexdef,
      /\(program_id, school_program_id, name_key\) WHERE \(school_program_id IS NOT NULL\)/,
    );
    assert.match(
      rows[1].indexdef,
      /\(program_id, school_key, name_key\) WHERE \(school_key IS NOT NULL\)/,
    );

    // Past the function, as the table owner: the indexes refuse a second row.
    await assert.rejects(
      db.query(
        "insert into scouted_players(program_id, school_program_id, first_name, last_name) values ($1, $2, 'sam', 'SEATONE')",
        [program, unclaimed],
      ),
      /scouted_players_directory_school_name_key/,
    );
    await assert.rejects(
      db.query(
        "insert into scouted_players(program_id, school, last_name) values ($1, 'SOMEWHERE  state', 'kim')",
        [program],
      ),
      /scouted_players_typed_school_name_key/,
    );
    // Another team's row for the same player is not a duplicate.
    await db.query(
      "insert into scouted_players(program_id, school, last_name) values ($1, 'Somewhere State', 'Kim')",
      [third],
    );

    // Through the function the second save is the first one's row, never an
    // error. (Its on-conflict fallback needs two connections to reach, which
    // PGlite does not have; the lock ahead of it is what real callers meet.)
    const first = await record(db, coach, {
      first: "Race",
      last: "Winner",
      schoolProgram: unclaimed,
    });
    assert.equal(
      await record(db, staff, {
        first: "race",
        last: "winner",
        schoolProgram: unclaimed,
      }),
      first,
    );
  }));

test("deleting a directory school with same-named players at two schools succeeds", () =>
  withScoutedDb(async (db) => {
    const schoolA = "00000000-0000-4000-8000-0000000000e1";
    const schoolB = "00000000-0000-4000-8000-0000000000e2";
    await db.exec(
      `insert into programs(id, school_name) values ('${schoolA}', 'School A'), ('${schoolB}', 'School B');`,
    );
    const atA = await record(db, coach, {
      first: "Alex",
      last: "Same",
      schoolProgram: schoolA,
    });
    const atB = await record(db, coach, {
      first: "Alex",
      last: "Same",
      schoolProgram: schoolB,
    });
    // And one who never had a school, so three rows end up looking alike.
    const noSchool = await record(db, coach, { first: "Alex", last: "Same" });
    assert.equal(new Set([atA, atB, noSchool]).size, 3);
    await insert(db, {
      scouting: true,
      program_id: program,
      scouted_player1_id: atA,
      scouted_player2_id: atB,
    });

    await db.exec(
      `delete from programs where id in ('${schoolA}', '${schoolB}');`,
    );

    const { rows } = await db.query(
      "select id, school_program_id, school, name_key from scouted_players where id = any($1) order by id",
      [[atA, atB, noSchool]],
    );
    assert.equal(rows.length, 3);
    for (const row of rows)
      assert.deepEqual(
        [row.school_program_id, row.school, row.name_key],
        [null, null, "alex same"],
      );
    // The film still seats both of them.
    const { rows: film } = await db.query(
      "select scouted_player1_id, scouted_player2_id from matches where scouted_player1_id = $1",
      [atA],
    );
    assert.deepEqual(film, [
      { scouted_player1_id: atA, scouted_player2_id: atB },
    ]);
    // From here the no-school name converges on the oldest of them.
    assert.ok(
      [atA, atB, noSchool].includes(
        await record(db, coach, { first: "Alex", last: "Same" }),
      ),
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from scouted_players where name_key = 'alex same'",
        )
      ).rows[0].n,
      3,
    );
  }));

test("a custom organisation's school fields are returned to its own members only", () =>
  withScoutedDb(async (db) => {
    const school = async (uid, id = scouted.sam) => {
      const rows = await scoutedPlayerRows(db, uid, id);
      assert.equal(rows.length, 1, uid);
      const {
        school_name: name,
        school_abbrev: abbrev,
        conference,
        crest_path: crest,
      } = rows[0];
      return { name, abbrev, conference, crest, rest: rows[0] };
    };
    const shown = {
      name: "Unclaimed State University",
      abbrev: "USU",
      conference: "Big Sky",
      crest: "crests/usu.png",
    };
    const hidden = { name: null, abbrev: null, conference: null, crest: null };

    for (const orgType of ["club", "high_school", "academy", "other"]) {
      await db.query("update programs set org_type = $1 where id = $2", [
        orgType,
        unclaimed,
      ]);
      for (const uid of [owner, coach, staff]) {
        const { rest, ...fields } = await school(uid);
        assert.deepEqual(fields, hidden, `${orgType} as ${uid}`);
        // The row is still returned, with the player and the same shape.
        assert.deepEqual(
          [rest.id, rest.first_name, rest.last_name, rest.lineup_spot],
          [scouted.sam, "Sam", "Seatone", 2],
        );
        assert.equal(rest.program_id, program);
        assert.equal(rest.school_program_id, unclaimed);
        assert.equal(rest.can_set_lineup, true);
      }
    }

    // A member of the organisation reads its name, as programs RLS lets
    // them. Home's coach joins it as a player.
    await db.query(
      "insert into program_members(program_id, user_id, role) values ($1, $2, 'player')",
      [unclaimed, coach],
    );
    const { rest: asMember, ...memberFields } = await school(coach);
    assert.deepEqual(memberFields, shown);
    assert.ok(asMember);
    // Nobody else's answer moved.
    assert.deepEqual((await school(owner)).name, null);

    // So does its owner of record, the policy's other arm.
    await db.query("delete from program_members where program_id = $1", [
      unclaimed,
    ]);
    await db.query("update programs set owner_user_id = $1 where id = $2", [
      staff,
      unclaimed,
    ]);
    const { rest: asOwnerOfRecord, ...recordFields } = await school(staff);
    assert.deepEqual(recordFields, shown);
    assert.ok(asOwnerOfRecord);
    assert.deepEqual((await school(coach)).name, null);

    // A typed school is not a programs row, so nothing hides it.
    assert.equal((await school(coach, scouted.kim)).name, "Somewhere State");

    // A college is public, as it was.
    await db.query(
      "update programs set org_type = 'college', owner_user_id = null where id = $1",
      [unclaimed],
    );
    for (const uid of [owner, coach, staff]) {
      const { rest, ...fields } = await school(uid);
      assert.deepEqual(fields, shown, uid);
      assert.ok(rest);
    }
  }));

test("owner, coach and staff set the lineup, and lineup_as_of moves only when the spot does", () =>
  withScoutedDb(async (db) => {
    let spot = 2;
    for (const uid of [owner, coach, staff]) {
      spot += 1;
      await setLineup(db, uid, scouted.sam, spot);
      const stored = await storedLineup(db, scouted.sam);
      assert.equal(stored.spot, spot, uid);
      assert.notEqual(stored.stamp, STAMP, uid);
      const rows = await scoutedPlayerRows(db, uid, scouted.sam);
      assert.equal(rows[0].lineup_spot, spot);
      assert.equal(rows[0].lineup_as_of.toISOString(), stored.stamp);
    }

    // The same spot again is not a change, so the date stays.
    const settled = await storedLineup(db, scouted.sam);
    await setLineup(db, staff, scouted.sam, spot);
    assert.deepEqual(await storedLineup(db, scouted.sam), settled);
    await setLineup(db, staff, scouted.tess, null);
    assert.deepEqual(await storedLineup(db, scouted.tess), {
      spot: null,
      stamp: null,
    });
    // NULL clears a spot, and that is a change.
    await setLineup(db, staff, scouted.sam, null);
    const cleared = await storedLineup(db, scouted.sam);
    assert.equal(cleared.spot, null);
    assert.notEqual(cleared.stamp, null);
  }));

test("set_scouted_lineup touches lineup_spot and its two dates only, on one row", () =>
  withScoutedDb(async (db) => {
    const others = async () =>
      (
        await db.query(
          `select program_id, school_program_id, school, first_name, last_name, hand, backhand, created_by, created_at
             from scouted_players where id = $1`,
          [scouted.sam],
        )
      ).rows[0];
    const everyoneElse = async () =>
      (
        await db.query(
          "select * from scouted_players where id <> $1 order by id",
          [scouted.sam],
        )
      ).rows;
    const before = await others();
    const untouched = await everyoneElse();
    await setLineup(db, coach, scouted.sam, 6);
    assert.deepEqual(await others(), before);
    assert.deepEqual(await everyoneElse(), untouched);
    const { rows } = await db.query(
      "select lineup_spot, updated_at = lineup_as_of as together, updated_at <> $2 as moved from scouted_players where id = $1",
      [scouted.sam, STAMP],
    );
    assert.deepEqual(rows[0], { lineup_spot: 6, together: true, moved: true });
  }));

test("a lineup spot starts at 1", () =>
  withScoutedDb(async (db) => {
    for (const spot of [0, -3])
      await refusedLineup(
        setLineup(db, owner, scouted.sam, spot),
        "a lineup spot starts at 1",
        "22023",
      );
    assert.equal((await storedLineup(db, scouted.sam)).spot, 2);
  }));

test("the three functions are definer, path-pinned, ask who is calling, and are open to authenticated only", () =>
  withScoutedDb(async (db) => {
    const fns = [
      "public.record_scouted_player(uuid, text, text, uuid, text, text, text)",
      "public.scouted_player(uuid)",
      "public.set_scouted_lineup(uuid, integer)",
    ];
    const { rows: grants } = await db.query(
      `select f, r, has_function_privilege(r, f, 'execute') as allowed
         from unnest($1::text[]) f,
              unnest(array['anon', 'authenticated', 'service_role', 'ask_reader']) r
        order by f, r`,
      [fns],
    );
    assert.deepEqual(
      grants
        .filter((grant) => grant.allowed)
        .map((grant) => `${grant.f} → ${grant.r}`),
      fns.map((fn) => `${fn} → authenticated`),
    );
    // No grant to PUBLIC either, which is how anon would inherit one. The
    // trigger function is included: nobody calls it by hand.
    const { rows: acl } = await db.query(
      `select proname::text as name, proacl::text as acl, proconfig, prosecdef, provolatile::text as provolatile, prosrc
         from pg_proc
        where proname in ('record_scouted_player', 'scouted_player', 'set_scouted_lineup', 'matches_scouted_players_same_program')
        order by proname`,
    );
    for (const fn of acl) {
      assert.doesNotMatch(fn.acl, /(^\{|,)=X/, fn.name);
      assert.equal(fn.prosecdef, true, fn.name);
      assert.deepEqual(fn.proconfig, ['search_path=""'], fn.name);
      // Every definer function a client can call asks who is calling, in its
      // own body. The trigger function does not, on purpose: its rule binds
      // every role, and no role may execute it.
      if (fn.name === "matches_scouted_players_same_program") {
        assert.doesNotMatch(fn.acl, /authenticated=X|anon=X|service_role=X/);
      } else {
        assert.match(fn.prosrc, /auth\.uid\(\)/, fn.name);
      }
    }
    assert.deepEqual(
      acl.map((fn) => [fn.name, fn.provolatile]),
      [
        ["matches_scouted_players_same_program", "v"],
        ["record_scouted_player", "v"],
        ["scouted_player", "s"],
        ["set_scouted_lineup", "v"],
      ],
    );

    await db.exec("set role anon");
    try {
      await assert.rejects(
        db.query("select * from public.scouted_player($1)", [scouted.sam]),
        /permission denied for function scouted_player/,
      );
      await assert.rejects(
        db.query("select public.set_scouted_lineup($1, 1)", [scouted.sam]),
        /permission denied for function set_scouted_lineup/,
      );
      await assert.rejects(
        db.query("select public.record_scouted_player($1, 'A', 'B')", [
          program,
        ]),
        /permission denied for function record_scouted_player/,
      );
      await assert.rejects(
        db.query("select id from scouted_players"),
        /permission denied for table scouted_players/,
      );
    } finally {
      await db.exec("reset role");
    }
  }));

test("the table is read-only to every API role: anon and public hold nothing, authenticated no write", () =>
  withScoutedDb(async (db) => {
    const { rows } = await db.query(
      `select r, p, has_table_privilege(r, 'public.scouted_players', p) as allowed
         from unnest(array['anon', 'authenticated', 'service_role', 'ask_reader']) r,
              unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
        order by r, p`,
    );
    assert.deepEqual(
      rows.filter((row) => row.allowed).map((row) => `${row.r} ${row.p}`),
      ["authenticated select", "service_role select"],
    );
    const { rows: acl } = await db.query(
      "select relacl::text as acl, relrowsecurity from pg_class where oid = 'public.scouted_players'::regclass",
    );
    assert.equal(acl[0].relrowsecurity, true);
    assert.doesNotMatch(acl[0].acl, /(^\{|,)=[a-zA-Z]+\//);

    // Staff of the owning program still cannot write past the functions.
    for (const statement of [
      `insert into scouted_players(program_id, last_name) values ('${program}', 'Direct')`,
      `update scouted_players set lineup_spot = 1 where id = '${scouted.sam}'`,
      `delete from scouted_players where id = '${scouted.sam}'`,
    ])
      await assert.rejects(
        as(db, owner, () => db.query(statement)),
        /permission denied for table scouted_players/,
        statement,
      );
    assert.deepEqual(await storedLineup(db, scouted.sam), {
      spot: 2,
      stamp: STAMP,
    });
  }));

test("the scouted players migration runs twice without error, and a second run clears no link", () =>
  withScoutedDb(async (db) => {
    const links = async () =>
      (
        await db.query(
          "select player1_name, scouted_player1_id, scouted_player2_id from matches where scouting order by 1",
        )
      ).rows;
    const before = await links();
    assert.ok(before.some((row) => row.scouted_player1_id === scouted.sam));
    await db.exec(
      await readFile(
        new URL(
          `../../supabase/migrations/${SCOUTED_PLAYERS_MIGRATION}`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.deepEqual(await links(), before);
    assert.deepEqual(await scoutedTableIds(db, thirdCoach), [scouted.thirdSam]);
    assert.equal((await scoutedPlayerRows(db, owner, scouted.sam)).length, 1);
    // Execute was not handed back by the re-created function.
    const { rows } = await db.query(
      "select has_function_privilege('anon', 'public.scouted_player(uuid)', 'execute') as anon",
    );
    assert.equal(rows[0].anon, false);
  }));

test("the first run clears seat-one ids that pointed at program_players, and only those", async () => {
  const db = await fixture({ scoutedPlayers: false });
  try {
    await db.exec(`
      insert into matches(player1_name, player2_name, date, scouting, program_id, scouted_player1_id, opponent_player_id) values
        ('oldFilm', 'x', '2026-11-21', true, '${program}', '${scoutedPlayer}', '${scoutedOpponent}');
      insert into matches(player1_name, player2_name, date, program_id, player1_id, opponent_player_id) values
        ('played', 'x', '2026-11-21', '${program}', '${rosterPlayer}', '${scoutedOpponent}');
    `);
    await db.exec(
      await readFile(
        new URL(
          `../../supabase/migrations/${SCOUTED_PLAYERS_MIGRATION}`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const { rows } = await db.query(
      "select player1_name, player2_name, scouted_player1_id, scouted_player2_id, opponent_player_id from matches where player1_name in ('oldFilm', 'played') order by 1",
    );
    assert.deepEqual(rows, [
      {
        player1_name: "oldFilm",
        player2_name: "x",
        scouted_player1_id: null,
        scouted_player2_id: null,
        opponent_player_id: null,
      },
      // A played match keeps its opponent's registry row.
      {
        player1_name: "played",
        player2_name: "x",
        scouted_player1_id: null,
        scouted_player2_id: null,
        opponent_player_id: scoutedOpponent,
      },
    ]);
  } finally {
    await db.close();
  }
});

// ── Ask views (20261125220000_ask_scouting_views) ──────────────────────────

const ASK_VIEWS_MIGRATION = "20261125220000_ask_scouting_views.sql";

// `match_stats_with_percentages` minus its bookkeeping (id, is_player1, the
// two timestamps), in `ask.match_stats`'s order, with the live types.
const STAT_COLUMNS = Object.entries({
  integer:
    "aces double_faults winners unforced_errors forced_errors avg_rally_length first_serves first_serves_in first_serve_points_won second_serves second_serves_in second_serve_points_won service_games service_games_won first_returns first_returns_in first_return_points_won second_returns second_returns_in second_return_points_won return_games return_games_won break_points_faced break_points_saved break_point_opportunities break_points_converted set_points_faced set_points_saved set_point_opportunities set_points_converted total_points total_points_won service_winners forehand_winners backhand_winners forehand_unforced_errors backhand_unforced_errors volley_winners net_points_appearances net_points_won serve_wide serve_body serve_t return_cross_court return_down_the_line return_middle return_contact_inside return_contact_middle return_contact_deep",
  bigint:
    "short_rally_won short_rally_total medium_rally_won medium_rally_total long_rally_won long_rally_total",
  numeric:
    "first_serve_pct first_serve_won_pct second_serve_won_pct service_games_won_pct first_return_in_pct second_return_in_pct first_return_won_pct second_return_won_pct return_games_won_pct break_points_saved_pct break_points_converted_pct set_points_saved_pct set_points_converted_pct total_points_won_pct serve_rating return_rating under_pressure_rating short_rally_won_pct medium_rally_won_pct long_rally_won_pct serve_wide_pct serve_body_pct serve_t_pct return_cross_court_pct return_down_the_line_pct return_middle_pct return_contact_inside_pct return_contact_middle_pct return_contact_deep_pct",
}).flatMap(([type, names]) =>
  names.split(" ").map((name) => ({
    name,
    type: name === "avg_rally_length" ? "double precision" : type,
  })),
);

// `ask.matches` as the catalog held it before this migration, in order.
const ASK_MATCHES_BEFORE = [
  "match_id",
  "played_on",
  "opponent_name",
  "opponent_hand",
  "opponent_backhand",
  "tournament",
  "round",
  "court_type",
  "match_type",
  "i_won",
  "score_text",
  "source",
  "duration_seconds",
  "has_stats",
  "player_name",
  "has_coords",
  "opponent_school",
  "opponent_program_id",
  "opponent_conference",
  "is_verified",
  "errors_judged",
];

const columnsOf = async (db, view) =>
  (
    await db.query(
      `select attname::text as name from pg_attribute
        where attrelid = '${view}'::regclass and attnum > 0 and not attisdropped
        order by attnum`,
    )
  ).rows.map((row) => row.name);

const askViewsSql = () =>
  readFile(
    new URL(
      `../../supabase/migrations/${ASK_VIEWS_MIGRATION}`,
      import.meta.url,
    ),
    "utf8",
  );

// The access fixture, plus what the two views read and the access fixture has
// no use for: the `matches` and `shots` columns `ask.matches` selects, the
// stat columns behind `match_stats_with_percentages`, `ask.i_won()` and
// `ask.my_stat_rows()` by their live bodies, and `ask.matches` itself as it
// stood before this migration (the statement 20261104192304 created it with,
// which the live catalog still matched on 2026-11-26), granted to
// `ask_reader`. So the migration replaces a real view rather than creating one.
async function askFixture() {
  const db = await accessFixture();
  const before = await readFile(
    new URL(
      "../../supabase/migrations/20261104192304_ask_point_scores_and_verification.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const liveMatchesView = before.slice(
    before.indexOf("create or replace view ask.matches as"),
    before.indexOf("create or replace view ask.points as"),
  );
  assert.match(liveMatchesView, /\) as seat;\s*$/);

  await db.exec(`
    alter table matches
      add column score jsonb,
      add column tournament_name text,
      add column court_type text,
      add column duration bigint,
      add column opponent_hand text,
      add column opponent_backhand text,
      add column verified boolean,
      add column verified_at timestamptz,
      add column errors_judged_at timestamptz;
    alter table shots
      alter column match_id drop not null,
      add column point_id uuid references points(id) on delete cascade,
      add column contact_x double precision,
      add column contact_y double precision,
      add column landing_x double precision,
      add column landing_y double precision;
    alter table match_stats
      add column is_player1 boolean,
      ${STAT_COLUMNS.map(({ name, type }) => `add column ${name} ${type}`).join(", ")};
    create view match_stats_with_percentages with (security_invoker = on) as
      select * from match_stats;

    create function ask.i_won(score jsonb, side text) returns boolean language sql immutable set search_path = '' as $$
      with winner as (
        select case
          when score->>'winner' in ('player1', 'player2') then score->>'winner'
          when jsonb_typeof(score->'player1') = 'array'
           and jsonb_typeof(score->'player2') = 'array'
           and jsonb_array_length(score->'player1') > 0
           and jsonb_array_length(score->'player2') > 0 then (
            select case
              when count(*) filter (where p1 > p2) > count(*) filter (where p2 > p1) then 'player1'
              when count(*) filter (where p2 > p1) > count(*) filter (where p1 > p2) then 'player2'
              else null
            end
              from (
                select (s.v #>> '{}')::numeric as p1,
                       coalesce((score->'player2'->(s.i::int - 1) #>> '{}')::numeric, 0) as p2
                  from jsonb_array_elements(score->'player1') with ordinality as s(v, i)
              ) as sets
          )
          else null
        end as who
      )
      select case
        when side not in ('player1', 'player2') then null
        when who is null then null
        else who = side
      end
        from winner;
    $$;
    create function ask.my_stat_rows() returns setof public.match_stats_with_percentages
      language sql stable security definer set search_path = '' as $$
      select s.*
        from public.match_stats_with_percentages s
       where s.match_id in (select ask.my_match_ids());
    $$;
    revoke all on function ask.i_won(jsonb, text), ask.my_stat_rows() from public;
    grant execute on function ask.i_won(jsonb, text), ask.my_stat_rows() to ask_reader;

    ${liveMatchesView}
    grant select on ask.matches to ask_reader;

    -- The directory holds the rival school, so seat one reads its name from
    -- the program; seat two's school is typed.
    update programs set org_type = 'college', conference = 'Rival Conference' where id = '${rival}';
    update matches
       set player1_name = 'Rival One', player2_name = 'Rival Two',
           opponent_school = 'Typed School',
           score = '{"player1": [6, 3, 6], "player2": [4, 6, 2]}'
     where id = '${rows.scouting}';
    update matches
       set player1_name = 'Personal One', player2_name = 'Personal Two',
           player1_school = 'Typed One',
           score = '{"player1": [6, 6], "player2": [1, 1]}'
     where id = '${rows.personalScouting}';
    update matches set score = '{"player1": [6, 6], "player2": [0, 0]}' where id = '${rows.teamMatch}';

    delete from match_stats;
    insert into match_stats(match_id, is_player1, aces, first_serve_pct) values
      ('${rows.scouting}', true, 7, 61.5),
      ('${rows.scouting}', false, 2, 48),
      ('${rows.personalScouting}', true, 4, 70),
      ('${rows.personalScouting}', false, 1, 55),
      ('${rows.teamMatch}', true, 9, 66),
      ('${rows.teamMatch}', false, 3, 50);
  `);
  const columnsBefore = await columnsOf(db, "ask.matches");
  const sql = await askViewsSql();
  await db.exec(sql);
  return { db, columnsBefore };
}

async function withAskDb(run) {
  const { db, columnsBefore } = await askFixture();
  try {
    await run(db, columnsBefore);
  } finally {
    await db.close();
  }
}

const askSelect = (db, uid, scope, sql) =>
  asAsk(db, uid, scope, async () => (await db.query(sql)).rows);

const askMatches = (db, uid, scope) =>
  askSelect(
    db,
    uid,
    scope,
    `select match_id, scouting, player_name, opponent_name, i_won, score_text, has_stats, opponent_school
       from ask.matches order by scouting desc, match_id`,
  );

const scoutingStats = (db, uid, scope) =>
  askSelect(
    db,
    uid,
    scope,
    `select match_id, player_name, player_school, opponent_name, opponent_school, aces, first_serve_pct::float8 as first_serve_pct
       from ask.scouting_stats order by match_id, player_name`,
  );

test("ask.matches keeps its columns in order and gains scouting last", () =>
  withAskDb(async (db, columnsBefore) => {
    assert.deepEqual(columnsBefore, ASK_MATCHES_BEFORE);
    assert.deepEqual(await columnsOf(db, "ask.matches"), [
      ...ASK_MATCHES_BEFORE,
      "scouting",
    ]);
    const { rows } = await db.query(
      `select format_type(atttypid, atttypmod) as type from pg_attribute
        where attrelid = 'ask.matches'::regclass and attname = 'scouting'`,
    );
    assert.equal(rows[0].type, "boolean");
  }));

test("ask.matches names both players of a scouting row and never says who won", () =>
  withAskDb(async (db) => {
    for (const uid of [owner, coach, staff])
      assert.deepEqual(
        await askMatches(db, uid, program),
        [
          {
            match_id: rows.scouting,
            scouting: true,
            player_name: "Rival One",
            opponent_name: "Rival Two",
            i_won: null,
            // Seat one's games first: player_name's.
            score_text: "6-4, 3-6, 6-2",
            has_stats: true,
            opponent_school: "Typed School",
          },
          {
            // A match that is not scouting reads as it did: no seat is on
            // the roster, so it has no side and no names.
            match_id: rows.teamMatch,
            scouting: false,
            player_name: null,
            opponent_name: null,
            i_won: null,
            score_text: "6-0, 6-0",
            has_stats: true,
            opponent_school: null,
          },
        ],
        `ask.matches as staff ${uid}`,
      );
  }));

test("a match that is not scouting is still turned to its own player", () =>
  withAskDb(async (db) => {
    // Seat two is the roster player, so the row is turned to seat two.
    await db.query(
      "update matches set player1_name = 'Their Player', player2_name = 'Stored Name', player2_id = $1 where id = $2",
      [rosterPlayer, rows.teamMatch],
    );
    const [, team] = await askMatches(db, owner, program);
    assert.deepEqual(team, {
      match_id: rows.teamMatch,
      scouting: false,
      // The roster spelling, not the name stored on the match.
      player_name: "Our Player",
      opponent_name: "Their Player",
      i_won: false,
      score_text: "0-6, 0-6",
      has_stats: true,
      opponent_school: null,
    });
  }));

test("a personal scouting row is named the same way, and nobody won it", () =>
  withAskDb(async (db) => {
    // The view says null itself, and since 20261128120000 so does
    // `ask.my_matches()`: a scouting row has no side in any scope.
    assert.deepEqual(await askMatches(db, coach, null), [
      {
        match_id: rows.personalScouting,
        scouting: true,
        player_name: "Personal One",
        opponent_name: "Personal Two",
        i_won: null,
        score_text: "6-1, 6-1",
        has_stats: true,
        opponent_school: null,
      },
    ]);
  }));

test("ask.scouting_stats returns one row per scouted player, keyed by name", () =>
  withAskDb(async (db) => {
    const expected = [
      {
        match_id: rows.scouting,
        player_name: "Rival One",
        player_school: "Rival College",
        opponent_name: "Rival Two",
        opponent_school: "Typed School",
        aces: 7,
        first_serve_pct: 61.5,
      },
      {
        match_id: rows.scouting,
        player_name: "Rival Two",
        player_school: "Typed School",
        opponent_name: "Rival One",
        opponent_school: "Rival College",
        aces: 2,
        first_serve_pct: 48,
      },
    ];
    // The team match has statistics too, and is not scouting: it has no row.
    for (const uid of [owner, coach, staff])
      assert.deepEqual(
        await scoutingStats(db, uid, program),
        expected,
        `ask.scouting_stats as staff ${uid}`,
      );

    // A personal scouting match is its creator's, in the personal scope.
    assert.deepEqual(
      (await scoutingStats(db, coach, null)).map((row) => [
        row.player_name,
        row.player_school,
        row.aces,
      ]),
      [
        ["Personal One", "Typed One", 4],
        ["Personal Two", null, 1],
      ],
    );
    assert.deepEqual(await scoutingStats(db, owner, null), []);
  }));

test("scouting film that lost its program still reads as scouting, and is nobody's own match", () =>
  withAskDb(async (db) => {
    // The program deleted from under it: program_id is `on delete set null`.
    await db.query("update matches set program_id = null where id = $1", [
      rows.scouting,
    ]);
    // Its uploader reads it in their personal scope, named seat by seat.
    assert.deepEqual(await askMatches(db, demoted, null), [
      {
        match_id: rows.scouting,
        scouting: true,
        player_name: "Rival One",
        opponent_name: "Rival Two",
        i_won: null,
        score_text: "6-4, 3-6, 6-2",
        has_stats: true,
        opponent_school: "Typed School",
      },
    ]);
    assert.deepEqual(
      (await scoutingStats(db, demoted, null)).map((row) => [
        row.player_name,
        row.aces,
      ]),
      [
        ["Rival One", 7],
        ["Rival Two", 2],
      ],
    );
    // The source of ask.match_stats, ask.points, ask.point_plays and
    // ask.shots, with their own filter: no scouting row, in either scope.
    for (const [uid, scope] of [
      [demoted, null],
      [coach, null],
      [owner, program],
    ])
      assert.deepEqual(
        await askSelect(
          db,
          uid,
          scope,
          `select mm.match_id from ask.my_matches() mm
             join ask.matches m on m.match_id = mm.match_id
            where mm.me_is_player1 is not null and m.scouting`,
        ),
        [],
        `side-turned source as ${uid}`,
      );
  }));

test("ask.scouting_stats has the name columns, then ask.match_stats's stat columns", () =>
  withAskDb(async (db) => {
    assert.deepEqual(await columnsOf(db, "ask.scouting_stats"), [
      "match_id",
      "player_name",
      "player_school",
      "opponent_name",
      "opponent_school",
      ...STAT_COLUMNS.map((column) => column.name),
    ]);
    const { rows: missing } = await db.query(
      `select attname::text as name from pg_attribute
        where attrelid = 'ask.scouting_stats'::regclass and attnum > 0
          and col_description(attrelid, attnum) is null`,
    );
    // Every column is commented by the migration itself: the stat columns
    // too, though this fixture's ask.match_stats does not exist to copy from.
    assert.deepEqual(missing, []);
  }));

test("a player in the program gets no row from ask.scouting_stats, and no scouting row from ask.matches", () =>
  withAskDb(async (db) => {
    // The demoted uploader created the film and is a player now; the rival's
    // owner names a program they do not belong to.
    for (const uid of [player, demoted, rivalOwner, stranger]) {
      assert.deepEqual(
        await scoutingStats(db, uid, program),
        [],
        `ask.scouting_stats as ${uid}`,
      );
      assert.deepEqual(
        await scoutingStats(db, uid, null),
        [],
        `ask.scouting_stats as ${uid}, personal scope`,
      );
      assert.ok(
        (await askMatches(db, uid, program)).every((row) => !row.scouting),
        `ask.matches as ${uid}`,
      );
    }
    // The player still reads the program's own match.
    assert.deepEqual(
      (await askMatches(db, player, program)).map((row) => row.match_id),
      [rows.teamMatch],
    );
    // Promoted, the same login reads the film.
    await db.query(
      "update program_members set role = 'staff' where user_id = $1",
      [player],
    );
    assert.equal((await scoutingStats(db, player, program)).length, 2);
  }));

test("both views read only through ask.my_matches()", () =>
  withAskDb(async (db) => {
    const { rows: defs } = await db.query(
      `select c.relname::text as name, pg_get_viewdef(c.oid, true) as def
         from pg_class c where c.oid in ('ask.matches'::regclass, 'ask.scouting_stats'::regclass)`,
    );
    for (const { name, def } of defs) {
      assert.match(def, /FROM ask\.my_matches\(\)/, name);
      // Every read of `matches` is joined to that set, never filtered some
      // other way.
      assert.match(def, /JOIN mine ON mine\.match_id = /, name);
    }
    assert.equal((await scoutingStats(db, owner, program)).length, 2);
    assert.equal((await askMatches(db, owner, program)).length, 2);

    // With the function returning nothing, neither view has a row for anyone,
    // while `ask.my_match_ids()` and `ask.my_stat_rows()` still return theirs.
    await db.exec(`
      create or replace function ask.my_matches() returns table(match_id uuid, me_is_player1 boolean)
        language sql stable security definer set search_path = ''
        as $$ select null::uuid, null::boolean where false $$;
    `);
    assert.equal(
      (await askSelect(db, owner, program, "select * from ask.my_stat_rows()"))
        .length,
      4,
    );
    assert.deepEqual(await scoutingStats(db, owner, program), []);
    assert.deepEqual(await askMatches(db, owner, program), []);
    assert.deepEqual(await scoutingStats(db, coach, null), []);
  }));

test("ask.scouting_stats is granted to exactly the roles ask.matches holds", () =>
  withAskDb(async (db) => {
    const { rows: grants } = await db.query(
      `select v, r, p, has_table_privilege(r, v, p) as allowed
         from unnest(array['ask.matches', 'ask.scouting_stats']) v,
              unnest(array['anon', 'authenticated', 'service_role', 'ask_reader']) r,
              unnest(array['select', 'insert', 'update', 'delete']) p
        order by v, r, p`,
    );
    assert.deepEqual(
      grants
        .filter((grant) => grant.allowed)
        .map((grant) => `${grant.v} → ${grant.r} ${grant.p}`),
      [
        "ask.matches → ask_reader select",
        "ask.scouting_stats → ask_reader select",
      ],
    );

    // Grantee for grantee, the two views hold the same list.
    const { rows: acl } = await db.query(
      `select c.relname::text as name,
              array_agg(coalesce(g.rolname::text, 'public') || ':' || a.privilege_type order by 1) as held
         from pg_class c
         cross join lateral aclexplode(c.relacl) a
         left join pg_roles g on g.oid = a.grantee
        where c.oid in ('ask.matches'::regclass, 'ask.scouting_stats'::regclass)
          and a.grantee <> c.relowner
        group by c.relname`,
    );
    assert.equal(acl.length, 2);
    assert.deepEqual(acl[0].held, ["ask_reader:SELECT"]);
    assert.deepEqual(acl[1].held, acl[0].held);

    // Like every ask view: it runs as its owner, and the reader holds nothing
    // on the tables underneath.
    const { rows: options } = await db.query(
      `select relname::text as name, reloptions from pg_class
        where oid in ('ask.matches'::regclass, 'ask.scouting_stats'::regclass) order by 1`,
    );
    assert.deepEqual(options, [
      { name: "matches", reloptions: null },
      { name: "scouting_stats", reloptions: null },
    ]);
    await assert.rejects(
      askSelect(db, owner, program, "select id from public.matches"),
      /permission denied/,
    );
  }));

test("the ask views migration runs twice without error", () =>
  withAskDb(async (db) => {
    await db.exec(await askViewsSql());
    assert.equal((await scoutingStats(db, owner, program)).length, 2);
    assert.deepEqual(await columnsOf(db, "ask.matches"), [
      ...ASK_MATCHES_BEFORE,
      "scouting",
    ]);
  }));

// ── Leaving and account deletion (20261129110000_scouting_leave_and_release) ─

const LEAVE_MIGRATION = "20261129110000_scouting_leave_and_release.sql";

const migrationText = (file) =>
  readFile(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );

// One function's `create or replace … $$;` out of the migration that last
// defined it, so the "before" below is the shipped body and not a paraphrase.
const functionFrom = async (file, name) => {
  const sql = await migrationText(file);
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `${name} not found in ${file}`);
  return sql.slice(start, sql.indexOf("\n$$;\n", start) + 5);
};

// A coach who also holds a roster profile: the one person both functions
// re-point matches for AND who may upload scouting film.
const coachPlayer = "00000000-0000-4000-8000-0000000000f1";
const coachProfile = "00000000-0000-4000-8000-0000000000f2";
const leaveRows = {
  // Scouting film they uploaded: both seats empty by the shape check.
  film: "00000000-0000-4000-8000-0000000000f3",
  // A self-upload with no player id at all: theirs, by the functions' rule.
  selfUpload: "00000000-0000-4000-8000-0000000000f4",
  // Seated under their login.
  seated: "00000000-0000-4000-8000-0000000000f5",
};

// What the two functions read and write beyond the base fixture, as the live
// catalog shapes each: the claim pair on `program_players`, a surrogate id on
// `program_members`, the three uploader tables and the audit log. Then both
// functions as their own migrations define them, with their grants. `fixed`
// runs this section's migration on top.
async function leaveFixture({ fixed }) {
  const db = await scoutedFixture();
  await db.exec(`
    alter table program_players add column claimed_at timestamptz, add column class_year text;
    alter table program_members add column id uuid not null default gen_random_uuid();
    alter table users add column class text;
    create table processing_jobs(id uuid primary key default gen_random_uuid(), match_id uuid references matches(id) on delete cascade, created_by uuid);
    create table match_files(id uuid primary key default gen_random_uuid(), match_id uuid references matches(id) on delete cascade, uploaded_by uuid);
    create table processing_usage(id uuid primary key default gen_random_uuid(), account_type text, account_id uuid, created_by uuid);
    create table program_audit_log(id uuid primary key default gen_random_uuid(), program_id uuid, actor_user_id uuid, action text, subject_id uuid, details jsonb);
  `);
  await db.exec(
    await functionFrom("20260913203845_leave_program.sql", "leave_program"),
  );
  await db.exec(
    await functionFrom(
      "20260901225216_account_deletion_retains_program_data.sql",
      "release_my_account_from_programs",
    ),
  );
  await db.exec(`
    revoke execute on function public.leave_program(uuid) from public, anon;
    grant execute on function public.leave_program(uuid) to authenticated;
    revoke execute on function public.release_my_account_from_programs() from public, anon;
    grant execute on function public.release_my_account_from_programs() to authenticated;

    insert into users(id, class) values ('${coachPlayer}', 'Senior');
    insert into program_members(program_id, user_id, role) values ('${program}', '${coachPlayer}', 'coach');
    insert into program_players(id, program_id, first_name, last_name, claimed_by_user_id, claimed_at)
      values ('${coachProfile}', '${program}', 'Coach', 'Player', '${coachPlayer}', now());

    insert into matches(id, player1_name, player2_name, date, scouting, program_id, created_by, scouted_player1_id, scouted_player2_id) values
      ('${leaveRows.film}', 'film', 'x', '2026-11-22', true, '${program}', '${coachPlayer}', '${scouted.sam}', '${scouted.tess}');
    insert into matches(id, player1_name, player2_name, date, program_id, created_by, player1_id) values
      ('${leaveRows.selfUpload}', 'selfUpload', 'x', '2026-11-22', '${program}', '${coachPlayer}', null),
      ('${leaveRows.seated}', 'seated', 'x', '2026-11-22', '${program}', '${coachPlayer}', '${coachPlayer}');
    insert into processing_jobs(match_id, created_by) values ('${leaveRows.film}', '${coachPlayer}');
    insert into match_files(match_id, uploaded_by) values ('${leaveRows.film}', '${coachPlayer}');
    insert into processing_usage(account_type, account_id, created_by) values ('program', '${program}', '${coachPlayer}');
  `);
  if (fixed) await db.exec(await migrationText(LEAVE_MIGRATION));
  return db;
}

async function withLeaveDb(options, run) {
  const db = await leaveFixture(options);
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

const leave = (db, uid) =>
  as(
    db,
    uid,
    async () =>
      (await db.query("select * from public.leave_program($1)", [program]))
        .rows,
  );

const release = (db, uid) =>
  as(
    db,
    uid,
    async () =>
      (
        await db.query(
          "select * from public.release_my_account_from_programs()",
        )
      ).rows,
  );

const leaveState = async (db) => {
  const { rows } = await db.query(
    `select player1_name as name, scouting, player1_id, player2_id, created_by, scouted_player1_id, scouted_player2_id
       from matches where id = any($1) order by player1_name`,
    [Object.values(leaveRows)],
  );
  const { rows: member } = await db.query(
    "select 1 from program_members where program_id = $1 and user_id = $2",
    [program, coachPlayer],
  );
  const { rows: claim } = await db.query(
    "select claimed_by_user_id, claimed_at from program_players where id = $1",
    [coachProfile],
  );
  return { rows, member: member.length === 1, claim: claim[0] };
};

// Untouched by a refused call, and what a fixed call starts from.
const LEAVE_BEFORE = [
  {
    name: "film",
    scouting: true,
    player1_id: null,
    player2_id: null,
    created_by: coachPlayer,
    scouted_player1_id: scouted.sam,
    scouted_player2_id: scouted.tess,
  },
  {
    name: "seated",
    scouting: false,
    player1_id: coachPlayer,
    player2_id: null,
    created_by: coachPlayer,
    scouted_player1_id: null,
    scouted_player2_id: null,
  },
  {
    name: "selfUpload",
    scouting: false,
    player1_id: null,
    player2_id: null,
    created_by: coachPlayer,
    scouted_player1_id: null,
    scouted_player2_id: null,
  },
];

// The film keeps its two scouted seats and gains no roster seat; the
// uploader goes, as on every other row. The two real self-uploads move to
// the profile.
const LEAVE_AFTER = [
  { ...LEAVE_BEFORE[0], created_by: null },
  { ...LEAVE_BEFORE[1], player1_id: coachProfile, created_by: null },
  { ...LEAVE_BEFORE[2], player1_id: coachProfile, created_by: null },
];

test("before the fix: one scouting upload stops its uploader leaving the program or deleting their account", () =>
  withLeaveDb({ fixed: false }, async (db) => {
    await assert.rejects(leave(db, coachPlayer), /matches_scouting_shape/);
    await assert.rejects(release(db, coachPlayer), /matches_scouting_shape/);
    // Nothing moved: each call failed whole.
    const state = await leaveState(db);
    assert.deepEqual(state.rows, LEAVE_BEFORE);
    assert.equal(state.member, true);
    assert.equal(state.claim.claimed_by_user_id, coachPlayer);

    // It is the film and nothing else: without it both calls go through.
    await db.query("delete from matches where id = $1", [leaveRows.film]);
    assert.equal((await leave(db, coachPlayer))[0].left_program, true);
  }));

test("leave_program leaves scouting film out of the re-point and still clears its uploader", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    assert.deepEqual(await leave(db, coachPlayer), [
      { left_program: true, profile_id: coachProfile, matches_repointed: 2 },
    ]);
    const state = await leaveState(db);
    assert.deepEqual(state.rows, LEAVE_AFTER);
    assert.equal(state.member, false);
    assert.deepEqual(state.claim, {
      claimed_by_user_id: null,
      claimed_at: null,
    });
    // The film's job and file lose their uploader with it; usage keeps its.
    const { rows } = await db.query(
      `select (select created_by from processing_jobs) as job,
              (select uploaded_by from match_files) as file,
              (select created_by from processing_usage) as usage`,
    );
    assert.deepEqual(rows[0], { job: null, file: null, usage: coachPlayer });
    const { rows: audit } = await db.query(
      "select action, subject_id, details from program_audit_log",
    );
    assert.deepEqual(audit, [
      {
        action: "member.left",
        subject_id: coachProfile,
        details: { role: "coach", matches_repointed: 2 },
      },
    ]);
    // Staff still read the film; the leaver, a stranger to it now, does not.
    assert.ok((await readable(db, owner)).includes("film"));
    assert.ok(!(await readable(db, coachPlayer)).includes("film"));
  }));

test("release_my_account_from_programs leaves scouting film out of the re-point too", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    assert.deepEqual(await release(db, coachPlayer), [
      // Three rows kept for the program, the film among them; two re-pointed.
      {
        program_id: program,
        profile_id: coachProfile,
        retained: 3,
        repointed: 2,
      },
    ]);
    const state = await leaveState(db);
    assert.deepEqual(state.rows, LEAVE_AFTER);
    assert.equal(state.member, false);
    assert.equal(state.claim.claimed_by_user_id, null);
    const { rows } = await db.query(
      `select (select created_by from processing_jobs) as job,
              (select uploaded_by from match_files) as file,
              (select created_by from processing_usage) as usage,
              (select class_year from program_players where id = $1) as class_year`,
      [coachProfile],
    );
    assert.deepEqual(rows[0], {
      job: null,
      file: null,
      usage: null,
      class_year: "Senior",
    });
    const { rows: audit } = await db.query(
      "select action, details from program_audit_log",
    );
    assert.deepEqual(audit, [
      {
        action: "member.account_deleted",
        details: {
          former_user_id: coachPlayer,
          role: "coach",
          matches_retained: 3,
          matches_repointed: 2,
        },
      },
    ]);
    // Idempotent, as it was: a second call finds nothing left to release.
    assert.deepEqual(await release(db, coachPlayer), []);
  }));

test("a member with no scouting film leaves exactly as before the fix", async () => {
  const outcome = async (fixed) => {
    const db = await leaveFixture({ fixed });
    try {
      await db.query("delete from matches where id = $1", [leaveRows.film]);
      const result = await leave(db, coachPlayer);
      return { result, state: await leaveState(db) };
    } finally {
      await db.close();
    }
  };
  assert.deepEqual(await outcome(true), await outcome(false));
});

test("staff with no roster profile leave with their scouting film in place, and owners are still refused", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    // `coach` uploaded 'homeFilm' and claims no profile.
    assert.deepEqual(await leave(db, coach), [
      { left_program: true, profile_id: null, matches_repointed: 0 },
    ]);
    const { rows } = await db.query(
      "select created_by, player1_id, scouted_player1_id from matches where player1_name = 'homeFilm'",
    );
    assert.deepEqual(rows, [
      { created_by: null, player1_id: null, scouted_player1_id: scouted.sam },
    ]);
    await assert.rejects(leave(db, owner), /transfer ownership/);
    await assert.rejects(release(db, owner), /transfer ownership/);
  }));

test("both functions keep their signatures, definer settings, comments and grants", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    const { rows } = await db.query(
      `select p.proname::text as name, p.prosecdef, p.proconfig,
              pg_get_function_result(p.oid) as result,
              obj_description(p.oid) as comment,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              p.proacl::text as acl
         from pg_proc p
        where p.proname in ('leave_program', 'release_my_account_from_programs')
        order by 1`,
    );
    assert.deepEqual(
      rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(
            ([key]) => key !== "comment" && key !== "acl",
          ),
        ),
      ),
      [
        {
          name: "leave_program",
          prosecdef: true,
          proconfig: ['search_path=""'],
          result:
            "TABLE(left_program boolean, profile_id uuid, matches_repointed integer)",
          anon: false,
          authenticated: true,
        },
        {
          name: "release_my_account_from_programs",
          prosecdef: true,
          proconfig: ['search_path=""'],
          result:
            "TABLE(program_id uuid, profile_id uuid, retained integer, repointed integer)",
          anon: false,
          authenticated: true,
        },
      ],
    );
    for (const row of rows) {
      assert.doesNotMatch(row.acl, /(^\{|,)=X/, row.name);
      assert.match(row.comment, /Refuses owners \(42501\)/, row.name);
      assert.match(row.comment, /Scouting film is never re-pointed/, row.name);
    }
  }));

test("the leave and release migration runs twice without error", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    await db.exec(await migrationText(LEAVE_MIGRATION));
    assert.equal((await leave(db, coachPlayer))[0].matches_repointed, 2);
  }));

// ── record_scouted_player: active programs only ────────────────────────────

const NOT_ACTIVE = "scouted players can only be recorded for an active program";

test("before the fix, a program that is not active could still record a scouted player", () =>
  withScoutedDb(async (db) => {
    await db.query("update programs set status = 'suspended' where id = $1", [
      program,
    ]);
    assert.ok(await record(db, coach, { first: "Any", last: "Body" }));
  }));

test("record_scouted_player refuses unless the program is active, by scouting_upload_refusal's status rule", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    const count = async () =>
      (
        await db.query(
          "select count(*)::int as n from scouted_players where program_id = $1",
          [program],
        )
      ).rows[0].n;
    const before = await count();
    for (const status of ["claim_pending", "suspended", "unclaimed"]) {
      await db.query("update programs set status = $1 where id = $2", [
        status,
        program,
      ]);
      // The upload rule refuses the same program, for the same reason.
      assert.notEqual(await refusal(db, program, coach), null, status);
      for (const uid of [owner, coach, staff])
        await refusedLineup(
          record(db, uid, { first: "New", last: "Player" }),
          NOT_ACTIVE,
        );
      // An existing row is not handed back either: no id leaves the function.
      await refusedLineup(
        record(db, coach, {
          first: "Sam",
          last: "Seatone",
          schoolProgram: unclaimed,
        }),
        NOT_ACTIVE,
      );
    }
    assert.equal(await count(), before);

    // Who is asking is still decided first: a player is told "not yours",
    // whatever the status.
    await refusedLineup(
      record(db, player, { first: "New", last: "Player" }),
      NOT_YOUR_PROGRAM,
    );

    await db.query("update programs set status = 'active' where id = $1", [
      program,
    ]);
    assert.equal(await refusal(db, program, coach), null);
    assert.equal(
      await record(db, coach, {
        first: "Sam",
        last: "Seatone",
        schoolProgram: unclaimed,
      }),
      scouted.sam,
    );
    assert.ok(await record(db, coach, { first: "New", last: "Player" }));
    assert.equal(await count(), before + 1);

    // Still open to authenticated alone.
    const { rows } = await db.query(
      `select r, has_function_privilege(r, 'public.record_scouted_player(uuid, text, text, uuid, text, text, text)', 'execute') as allowed
         from unnest(array['anon', 'authenticated', 'service_role']) r order by 1`,
    );
    assert.deepEqual(rows, [
      { r: "anon", allowed: false },
      { r: "authenticated", allowed: true },
      { r: "service_role", allowed: false },
    ]);
  }));

// ── A renamed seat lets go of its scouted player ───────────────────────────

test("renaming a scouting seat clears that seat's id, for every writer, and a respelling keeps it", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    const film = (
      await db.query(
        "select id, player1_name as one, player2_name as two, scouted_player1_id as s1, scouted_player2_id as s2 from matches where scouting and scouted_player1_id is not null and scouted_player2_id is not null limit 1",
      )
    ).rows[0];
    const seats = async () =>
      (
        await db.query(
          "select scouted_player1_id as s1, scouted_player2_id as s2 from matches where id = $1",
          [film.id],
        )
      ).rows[0];
    const set = (sql, ...args) =>
      db.query(`update matches set ${sql} where id = $1`, [film.id, ...args]);

    await set("player1_name = $2", `  ${film.one.toUpperCase()} `);
    await set("player1_name = $2", `\u00a0${film.one}\t`);
    assert.deepEqual(await seats(), { s1: film.s1, s2: film.s2 });
    // Seat two only.
    await set("player2_name = $2", "Somebody Else");
    assert.deepEqual(await seats(), { s1: film.s1, s2: null });
    // The id in the same write is believed.
    await set("player2_name = $2, scouted_player2_id = $3", film.two, film.s2);
    assert.deepEqual(await seats(), { s1: film.s1, s2: film.s2 });
    await set("player1_name = $2", "Another Name");
    assert.deepEqual(await seats(), { s1: null, s2: film.s2 });
    // A column that is not a name leaves both alone.
    await set("date = '2026-11-22'");
    assert.deepEqual(await seats(), { s1: null, s2: film.s2 });

    const { rows } = await db.query(
      "select has_function_privilege(r, 'public.matches_release_renamed_scouted_seat()', 'execute') as ok from unnest(array['anon','authenticated']) r",
    );
    assert.deepEqual(rows, [{ ok: false }, { ok: false }]);
  }));

// ── So does a seat moved to another school (20261129120000) ────────────────

test("moving a scouting seat to another school clears that seat's id; a re-send or a cleared school keeps it", () =>
  withLeaveDb({ fixed: true }, async (db) => {
    await db.exec(
      await readFile(
        new URL(
          "../../supabase/migrations/20261129120000_scouting_school_release.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const film = (
      await db.query(
        "select id, player2_name as two, scouted_player1_id as s1, scouted_player2_id as s2 from matches where scouting and scouted_player1_id is not null and scouted_player2_id is not null limit 1",
      )
    ).rows[0];
    const seats = async () =>
      (
        await db.query(
          "select scouted_player1_id as s1, scouted_player2_id as s2 from matches where id = $1",
          [film.id],
        )
      ).rows[0];
    const set = (sql, ...args) =>
      db.query(`update matches set ${sql} where id = $1`, [film.id, ...args]);

    // Start from a typed school, the id set in the same write.
    await set(
      "opponent_program_id = null, opponent_school = 'Meridian State', scouted_player2_id = $2",
      film.s2,
    );
    await set("scouted_player2_id = $2", film.s2);
    // Case and spacing are a respelling.
    await set("opponent_school = ' meridian  STATE '");
    assert.deepEqual(await seats(), { s1: film.s1, s2: film.s2 });
    // Cleared: what deleting the program does too.
    await set("opponent_school = null");
    assert.deepEqual(await seats(), { s1: film.s1, s2: film.s2 });
    // Moved: seat two only.
    await set("opponent_school = 'Fairfield'");
    assert.deepEqual(await seats(), { s1: film.s1, s2: null });
    // A rename still releases, and a date never does.
    await set("scouted_player2_id = $2", film.s2);
    await set("date = '2026-11-22'");
    assert.deepEqual(await seats(), { s1: film.s1, s2: film.s2 });
    await set("player2_name = 'Somebody Else'");
    assert.deepEqual(await seats(), { s1: film.s1, s2: null });
  }));

// ── Held matches in Ask (20261216140000_ask_held_matches) ──────────────────

// The table the hold lives in, then the migration that makes Ask read it.
const PLAYER_SETTINGS_MIGRATION = "20261216120000_match_player_settings.sql";
const ASK_HELD_MIGRATION = "20261216140000_ask_held_matches.sql";

const heldMigrationText = (file) =>
  readFile(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );

// The three places the hold must leave alone, as the catalog prints them.
const readRuleText = async (db) =>
  (
    await db.query(
      `select pg_get_functiondef('public.can_read_match(public.matches)'::regprocedure) as text
       union all
       select pg_get_functiondef('public.visible_match_ids()'::regprocedure)
       union all
       select policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '')
         from (select * from pg_policies where tablename = 'matches' order by policyname) p`,
    )
  ).rows.map((row) => row.text);

const hold = (db, matchId, held = true) =>
  db.query(
    `insert into match_player_settings(match_id, held_from_players) values ($1, $2)
       on conflict (match_id) do update set held_from_players = excluded.held_from_players`,
    [matchId, held],
  );

async function withHeldDb(run) {
  const db = await accessFixture();
  try {
    await db.exec(await heldMigrationText(PLAYER_SETTINGS_MIGRATION));
    const before = await readRuleText(db);
    await db.exec(await heldMigrationText(ASK_HELD_MIGRATION));
    await run(db, before);
  } finally {
    await db.close();
  }
}

const askFns = ["my_matches", "my_match_ids"];

test("with no match held, Ask returns what it did before the hold existed", () =>
  withHeldDb(async (db) => {
    // The assertions of "Ask returns no scouting row to a player", on the
    // new bodies: the scouting branch still agrees with the read rule.
    for (const fn of askFns) {
      for (const uid of [player, demoted])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["teamMatch"],
          fn,
        );
      assert.deepEqual(await askRows(db, rivalOwner, program, fn), [], fn);
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["scouting", "teamMatch"],
          `${fn} as staff ${uid}`,
        );
      assert.deepEqual(await askRows(db, coach, null, fn), [
        "personalScouting",
      ]);
      assert.deepEqual(await askRows(db, player, null, fn), [], fn);
    }
    // A settings row that does not hold the match changes nothing.
    await hold(db, rows.teamMatch, false);
    for (const fn of askFns)
      assert.deepEqual(
        await askRows(db, player, program, fn),
        ["teamMatch"],
        fn,
      );
  }));

test("a held match is absent from Ask for a player and present for staff", () =>
  withHeldDb(async (db) => {
    await hold(db, rows.teamMatch);
    for (const fn of askFns) {
      for (const uid of [player, demoted])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          [],
          `${fn} as player ${uid}`,
        );
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["scouting", "teamMatch"],
          `${fn} as staff ${uid}`,
        );
      // Not a member: nothing, as before.
      assert.deepEqual(await askRows(db, rivalOwner, program, fn), [], fn);
    }
    // No side-turned view reads it for the player either.
    assert.deepEqual(await sideTurned(db, player, program), []);

    // Releasing the hold gives it back.
    await hold(db, rows.teamMatch, false);
    for (const fn of askFns)
      assert.deepEqual(
        await askRows(db, player, program, fn),
        ["teamMatch"],
        fn,
      );
  }));

test("the hold covers the player who played or uploaded the match", () =>
  withHeldDb(async (db) => {
    // The player's own login in seat one, and the match their upload.
    await db.query(
      "update matches set player1_id = $1, created_by = $1 where id = $2",
      [player, rows.teamMatch],
    );
    assert.deepEqual(await sideTurned(db, player, program), [
      ["teamMatch", true],
    ]);
    await hold(db, rows.teamMatch);
    for (const fn of askFns)
      assert.deepEqual(await askRows(db, player, program, fn), [], fn);
    assert.deepEqual(await sideTurned(db, player, program), []);
    // A team match is never in the personal scope, held or not.
    for (const fn of askFns)
      assert.deepEqual(await askRows(db, player, null, fn), [], fn);
  }));

test("the hold reads the viewer's role in the match's own program", () =>
  withHeldDb(async (db) => {
    const rivalMatch = "00000000-0000-4000-8000-0000000000b7";
    const names = { ...nameOf, [rivalMatch]: "rivalMatch" };
    const ask = (uid, scope, fn) =>
      asAsk(db, uid, scope, async () =>
        (await db.query(`select * from ask.${fn}() as t(match_id)`)).rows
          .map((row) => names[row.match_id])
          .sort(),
      );
    await db.exec(`
      insert into matches(id, player1_name, player2_name, date, program_id)
        values ('${rivalMatch}', 'rivalMatch', 'x', '2026-11-20', '${rival}');
      -- Each is staff of one program and a player in the other.
      insert into program_members(program_id, user_id, role) values
        ('${program}', '${rivalOwner}', 'player'),
        ('${rival}', '${coach}', 'player');
    `);
    await hold(db, rows.teamMatch);
    await hold(db, rivalMatch);
    for (const fn of askFns) {
      // Staff of the rival, a player here: held here, not there.
      assert.deepEqual(await ask(rivalOwner, program, fn), [], fn);
      assert.deepEqual(await ask(rivalOwner, rival, fn), ["rivalMatch"], fn);
      // Staff here, a player at the rival: the other way round.
      assert.deepEqual(
        await ask(coach, program, fn),
        ["scouting", "teamMatch"],
        fn,
      );
      assert.deepEqual(await ask(coach, rival, fn), [], fn);
    }
  }));

test("the personal scope ignores a hold", () =>
  withHeldDb(async (db) => {
    // set_match_player_settings refuses a personal match, so only a row left
    // behind (the program deleted, a service-role write) can say this.
    await hold(db, rows.createdByFormer);
    await hold(db, rows.personalScouting);
    for (const fn of askFns) {
      assert.deepEqual(await askRows(db, former, null, fn), [
        "createdByFormer",
      ]);
      assert.deepEqual(await askRows(db, coach, null, fn), [
        "personalScouting",
      ]);
    }
    assert.deepEqual(await sideTurned(db, former, null), [
      ["createdByFormer", true],
    ]);
  }));

test("a signed-out Ask session still gets nothing, with a match held or not", () =>
  withHeldDb(async (db) => {
    await hold(db, rows.teamMatch);
    await db.exec(
      `set role ask_reader; select set_config('ask.viewer', '', false), set_config('ask.program_id', '${program}', false);`,
    );
    try {
      for (const fn of askFns)
        assert.deepEqual(
          (await db.query(`select * from ask.${fn}()`)).rows,
          [],
          fn,
        );
    } finally {
      await db.exec(
        "reset role; select set_config('ask.program_id', '', false);",
      );
    }
  }));

test("the hold migration leaves can_read_match, visible_match_ids and the matches policies as they were", () =>
  withHeldDb(async (db, before) => {
    assert.ok(before.length > 2);
    assert.deepEqual(await readRuleText(db), before);
    // And a held match is still readable by the player through row security:
    // the hold is applied by the app's loaders and by Ask, not by the policy.
    await hold(db, rows.teamMatch);
    assert.ok((await readable(db, player)).includes("teamMatch"));
    assert.deepEqual(
      await as(db, player, async () =>
        (await db.query("select visible_match_ids() as id")).rows.map(
          (row) => nameOf[row.id],
        ),
      ),
      ["teamMatch"],
    );
  }));

test("the two Ask functions keep their scouting branch, signature, settings and grants", async () => {
  const sql = await heldMigrationText(ASK_HELD_MIGRATION);
  assert.doesNotMatch(sql, /^\s*drop\s/im);

  // Each body is the earlier migration's body with one conjunct added after
  // the scope CASE: cut that conjunct out and the text is the old text.
  const bodyOf = (text, fn) => {
    // The statement itself: the header comment names it too.
    const start = text.indexOf(`\ncreate or replace function ask.${fn}()\n`);
    assert.notEqual(start, -1, fn);
    const open = text.indexOf("as $$", start) + "as $$".length;
    return text.slice(open, text.indexOf("$$;", open));
  };
  const withoutHold = (body) => {
    const cut = body.replace(
      /( *)end\n(?: {5}--[^\n]*\n)+ {5}and not exists \(\n[\s\S]*\n {5}\);\n$/,
      "$1end;\n",
    );
    assert.notEqual(cut, body, "the hold conjunct was not found");
    return cut;
  };
  assert.equal(
    withoutHold(bodyOf(sql, "my_matches")),
    bodyOf(
      await heldMigrationText("20261128120000_scouting_review_fixes.sql"),
      "my_matches",
    ),
  );
  assert.equal(
    withoutHold(bodyOf(sql, "my_match_ids")),
    bodyOf(
      await heldMigrationText("20261125190000_scouting_access.sql"),
      "my_match_ids",
    ),
  );

  await withHeldDb(async (db) => {
    const { rows: fns } = await db.query(
      `select p.oid::regprocedure::text as fn, p.prosecdef, p.provolatile, p.proconfig,
              pg_get_function_result(p.oid) as returns
         from pg_proc p
        where p.oid in ('ask.my_matches()'::regprocedure, 'ask.my_match_ids()'::regprocedure)
        order by 1`,
    );
    assert.deepEqual(fns, [
      {
        fn: "ask.my_match_ids()",
        prosecdef: true,
        provolatile: "s",
        proconfig: ['search_path=""'],
        returns: "SETOF uuid",
      },
      {
        fn: "ask.my_matches()",
        prosecdef: true,
        provolatile: "s",
        proconfig: ['search_path=""'],
        returns: "TABLE(match_id uuid, me_is_player1 boolean)",
      },
    ]);
    const { rows: grants } = await db.query(
      `select f, r
         from unnest(array['ask.my_matches()', 'ask.my_match_ids()']) f,
              unnest(array['public', 'anon', 'authenticated', 'service_role', 'ask_reader']) r
        where has_function_privilege(r, f, 'execute')
        order by f, r`,
    );
    assert.deepEqual(
      grants.map((grant) => `${grant.f} → ${grant.r}`),
      ["ask.my_match_ids() → ask_reader", "ask.my_matches() → ask_reader"],
    );
    // One-shot or not, it replaces and restates, so a second run is safe.
    await db.exec(sql);
  });
});

// ── "Own matches" scope in Ask (20261217090000_ask_own_scope) ──────────────

const ASK_OWN_SCOPE_MIGRATION = "20261217090000_ask_own_scope.sql";

async function withScopeDb(run) {
  const db = await accessFixture();
  try {
    // The settings migration adds programs.players_match_scope too.
    await db.exec(await heldMigrationText(PLAYER_SETTINGS_MIGRATION));
    await db.exec(await heldMigrationText(ASK_HELD_MIGRATION));
    await db.exec(await heldMigrationText(ASK_OWN_SCOPE_MIGRATION));
    await run(db);
  } finally {
    await db.close();
  }
}

const setMatchScope = (db, scope) =>
  db.query("update programs set players_match_scope = $1 where id = $2", [
    scope,
    program,
  ]);

const seatTeamMatch = (db, { p1 = null, p2 = null, by = null } = {}) =>
  db.query(
    "update matches set player1_id = $1, player2_id = $2, created_by = $3 where id = $4",
    [p1, p2, by, rows.teamMatch],
  );

test("scope 'all' leaves Ask as the hold left it", () =>
  withScopeDb(async (db) => {
    for (const fn of askFns) {
      for (const uid of [player, demoted])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["teamMatch"],
          fn,
        );
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["scouting", "teamMatch"],
          fn,
        );
    }
  }));

test("scope 'own': a player gets only the matches they played in, staff get all", () =>
  withScopeDb(async (db) => {
    await setMatchScope(db, "own");
    // Nobody seated, nobody uploaded: no player played it.
    for (const fn of askFns) {
      for (const uid of [player, demoted])
        assert.deepEqual(await askRows(db, uid, program, fn), [], fn);
      for (const uid of [owner, coach, staff])
        assert.deepEqual(
          await askRows(db, uid, program, fn),
          ["scouting", "teamMatch"],
          `${fn} as staff ${uid}`,
        );
    }

    // Seated by their login: theirs, and only theirs.
    await seatTeamMatch(db, { p1: player });
    for (const fn of askFns) {
      assert.deepEqual(await askRows(db, player, program, fn), ["teamMatch"]);
      assert.deepEqual(await askRows(db, demoted, program, fn), [], fn);
    }
    assert.deepEqual(await sideTurned(db, player, program), [
      ["teamMatch", true],
    ]);

    // Seat two counts the same.
    await seatTeamMatch(db, { p2: demoted });
    for (const fn of askFns)
      assert.deepEqual(await askRows(db, demoted, program, fn), ["teamMatch"]);

    // No seat set, and they uploaded it: the only evidence, so theirs.
    await seatTeamMatch(db, { by: player });
    for (const fn of askFns)
      assert.deepEqual(await askRows(db, player, program, fn), ["teamMatch"]);

    // Uploading a teammate's match does not make it theirs.
    await seatTeamMatch(db, { p1: demoted, by: player });
    for (const fn of askFns) {
      assert.deepEqual(await askRows(db, player, program, fn), [], fn);
      assert.deepEqual(await askRows(db, demoted, program, fn), ["teamMatch"]);
    }
  }));

test("scope 'own' never gives back a held match, the player's own included", () =>
  withScopeDb(async (db) => {
    await setMatchScope(db, "own");
    await seatTeamMatch(db, { p1: player, by: player });
    await hold(db, rows.teamMatch);
    for (const fn of askFns) {
      assert.deepEqual(await askRows(db, player, program, fn), [], fn);
      assert.deepEqual(
        await askRows(db, coach, program, fn),
        ["scouting", "teamMatch"],
        fn,
      );
    }
  }));

test("scope 'own' leaves the personal scope alone", () =>
  withScopeDb(async (db) => {
    await setMatchScope(db, "own");
    for (const fn of askFns) {
      assert.deepEqual(await askRows(db, former, null, fn), [
        "createdByFormer",
      ]);
      assert.deepEqual(await askRows(db, coach, null, fn), [
        "personalScouting",
      ]);
    }
  }));

// ── The hold in the read rule (20261217120000_hold_in_read_rules) ──────────

const HOLD_IN_READ_RULES_MIGRATION = "20261217120000_hold_in_read_rules.sql";

async function withReadHoldDb(run) {
  const db = await accessFixture();
  try {
    await db.exec(await heldMigrationText(PLAYER_SETTINGS_MIGRATION));
    await db.exec(await heldMigrationText(ASK_HELD_MIGRATION));
    await db.exec(await heldMigrationText(ASK_OWN_SCOPE_MIGRATION));
    await db.exec(await heldMigrationText(HOLD_IN_READ_RULES_MIGRATION));
    await run(db);
  } finally {
    await db.close();
  }
}

// The three statements of the read rule for one login: the policy (as
// `authenticated`), can_read_match() and visible_match_ids() (as the owner,
// past RLS, with the same login in the claim). Named by player1_name.
async function threeWays(db, uid) {
  const names = (result) => result.rows.map((row) => row.name).sort();
  const policy = await as(db, uid, async () =>
    names(await db.query("select player1_name as name from matches")),
  );
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false)`);
  try {
    const byFunction = names(
      await db.query(
        "select m.player1_name as name from matches m where public.can_read_match(m)",
      ),
    );
    const byVisible = names(
      await db.query(
        "select m.player1_name as name from matches m where m.id in (select public.visible_match_ids())",
      ),
    );
    return { policy, byFunction, byVisible };
  } finally {
    await db.exec("select set_config('request.jwt.claim.sub', '', false)");
  }
}

test("a held match is unreadable to the team's players and readable to its staff, in all three places", () =>
  withReadHoldDb(async (db) => {
    // The player plays in it and uploaded it, and a non-member holds seat two.
    await db.query(
      "update matches set player1_id = $1, created_by = $1, player2_id = $2 where id = $3",
      [player, stranger, rows.teamMatch],
    );
    const before = {};
    for (const uid of [owner, coach, staff, player, demoted, stranger])
      before[uid] = (await threeWays(db, uid)).policy;
    for (const uid of [player, demoted])
      assert.ok(before[uid].includes("teamMatch"), uid);

    await hold(db, rows.teamMatch);
    for (const [who, uid] of Object.entries({
      owner,
      coach,
      staff,
      player,
      demoted,
      stranger,
      rivalOwner,
      former,
    })) {
      const { policy, byFunction, byVisible } = await threeWays(db, uid);
      assert.deepEqual(policy, byFunction, `policy vs can_read_match, ${who}`);
      assert.deepEqual(byVisible, byFunction, `visible vs can_read, ${who}`);
      const kept = who === "player" || who === "demoted";
      assert.equal(
        policy.includes("teamMatch"),
        !kept && (before[uid] ?? policy).includes("teamMatch"),
        who,
      );
    }
    // Everything else a player read is unchanged.
    for (const uid of [player, demoted])
      assert.deepEqual(
        (await threeWays(db, uid)).policy,
        before[uid].filter((name) => name !== "teamMatch"),
      );

    // Releasing the hold gives it back.
    await hold(db, rows.teamMatch, false);
    for (const uid of [player, demoted])
      assert.deepEqual((await threeWays(db, uid)).policy, before[uid]);
  }));

test("a held match's points, shots and stats are unreadable to its players, and they cannot share it", () =>
  withReadHoldDb(async (db) => {
    await db.query(
      "update matches set player1_id = $1, created_by = $1 where id = $2",
      [player, rows.teamMatch],
    );
    await hold(db, rows.teamMatch);
    for (const table of ["points", "shots", "match_stats"]) {
      assert.ok(
        !(await matchIdsIn(db, player, table)).includes("teamMatch"),
        table,
      );
      assert.ok(
        (await matchIdsIn(db, coach, table)).includes("teamMatch"),
        table,
      );
    }
    assert.equal(await mayShare(db, player, rows.teamMatch), false);
    assert.equal(await mayShare(db, coach, rows.teamMatch), true);
  }));

test("the hold reads the viewer's role in the match's own program", () =>
  withReadHoldDb(async (db) => {
    const rivalMatch = "00000000-0000-4000-8000-0000000000b8";
    await db.exec(`
      insert into matches(id, player1_name, player2_name, date, program_id)
        values ('${rivalMatch}', 'rivalMatch', 'x', '2026-11-20', '${rival}');
      insert into program_members(program_id, user_id, role) values
        ('${program}', '${rivalOwner}', 'player'),
        ('${rival}', '${coach}', 'player');
    `);
    await hold(db, rows.teamMatch);
    await hold(db, rivalMatch);
    const rivalOwnerReads = (await threeWays(db, rivalOwner)).policy;
    assert.ok(!rivalOwnerReads.includes("teamMatch"));
    assert.ok(rivalOwnerReads.includes("rivalMatch"));
    const coachReads = (await threeWays(db, coach)).policy;
    assert.ok(coachReads.includes("teamMatch"));
    assert.ok(!coachReads.includes("rivalMatch"));
  }));

test("a hold row on a personal match changes nobody's read", () =>
  withReadHoldDb(async (db) => {
    const before = (await threeWays(db, former)).policy;
    await hold(db, rows.createdByFormer);
    assert.deepEqual((await threeWays(db, former)).policy, before);
    assert.ok(before.includes("createdByFormer"));
  }));

// ── The "own matches" scope in the read rule (20261217140000) ──────────────

const SCOPE_IN_READ_RULES_MIGRATION = "20261217140000_scope_in_read_rules.sql";

async function withScopeReadDb(run) {
  await withReadHoldDb(async (db) => {
    await db.exec(await heldMigrationText(SCOPE_IN_READ_RULES_MIGRATION));
    await run(db);
  });
}

const agreeFor = async (db, who, uid) => {
  const { policy, byFunction, byVisible } = await threeWays(db, uid);
  assert.deepEqual(policy, byFunction, `policy vs can_read_match, ${who}`);
  assert.deepEqual(byVisible, byFunction, `visible vs can_read, ${who}`);
  return policy;
};

test("scope 'all': the read rule is the hold's, unchanged", () =>
  withScopeReadDb(async (db) => {
    for (const uid of [player, demoted])
      assert.ok((await agreeFor(db, uid, uid)).includes("teamMatch"));
    await hold(db, rows.teamMatch);
    for (const uid of [player, demoted])
      assert.ok(!(await agreeFor(db, uid, uid)).includes("teamMatch"));
    assert.ok((await agreeFor(db, "coach", coach)).includes("teamMatch"));
    // The old set is gone; the rule reads the new one.
    const { rows: fns } = await db.query(
      "select proname from pg_proc where proname in ('held_from_me_ids', 'kept_from_me_ids') order by 1",
    );
    assert.deepEqual(
      fns.map((row) => row.proname),
      ["kept_from_me_ids"],
    );
  }));

test("scope 'own': a player reads only the matches they played in, in all three places", () =>
  withScopeReadDb(async (db) => {
    await setMatchScope(db, "own");
    const reads = async (uid) =>
      (await agreeFor(db, uid, uid)).includes("teamMatch");
    const staffRead = async () => {
      for (const [who, uid] of Object.entries({ owner, coach, staff }))
        assert.ok((await agreeFor(db, who, uid)).includes("teamMatch"), who);
    };

    // Nobody seated, nobody uploaded: no player played it.
    assert.equal(await reads(player), false);
    assert.equal(await reads(demoted), false);
    await staffRead();
    // Not a member: as before (a seat or the creator arm still decides).
    await seatTeamMatch(db, { p2: stranger });
    assert.equal(await reads(stranger), true);

    // Seated by their login.
    await seatTeamMatch(db, { p1: player });
    assert.equal(await reads(player), true);
    assert.equal(await reads(demoted), false);
    // Their points, shots and stats follow.
    for (const table of ["points", "shots", "match_stats"]) {
      assert.ok((await matchIdsIn(db, player, table)).includes("teamMatch"));
      assert.ok(!(await matchIdsIn(db, demoted, table)).includes("teamMatch"));
    }

    // Unseated and uploaded by them: theirs.
    await seatTeamMatch(db, { by: player });
    assert.equal(await reads(player), true);

    // Uploading a teammate's match does not make it theirs.
    await seatTeamMatch(db, { p1: demoted, by: player });
    assert.equal(await reads(player), false);
    assert.equal(await reads(demoted), true);
    assert.equal(await mayShare(db, player, rows.teamMatch), false);
    await staffRead();

    // A hold still wins over playing in it.
    await hold(db, rows.teamMatch);
    assert.equal(await reads(demoted), false);
    await staffRead();
  }));

test("scope 'own' leaves personal matches and other teams alone", () =>
  withScopeReadDb(async (db) => {
    const before = {
      former: await agreeFor(db, "former", former),
      rivalOwner: await agreeFor(db, "rivalOwner", rivalOwner),
    };
    await setMatchScope(db, "own");
    assert.deepEqual(await agreeFor(db, "former", former), before.former);
    assert.deepEqual(
      await agreeFor(db, "rivalOwner", rivalOwner),
      before.rivalOwner,
    );
  }));

// ── The "own matches" setting removed (20261217160000) ─────────────────────

const REMOVE_MATCH_SCOPE_MIGRATION = "20261217160000_remove_match_scope.sql";

async function withScopeRemovedDb(run) {
  await withScopeReadDb(async (db) => {
    await db.exec(await heldMigrationText(REMOVE_MATCH_SCOPE_MIGRATION));
    await run(db);
  });
}

test("the setting is gone: no column, no setter, and the kept set is the hold alone", () =>
  withScopeRemovedDb(async (db) => {
    const { rows: columns } = await db.query(
      "select 1 from information_schema.columns where table_name = 'programs' and column_name = 'players_match_scope'",
    );
    assert.deepEqual(columns, []);
    const { rows: fns } = await db.query(
      "select proname from pg_proc where proname in ('set_program_players_match_scope', 'kept_from_me_ids', 'held_from_me_ids') order by 1",
    );
    assert.deepEqual(
      fns.map((row) => row.proname),
      ["kept_from_me_ids"],
    );
  }));

test("with the setting gone, a player reads teammates' matches and their uploads for teammates", () =>
  withScopeRemovedDb(async (db) => {
    // A teammate's seat, uploaded by the player: the case that broke 'own'.
    await seatTeamMatch(db, { p1: demoted, by: player });
    for (const uid of [player, demoted])
      assert.ok((await agreeFor(db, uid, uid)).includes("teamMatch"), uid);
    for (const fn of askFns)
      for (const uid of [player, demoted])
        assert.deepEqual(await askRows(db, uid, program, fn), ["teamMatch"]);
    // The hold still keeps it from every player, in all three places and Ask.
    await hold(db, rows.teamMatch);
    for (const uid of [player, demoted]) {
      assert.ok(!(await agreeFor(db, uid, uid)).includes("teamMatch"), uid);
      for (const fn of askFns)
        assert.deepEqual(await askRows(db, uid, program, fn), []);
    }
    assert.ok((await agreeFor(db, "coach", coach)).includes("teamMatch"));
  }));

// ── pooled_results leaves out a held match (20261217160100) ────────────────

const POOLED_SKIP_HELD_MIGRATION =
  "20261217160100_pooled_results_skip_held.sql";

test("the results pool leaves out a held match, and keeps every other", () =>
  withScopeRemovedDb(async (db) => {
    // The columns the pool reads that this fixture does not carry.
    await db.exec(`
      alter table programs add column if not exists roster_public boolean not null default true;
      alter table matches add column if not exists private boolean;
      alter table matches add column if not exists round text;
      alter table matches add column if not exists score jsonb;
      alter table matches add column if not exists source_provider text;
    `);
    await db.exec(await heldMigrationText(POOLED_SKIP_HELD_MIGRATION));
    const entry = "00000000-0000-4000-8000-0000000000e1";
    const other = "00000000-0000-4000-8000-0000000000b9";
    await db.exec(`
      insert into program_event_entries(id, program_id) values ('${entry}', '${program}');
      update matches set event_entry_id = '${entry}' where id = '${rows.teamMatch}';
      insert into matches(id, player1_name, player2_name, date, program_id, event_entry_id)
        values ('${other}', 'other', 'x', '2026-11-21', '${program}', '${entry}');
    `);
    const pooled = async () =>
      (
        await db.query(
          "select match_date from public.pooled_results($1) order by match_date",
          [[entry]],
        )
      ).rows.length;
    assert.equal(await pooled(), 2);
    await hold(db, rows.teamMatch);
    assert.equal(await pooled(), 1);
    await hold(db, rows.teamMatch, false);
    assert.equal(await pooled(), 2);
  }));
