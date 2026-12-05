-- Reading and ranking a scouted player.
--
-- A scouted player is a `program_players` row under the player's OWN program,
-- written by `contribute_opponent_player()` with `contributed_by_program_id`
-- set to the program that scouted them. `program_players` RLS is "members of
-- the row's program", so the staff who contributed the row cannot read it
-- back. These two functions are the way in, and the only one: the table's
-- policies are untouched.
--
--   scouted_player(id)             the registry row and its school, to a
--                                  caller who can read at least one scouting
--                                  match that seats the player. No row
--                                  otherwise, which is also what an unknown
--                                  id returns.
--   set_scouted_lineup(id, spot)   sets `lineup_spot`, for owner, coach or
--                                  staff of the contributing program.
--
-- "Seats" means `scouted_player1_id` (seat one) or `opponent_player_id` (seat
-- two) of a match with `scouting` set. An ordinary match that names the player
-- as its opponent does not open the profile: that would hand a roster's
-- players the registry row through their own team matches.
--
-- Both are open to `authenticated` only. They answer from `auth.uid()`, so the
-- service role would get nothing from them anyway.

-- ── Read ───────────────────────────────────────────────────────────────────

-- SECURITY DEFINER because it reads `program_players` and `programs` rows the
-- caller's own program does not own. The visibility test is `can_read_match`,
-- the same rule the `matches` SELECT policy runs, evaluated for the caller:
-- `auth.uid()` reads the request's JWT, not the function's owner.
--
-- `can_set_lineup` is `set_scouted_lineup`'s rule, so the profile can show or
-- hide its Lineup control without a second round trip. The caller cannot work
-- it out alone: `contributed_by_program_id` is not returned, and the match the
-- caller reads the player through may belong to a different program than the
-- one that contributed the row.
create or replace function public.scouted_player(p_player_id uuid)
returns table (
  id uuid,
  first_name text,
  last_name text,
  hand text,
  backhand text,
  lineup_spot integer,
  updated_at timestamptz,
  program_id uuid,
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
    pp.id,
    pp.first_name,
    pp.last_name,
    pp.hand,
    pp.backhand,
    pp.lineup_spot,
    pp.updated_at,
    pp.program_id,
    p.school_name,
    p.school_abbrev,
    p.conference,
    p.crest_path,
    pp.contributed_by_program_id is not null
      and pp.merged_into_id is null
      and pp.archived_at is null
      and public.is_program_staff(pp.contributed_by_program_id)
      and not exists (
        select 1 from public.program_members pm
         where pm.program_id = pp.program_id
      )
  from public.program_players pp
  join public.programs p on p.id = pp.program_id
  where pp.id = p_player_id
    and (select auth.uid()) is not null
    and exists (
      select 1
        from public.matches m
       where m.scouting
         and (
           m.scouted_player1_id = pp.id
           or m.opponent_player_id = pp.id
         )
         and public.can_read_match(m)
    );
$$;

comment on function public.scouted_player(uuid) is
  'A scouted player''s registry row (program_players) with its school, returned only to a caller who can read (can_read_match) at least one scouting match seating the player in scouted_player1_id or opponent_player_id. No row otherwise. can_set_lineup is set_scouted_lineup''s rule for the caller.';

revoke all on function public.scouted_player(uuid)
  from public, anon, service_role;
grant execute on function public.scouted_player(uuid) to authenticated;

-- ── Lineup ─────────────────────────────────────────────────────────────────

-- The row belongs to another program, so the rule is narrow on purpose: only
-- the program that contributed it may rank it, only its owner, coach or staff
-- (the people who may read its scouting film), and only while the player's
-- own program has no members. Once that school runs its own roster the lineup
-- is theirs, the same line `contribute_opponent_player()` draws.
--
-- One refusal covers "no such player", "not yours" and "not staff", so the
-- function does not tell a caller which ids exist. `updated_at` is the date
-- the profile prints beside Lineup, so it moves only when the spot does.
create or replace function public.set_scouted_lineup(
  p_player_id uuid,
  p_spot integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_program_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select pp.program_id
    into v_program_id
    from public.program_players pp
   where pp.id = p_player_id
     and pp.merged_into_id is null
     and pp.archived_at is null
     and pp.contributed_by_program_id is not null
     and public.is_program_staff(pp.contributed_by_program_id);
  if not found then
    raise exception 'not authorized to set this player''s lineup'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.program_members pm
     where pm.program_id = v_program_id
  ) then
    raise exception 'that program manages its own roster'
      using errcode = '42501';
  end if;

  if p_spot is not null and p_spot < 1 then
    raise exception 'a lineup spot starts at 1' using errcode = '22023';
  end if;

  update public.program_players
     set lineup_spot = p_spot,
         updated_at  = now()
   where id = p_player_id
     and lineup_spot is distinct from p_spot;
end;
$$;

comment on function public.set_scouted_lineup(uuid, integer) is
  'Sets a scouted player''s lineup_spot (NULL clears it). Only owner, coach or staff of the program that contributed the row (contributed_by_program_id), and only while the player''s own program has no members.';

revoke all on function public.set_scouted_lineup(uuid, integer)
  from public, anon, service_role;
grant execute on function public.set_scouted_lineup(uuid, integer)
  to authenticated;
