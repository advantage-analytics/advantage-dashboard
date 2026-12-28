-- Remove the "own matches" team setting; the hold stays.
--
-- `programs.players_match_scope` ('all' or 'own', 20261216120000) let a team
-- show its players only the matches they played in. It was moved into the
-- read rule (20261217140000) and Ask (20261217090000), which surfaced that a
-- player's upload for a teammate would vanish from them on an 'own' team.
-- Decided 2026-12-17: the setting goes. Players of a team read every match of
-- it, except a match staff hold from players (match_player_settings.
-- held_from_players), which stays in the read rule and Ask exactly as before.
-- No program had 'own' set when this was written.
--
-- What changes:
--   1. `public.kept_from_me_ids()` keeps only the hold. The matches SELECT
--      policy, visible_match_ids() and can_read_match() call it by name, so
--      they need no change.
--   2. `ask.my_matches()` and `ask.my_match_ids()` go back to their
--      20261216140000 bodies (the hold, no scope), restated here verbatim.
--   3. `public.set_program_players_match_scope(uuid, text)` is dropped.
--   4. `programs.players_match_scope` is dropped (its check constraint goes
--      with it). Audit rows it wrote stay as history.
--
-- Not additive: it drops a column and a function. Rollback: re-add the
-- column and its setter from 20261216120000 (section 2), then run
-- 20261217090000 and 20261217140000 again.

-- ── 1 · The kept set: the hold alone ───────────────────────────────────────

create or replace function public.kept_from_me_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.match_id
    from public.match_player_settings s
    join public.matches m on m.id = s.match_id
    join public.program_members pm
      on pm.program_id = m.program_id
     and pm.user_id = (select auth.uid())
     and pm.role = 'player'
   where s.held_from_players;
$$;

comment on function public.kept_from_me_ids() is
  'The matches held from players (match_player_settings.held_from_players) on teams where the signed-in viewer is a player. The read rule leaves them out: the matches SELECT policy, visible_match_ids() and can_read_match() each add id not in (select kept_from_me_ids()).';

revoke all on function public.kept_from_me_ids() from public, anon;
grant execute on function public.kept_from_me_ids()
  to authenticated, service_role;

-- ── 2 · Ask: back to the hold alone ────────────────────────────────────────

