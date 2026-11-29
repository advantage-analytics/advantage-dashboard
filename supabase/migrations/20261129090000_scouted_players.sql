-- Scouted players: each team owns the players it scouts.
--
-- Until now a scouting seat resolved through `contribute_opponent_player()`
-- into the shared `program_players`, as a row under the OPPONENT's program.
-- That put one team's scouting notes (a lineup spot, a hand) on a row another
-- program owns, and it could not be written at all once that school ran its
-- own roster. A scouted player is now a row of the team that scouted them:
--
--   public.scouted_players   one row per scouting team per player. Readable
--                            by that team's owner, coach and staff and by
--                            nobody else: not its players, not another team
--                            scouting the same person, not the player's own
--                            school.
--
-- Played matches are untouched: `contribute_opponent_player()` and
-- `matches.opponent_player_id` mean exactly what they meant. Only scouting
-- rows change:
--
--   matches.scouted_player1_id   re-targeted from `program_players` to
--                                `scouted_players` (seat one).
--   matches.scouted_player2_id   new (seat two).
--   matches.opponent_player_id   NULL on every scouting row from here on
--                                (`matches_scouting_shape`).
--
-- A match may only seat scouted players of its own `program_id`. That holds
-- for every caller, the service role included: a composite foreign key
-- (`program_id`, seat id) checks every pair, and a trigger closes the one gap
-- a composite key leaves (a NULL `program_id`).
--
-- None of the scouting migrations (20261125180000 … 20261128120000) had been
-- applied anywhere when this was written, so no scouting row exists to carry
-- over. Three things here are replaced rather than added, because Postgres
-- has no in-place form for them: the seat-one foreign key, the shape check,
-- and `scouted_player()` (its return columns change). Each is guarded so the
-- file can run twice.

-- ── The table ──────────────────────────────────────────────────────────────

-- `name_key` and `school_key` are how "the same player" is asked: case and
-- inner whitespace are noise, as in `normalized_person_name()`. A directory
-- school (`school_program_id`) wins over a typed one, as on `matches`: the two
-- are either/or. `last_name` carries a single-token name ("Kim").
create table if not exists public.scouted_players (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs (id) on delete cascade,
  school_program_id uuid references public.programs (id) on delete set null,
  school text,
  first_name text,
  last_name text not null,
  hand text,
  backhand text,
  lineup_spot integer,
  lineup_as_of timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name_key text generated always as (
    lower(regexp_replace(btrim(coalesce(first_name, '') || ' ' || last_name), '\s+', ' ', 'g'))
  ) stored,
  school_key text generated always as (
    nullif(lower(regexp_replace(btrim(coalesce(school, '')), '\s+', ' ', 'g')), '')
  ) stored,
  constraint scouted_players_last_name_check check (btrim(last_name) <> ''),
  constraint scouted_players_first_name_check check (first_name is null or btrim(first_name) <> ''),
  constraint scouted_players_school_check check (
    (school is null or btrim(school) <> '')
    and (school_program_id is null or school is null)
  ),
  constraint scouted_players_not_own_school_check check (school_program_id is distinct from program_id),
  constraint scouted_players_hand_check check (hand in ('right', 'left')),
  constraint scouted_players_backhand_check check (backhand in ('one-handed', 'two-handed')),
  constraint scouted_players_lineup_spot_check check (lineup_spot is null or lineup_spot > 0),
  -- What the composite foreign keys on `matches` point at. Also the index
  -- behind `program_id`'s own foreign key.
  constraint scouted_players_program_id_id_key unique (program_id, id)
);

-- One row per team per player, as a guarantee and not only as what
-- `record_scouted_player()` happens to do: a team holds one row for a name at
-- a directory school, and one for a name at a typed school.
--
-- Two partial indexes, and deliberately none over the rows with no school.
-- `school_program_id` is `on delete set null`, so a school leaving the
-- directory turns its players into no-school rows; two same-named players of
-- two deleted schools would then collide under one full unique index (or
-- NULLS NOT DISTINCT) and the delete of the school would fail. A no-school
-- row is in neither index here (`school_program_id` and `school` are
-- either/or, and both are then NULL), so that delete cannot violate either.
-- No-school rows converge in the function, under its lock.
create unique index if not exists scouted_players_directory_school_name_key
  on public.scouted_players (program_id, school_program_id, name_key)
  where school_program_id is not null;

