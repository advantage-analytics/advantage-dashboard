-- Ask: under a team's "own matches" scope, a player gets only the matches
-- they played in.
--
-- `programs.players_match_scope` = 'own' (20261216040000) shows a team's
-- players only their own matches. The app's loaders apply it
-- (`matchKeptFromViewer`, src/lib/workspace/players-match-access.ts). Ask
-- does not go through them: every Ask view reads its matches from
-- `ask.my_matches()` or `ask.my_match_ids()`, which 20261216140000 taught the
-- hold but not the scope, so a player could still ask about a teammate's
-- match. This file adds the scope to both.
--
-- The rule is `playedInMatch`'s, restated in SQL:
--   * in a team scope, for a viewer who is not owner, coach or staff of the
--     selected program, when that program's players_match_scope is 'own';
--   * the match is kept when one of its seats (player1_id, player2_id) is one
--     of the viewer's ids (`ask.viewer_player_ids()`: their login and every
--     roster profile they claimed), or neither seat is set and the viewer
--     uploaded it;
--   * a scouting match is never played in (players do not get scouting film
--     in any case: the scouting branch below already keeps it from them).
-- Staff and the personal scope are unchanged.
--
-- Each body is 20261216140000's with one conjunct added at the end (and, in
-- `ask.my_matches()`, one column on the `viewer` CTE). The scouting branch is
-- untouched, so `tests/database/scouting.test.mjs` still finds the five
-- places in agreement. Both statements are `create or replace` with the same
-- signature, so the owner and grants carry over; they are restated anyway.
--
-- Rollback: run the two `create or replace function` statements of
-- 20261216140000_ask_held_matches.sql again.

-- ── 1 · ask.my_matches() ───────────────────────────────────────────────────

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
           ) as is_staff,
           -- The selected program shows its players only the matches they
           -- played in (programs.players_match_scope = 'own').
           coalesce((
             select pr.players_match_scope = 'own'
               from public.programs pr
              where pr.id = ask.scope_program_id()
           ), false) as scope_own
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
     )
     -- Under players_match_scope 'own' a player of the program gets only the
     -- matches they played in (playedInMatch, players-match-access.ts): a
     -- seat is one of their ids, or neither seat is set and they uploaded it.
     -- Scouting film is never played in. Staff and the personal scope are
     -- untouched.
     and (
       v.program_id is null
       or v.is_staff
       or not v.scope_own
       or (
         not m.scouting
         and (
           m.player1_id in (select id from seats)
           or m.player2_id in (select id from seats)
           or (
             m.player1_id is null
             and m.player2_id is null
             and m.created_by = v.uid
           )
         )
       )
     );
$$;

comment on function ask.my_matches() is
  'The viewer''s matches (ask.my_match_ids()) with which seat is the viewer (ask.my_side() = player1), both rules restated as one pass that resolves the viewer, their seat ids and the roster once per query. me_is_player1 is null when the side cannot be determined, and on every scouting match: views that turn a match to the viewer filter on it being non-null, which is what keeps scouting film out of them. A match held from players (match_player_settings.held_from_players) is not returned to a player of its program, and under players_match_scope ''own'' a player gets only the matches they played in.';

revoke all on function ask.my_matches() from public;
grant execute on function ask.my_matches() to ask_reader;

-- ── 2 · ask.my_match_ids() ─────────────────────────────────────────────────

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
     )
     -- Under players_match_scope 'own', a player of the selected program gets
     -- only the matches they played in. Same rule and reasons as
     -- ask.my_matches() above.
     and (
       (select ask.scope_program_id()) is null
       or exists (
         select 1 from public.program_members pm
          where pm.program_id = (select ask.scope_program_id())
            and pm.user_id = (select ask.viewer())
            and pm.role in ('owner', 'coach', 'staff')
       )
       or not exists (
         select 1 from public.programs pr
          where pr.id = (select ask.scope_program_id())
            and pr.players_match_scope = 'own'
       )
       or (
         not m.scouting
         and (
           m.player1_id in (select ask.viewer_player_ids())
           or m.player2_id in (select ask.viewer_player_ids())
           or (
             m.player1_id is null
             and m.player2_id is null
             and m.created_by = (select ask.viewer())
           )
         )
       )
     );
$$;

revoke all on function ask.my_match_ids() from public;
grant execute on function ask.my_match_ids() to ask_reader;