create or replace function ask.my_matches()
returns table(match_id uuid, me_is_player1 boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with viewer as materialized (
    -- The pinned viewer and the selected program, read once.
    select ask.viewer() as uid,
           ask.scope_program_id() as program_id,
           ask.viewer_is_member(ask.scope_program_id()) as is_member,
           -- Owner, coach or staff of the selected program: who may read its
           -- scouting film (public.can_read_match).
           exists (
             select 1 from public.program_members pm
              where pm.program_id = ask.scope_program_id()
                and pm.user_id = ask.viewer()
                and pm.role in ('owner', 'coach', 'staff')
           ) as is_staff
  ),
  seats as materialized (
    -- Personal scope: the viewer's login id and every roster profile it
    -- claimed (ask.viewer_player_ids()).
    select ask.viewer_player_ids() as id
  ),
  roster as materialized (
    -- Team scope: every id ask.on_roster(program, id) accepts, as one set.
    -- Arm 1: a live roster profile, by its id or the login that claimed it.
    select pp.id
      from public.program_players pp, viewer v
     where pp.program_id = v.program_id
       and pp.merged_into_id is null
       and pp.archived_at is null
    union
    select pp.claimed_by_user_id
      from public.program_players pp, viewer v
     where pp.program_id = v.program_id
       and pp.merged_into_id is null
       and pp.archived_at is null
       and pp.claimed_by_user_id is not null
    union
    -- Arms 2 and 3: a staff member's login; a player-role member's login
    -- only when no live profile is claimed by it.
    select pm.user_id
      from public.program_members pm, viewer v
     where pm.program_id = v.program_id
       and (
         pm.role <> 'player'
         or not exists (
           select 1 from public.program_players pp
            where pp.program_id = pm.program_id
              and pp.claimed_by_user_id = pm.user_id
              and pp.merged_into_id is null
         )
       )
  )
  select m.id as match_id,
         case
           -- Scouting film has no "me" in any scope: both seats are outside
           -- players. First, so no later arm can turn the row to the viewer.
           when m.scouting then null
           when v.program_id is null then
             -- ask.my_side(), personal arm.
             case
               when m.player1_id is not null
                and m.player1_id in (select id from seats) then true
               when m.player2_id is not null
                and m.player2_id in (select id from seats) then false
               when m.player1_id is null
                and m.player2_id is null
                and m.created_by = v.uid then true
               else null
             end
           else
             -- ask.my_side(), program arm.
             case
               when m.player1_id is not null
                and m.player1_id in (select id from roster) then true
               when m.player2_id is not null
                and m.player2_id in (select id from roster) then false
               when m.event_entry_id is not null then true
               else null
             end
         end as me_is_player1
    from public.matches m, viewer v
   where v.uid is not null
     and case
           -- ask.my_match_ids(), both arms.
           when v.program_id is null then
             m.created_by = v.uid and m.program_id is null
           else
             m.program_id = v.program_id
             and v.is_member
             and (not m.scouting or v.is_staff)
         end
     -- A match held from players (match_player_settings.held_from_players)
     -- is left out for a player of its program. One anti-join over the
     -- settings table, not a call per match. Same conjunct, same reasons, as
     -- ask.my_match_ids() below.
     and not exists (
       select 1 from public.match_player_settings s
        where s.match_id = m.id
          and s.held_from_players
          and v.program_id is not null
          and not v.is_staff
     );
$$;

comment on function ask.my_matches() is
  'The viewer''s matches (ask.my_match_ids()) with which seat is the viewer (ask.my_side() = player1), both rules restated as one pass that resolves the viewer, their seat ids and the roster once per query. me_is_player1 is null when the side cannot be determined, and on every scouting match: views that turn a match to the viewer filter on it being non-null, which is what keeps scouting film out of them. A match held from players (match_player_settings.held_from_players) is not returned to a player of its program.';

revoke all on function ask.my_matches() from public;
grant execute on function ask.my_matches() to ask_reader;

create or replace function ask.my_match_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
    from public.matches m
   where (select ask.viewer()) is not null
     and case
       when (select ask.scope_program_id()) is null then
         m.created_by = (select ask.viewer())
         and m.program_id is null
       else
         m.program_id = (select ask.scope_program_id())
         and (select ask.viewer_is_member((select ask.scope_program_id())))
         and (
           not m.scouting
           or exists (
             select 1 from public.program_members pm
              where pm.program_id = (select ask.scope_program_id())
                and pm.user_id = (select ask.viewer())
                and pm.role in ('owner', 'coach', 'staff')
           )
         )
     end
     -- A match held from players (match_player_settings.held_from_players)
     -- is left out for a player of its program. One anti-join over the
     -- settings table, not a call per match; the two viewer tests inside it
     -- do not depend on the row, so each is resolved once per statement.
     and not exists (
       select 1 from public.match_player_settings s
        where s.match_id = m.id
          and s.held_from_players
          -- Team scope only: a personal match has no players to hold it from.
          and (select ask.scope_program_id()) is not null
          -- Not staff of the selected program, which is the match's program
          -- (the CASE above). The staff test is the scouting branch's own.
          and not exists (
            select 1 from public.program_members pm
             where pm.program_id = (select ask.scope_program_id())
               and pm.user_id = (select ask.viewer())
               and pm.role in ('owner', 'coach', 'staff')
          )
     );
$$;

revoke all on function ask.my_match_ids() from public;
grant execute on function ask.my_match_ids() to ask_reader;

-- ── 3 · The setting ────────────────────────────────────────────────────────

drop function public.set_program_players_match_scope(uuid, text);

alter table public.programs drop column players_match_scope;