create unique index if not exists scouted_players_typed_school_name_key
  on public.scouted_players (program_id, school_key, name_key)
  where school_key is not null;

-- The convergence lookup in `record_scouted_player()` for a player with no
-- school, which neither index above holds: one team, one name.
create index if not exists scouted_players_program_name_idx
  on public.scouted_players (program_id, name_key);

-- The other two foreign keys, so deleting a program or a user does not scan.
create index if not exists scouted_players_school_program_idx
  on public.scouted_players (school_program_id)
  where school_program_id is not null;

create index if not exists scouted_players_created_by_idx
  on public.scouted_players (created_by)
  where created_by is not null;

comment on table public.scouted_players is
  'A player a team has scouted: one row per scouting team (program_id) per player. Owned by that team and read only by its owner, coach and staff. Written only through record_scouted_player() and set_scouted_lineup().';
comment on column public.scouted_players.program_id is
  'The team doing the scouting. Not the player''s school: that is school_program_id / school.';
comment on column public.scouted_players.school_program_id is
  'The player''s school when the directory holds it. Either/or with school.';
comment on column public.scouted_players.school is
  'The player''s school as typed, when the directory does not hold it.';
comment on column public.scouted_players.lineup_as_of is
  'When lineup_spot last changed: the date the profile prints beside Lineup.';

-- ── Who reads it ───────────────────────────────────────────────────────────

alter table public.scouted_players enable row level security;

-- Read only. Every write goes through the two functions below, so no role
-- holds INSERT, UPDATE or DELETE.
revoke all on table public.scouted_players from public, anon, authenticated, service_role;
grant select on table public.scouted_players to authenticated, service_role;

-- `is_program_staff(program_id)` written as a set, so membership is resolved
-- once per statement and not once per row: on `matches` the per-row helper
-- measured ~35x slower (20261128120000, section 4). The subquery reads
-- `program_members` as the caller, under that table's own policy ("Members
-- are visible to program staff": `user_id = auth.uid()` or staff of the
-- row's program). It asks only for the caller's own rows, which the first
-- arm always admits, so it neither recurses into this policy nor returns
-- fewer programs than `is_program_staff()` would. If the staff roles ever
-- change, they change here too.
do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.scouted_players'::regclass
      and polname = 'Program staff read their scouted players'
  ) then
    create policy "Program staff read their scouted players"
      on public.scouted_players
      for select
      to authenticated
      using (
        program_id in (
          select pm.program_id
            from public.program_members pm
           where pm.user_id = (select auth.uid())
             and pm.role in ('owner', 'coach', 'staff')
        )
      );
  end if;
end
$$;

-- ── matches: both seats point at it ────────────────────────────────────────

alter table public.matches
  add column if not exists scouted_player2_id uuid;

-- The old seat-one key pointed at `program_players`. Any id it held names a
-- row of the wrong table, so it is cleared in the same step the key goes.
-- This throws the link away on a branch where the earlier scouting migrations
-- were tried and scouting rows exist (none live: nothing was applied there);
-- the names and schools stay on the match. Guarded by the old key's own
-- existence, so a second run finds no old key and clears no new link.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'matches_scouted_player1_id_fkey'
      and conrelid = 'public.matches'::regclass
  ) then
    update public.matches
       set scouted_player1_id = null
     where scouted_player1_id is not null;
    alter table public.matches
      drop constraint matches_scouted_player1_id_fkey;
  end if;
end
$$;

-- Seat two's old home on a scouting row. Idempotent: the shape check below
-- keeps it NULL from here on.
update public.matches
   set opponent_player_id = null
 where scouting
   and opponent_player_id is not null;

-- `on delete set null (seat id)`: deleting a scouted player empties the seat
-- and leaves the match's `program_id` alone.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'matches_scouted_player1_fkey'
      and conrelid = 'public.matches'::regclass
  ) then
    alter table public.matches
      add constraint matches_scouted_player1_fkey
      foreign key (program_id, scouted_player1_id)
      references public.scouted_players (program_id, id)
      on delete set null (scouted_player1_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'matches_scouted_player2_fkey'
      and conrelid = 'public.matches'::regclass
  ) then
    alter table public.matches
      add constraint matches_scouted_player2_fkey
      foreign key (program_id, scouted_player2_id)
      references public.scouted_players (program_id, id)
      on delete set null (scouted_player2_id);
  end if;
end
$$;

-- `matches_scouted_player1_idx` (20261125180000) already covers seat one.
create index if not exists matches_scouted_player2_idx
  on public.matches (scouted_player2_id)
  where scouted_player2_id is not null;

-- The shape, with the two new lines: a scouting row carries no
-- `opponent_player_id`, and a row that is not scouting no seat-two id.
alter table public.matches
  drop constraint if exists matches_scouting_shape;
alter table public.matches
  add constraint matches_scouting_shape check (
    case
      when scouting then
        player1_id is null
        and player2_id is null
        and event_entry_id is null
        and opponent_player_id is null
      else
        scouted_player1_id is null
        and scouted_player2_id is null
        and player1_program_id is null
        and player1_school is null
    end
  );

comment on column public.matches.scouted_player1_id is
  'Scouting only: seat one''s row in scouted_players, of this match''s own program. NULL = name-only seat.';
comment on column public.matches.scouted_player2_id is
  'Scouting only: seat two''s row in scouted_players, of this match''s own program. NULL = name-only seat.';

-- A composite foreign key is not checked while one of its columns is NULL, so
-- a match with no program could name any team's scouted player. This trigger
-- is that case: refused on the way in, and cleared when a match loses its
-- program (`program_id` is `on delete set null`; the scouted players went
-- with the program). It also restates the pair rule in a sentence, ahead of
-- the key's own error. Every role: there is no client test here, and no
-- `auth.uid()` test either, because the rule binds the service role and the
-- table owner too. SECURITY DEFINER only so it can read `scouted_players`
-- past RLS; it is a trigger function, with EXECUTE revoked from every role.
create or replace function public.matches_scouted_players_same_program()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.scouted_player1_id is null and new.scouted_player2_id is null then
    return new;
  end if;

  if new.program_id is null then
    if tg_op = 'UPDATE' and old.program_id is not null then
      new.scouted_player1_id := null;
      new.scouted_player2_id := null;
      return new;
    end if;
    raise exception 'a match with no program cannot seat a scouted player'
      using errcode = '23503';
  end if;

  if exists (
    select 1
      from public.scouted_players sp
     where sp.id in (new.scouted_player1_id, new.scouted_player2_id)
       and sp.program_id <> new.program_id
  ) then
    raise exception 'a match can only seat scouted players of its own program'
      using errcode = '23503';
  end if;

  return new;
end;
$$;

revoke all on function public.matches_scouted_players_same_program()
  from public, anon, authenticated;

create or replace trigger matches_scouted_players_same_program
  before insert or update of program_id, scouted_player1_id, scouted_player2_id
  on public.matches
  for each row execute function public.matches_scouted_players_same_program();

-- ── Write: record a scouted player ─────────────────────────────────────────

-- Converges within the team: the same school (the same directory program, or
-- the same typed school, or none on both) and the same name, compared without
-- case or inner whitespace, is the same row. The advisory lock makes that
-- race-safe for every case, the no-school one included: two saves for one
-- team wait on each other, so the second finds the first's row. The two
-- partial unique indexes are the guarantee behind it where a school is
-- known; the insert still says `on conflict do nothing` and reads the row
-- back, so no path here surfaces a unique violation.
--
-- `hand` and `backhand` are filled only where the row has none: a later
-- upload does not overwrite what staff already recorded.
--
-- Not refused when the player's school runs its own roster. That rule guards
-- `program_players`, which this does not write.
create or replace function public.record_scouted_player(
  p_program_id uuid,
  p_first_name text,
  p_last_name text,
  p_school_program_id uuid default null,
  p_school text default null,
  p_hand text default null,
  p_backhand text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_first  text := nullif(regexp_replace(btrim(coalesce(p_first_name, '')), '\s+', ' ', 'g'), '');
  v_last   text := nullif(regexp_replace(btrim(coalesce(p_last_name, '')), '\s+', ' ', 'g'), '');
  v_school text := nullif(regexp_replace(btrim(coalesce(p_school, '')), '\s+', ' ', 'g'), '');
  v_hand   text := nullif(btrim(coalesce(p_hand, '')), '');
  v_back   text := nullif(btrim(coalesce(p_backhand, '')), '');
  v_id     uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_program_id is null or not public.is_program_staff(p_program_id) then
    raise exception 'not authorized to record scouted players for this program'
      using errcode = '42501';
  end if;

  if v_last is null then
    raise exception 'a scouted player needs a name' using errcode = '22023';
  end if;

  -- Our own players are roster rows, never scouted ones.
  if p_school_program_id = p_program_id then
    raise exception 'a program does not scout its own players'
      using errcode = '22023';
  end if;

  if v_hand is not null and v_hand not in ('right', 'left') then
    raise exception 'hand is right or left' using errcode = '22023';
  end if;
  if v_back is not null and v_back not in ('one-handed', 'two-handed') then
    raise exception 'backhand is one-handed or two-handed' using errcode = '22023';
  end if;

  -- A directory school wins and nulls the typed one.
  if p_school_program_id is not null then
    v_school := null;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('scouted_players:' || p_program_id::text, 0));

  select sp.id
    into v_id
    from public.scouted_players sp
   where sp.program_id = p_program_id
     and sp.name_key = lower(btrim(coalesce(v_first, '') || ' ' || v_last))
     and sp.school_program_id is not distinct from p_school_program_id
     and sp.school_key is not distinct from lower(v_school)
   order by sp.created_at, sp.id
   limit 1;

  if v_id is not null then
    update public.scouted_players sp
       set hand       = coalesce(sp.hand, v_hand),
           backhand   = coalesce(sp.backhand, v_back),
           updated_at = now()
     where sp.id = v_id
       and (
         (sp.hand is null and v_hand is not null)
         or (sp.backhand is null and v_back is not null)
       );
    return v_id;
  end if;

  insert into public.scouted_players
    (program_id, school_program_id, school, first_name, last_name, hand, backhand, created_by)
  values
    (p_program_id, p_school_program_id, v_school, v_first, v_last, v_hand, v_back, v_uid)
  on conflict do nothing
  returning id into v_id;

  -- Unreachable under the lock above; kept so a writer that ever bypasses it
  -- is answered with the row that won, never with an error.
  if v_id is null then
    select sp.id
      into v_id
      from public.scouted_players sp
     where sp.program_id = p_program_id
       and sp.name_key = lower(btrim(coalesce(v_first, '') || ' ' || v_last))
       and sp.school_program_id is not distinct from p_school_program_id
       and sp.school_key is not distinct from lower(v_school)
     order by sp.created_at, sp.id
     limit 1;
  end if;

  return v_id;
end;
$$;

comment on function public.record_scouted_player(uuid, text, text, uuid, text, text, text) is
  'Returns the id of p_program_id''s scouted_players row for this name at this school, creating it when there is none. Owner, coach or staff of p_program_id only. Converges on school plus name without case or inner whitespace; fills hand and backhand only where the row has none.';

revoke all on function public.record_scouted_player(uuid, text, text, uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.record_scouted_player(uuid, text, text, uuid, text, text, text)
  to authenticated;

-- ── Read: one scouted player and their school ──────────────────────────────

-- Dropped because the return columns change (`lineup_as_of` and
-- `school_program_id` are new, and `program_id` now names the scouting team),
-- which `create or replace` cannot do. Its grants are restated below.
drop function if exists public.scouted_player(uuid);

-- SECURITY DEFINER for the school's `programs` row alone: the player's own
-- row the caller could read through the table. The rule is the table's
-- policy, `is_program_staff(program_id)`, evaluated for the caller.
--
-- A directory school's four fields are returned only when the caller could
-- read that `programs` row themselves (20261128120000, section 3): a college,
-- or an organisation they own or belong to. A typed school is the team's own
-- note and is always returned, in `school_name`.
create function public.scouted_player(p_player_id uuid)
returns table (
  id uuid,
  first_name text,
  last_name text,
  hand text,
  backhand text,
  lineup_spot integer,
  lineup_as_of timestamptz,
  updated_at timestamptz,
  program_id uuid,
  school_program_id uuid,
  school_name text,
  school_abbrev text,
  conference text,
  crest_path text,
  can_set_lineup boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    sp.id,
    sp.first_name,
    sp.last_name,
    sp.hand,
    sp.backhand,
    sp.lineup_spot,
    sp.lineup_as_of,
    sp.updated_at,
    sp.program_id,
    sp.school_program_id,
    case
      when sp.school_program_id is null then sp.school
      when school.readable then p.school_name
    end,
    case when school.readable then p.school_abbrev end,
    case when school.readable then p.conference end,
    case when school.readable then p.crest_path end,
    true
  from public.scouted_players sp
  left join public.programs p on p.id = sp.school_program_id
  -- The programs SELECT policy ("college public, custom orgs member-only"),
  -- arm for arm, for the caller. This function runs as its owner, so the
  -- policy itself does not apply here.
  cross join lateral (
    select coalesce(
      p.org_type = 'college'
      or p.owner_user_id = (select auth.uid())
      or public.user_program_role(p.id) is not null,
      false
    ) as readable
  ) as school
  where sp.id = p_player_id
    and (select auth.uid()) is not null
    and public.is_program_staff(sp.program_id);
$$;

comment on function public.scouted_player(uuid) is
  'A scouted player (scouted_players) with their school, returned only to owner, coach or staff of the team that scouted them (program_id). No row otherwise. school_name is the directory program''s name or the school as typed; a directory school''s name, abbrev, conference and crest are null unless the caller could read the programs row: a college, or an organisation they own or belong to. can_set_lineup is set_scouted_lineup''s rule for the caller, which is the read rule.';

revoke all on function public.scouted_player(uuid)
  from public, anon, service_role;
grant execute on function public.scouted_player(uuid) to authenticated;

-- ── Write: the lineup spot ─────────────────────────────────────────────────

-- The row is the team's own, so the rule is the read rule: its owner, coach
-- or staff. One refusal covers "no such player" and "not yours", so the
-- function does not tell a caller which ids exist. `lineup_as_of` moves only
-- when the spot does.
create or replace function public.set_scouted_lineup(
  p_player_id uuid,
  p_spot integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1
      from public.scouted_players sp
     where sp.id = p_player_id
       and public.is_program_staff(sp.program_id)
  ) then
    raise exception 'not authorized to set this player''s lineup'
      using errcode = '42501';
  end if;

  if p_spot is not null and p_spot < 1 then
    raise exception 'a lineup spot starts at 1' using errcode = '22023';
  end if;

  update public.scouted_players
     set lineup_spot  = p_spot,
         lineup_as_of = now(),
         updated_at   = now()
   where id = p_player_id
     and lineup_spot is distinct from p_spot;
end;
$$;

comment on function public.set_scouted_lineup(uuid, integer) is
  'Sets a scouted player''s lineup_spot (NULL clears it) and stamps lineup_as_of, only when the spot changes. Owner, coach or staff of the team that scouted the player (scouted_players.program_id).';

revoke all on function public.set_scouted_lineup(uuid, integer)
  from public, anon, service_role;
grant execute on function public.set_scouted_lineup(uuid, integer)
  to authenticated;
