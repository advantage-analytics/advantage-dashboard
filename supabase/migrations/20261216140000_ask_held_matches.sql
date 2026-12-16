-- Ask: a match held from players is left out for players
-- (work/saved-point-folders/02_design/output/design.md, "Known limits" and
-- open question 4, decided 2026-12-15; plan step 24).
--
-- `match_player_settings.held_from_players` (20261216120000) keeps a match
-- to coaches and staff. On screen the app's loaders apply it. Ask does not
-- go through those loaders: every Ask view reads its matches from
-- `ask.my_matches()` or `ask.my_match_ids()`, so a held match would still be
-- counted in a player's answers and named in them. This file takes it out of
-- those two functions, and so out of every Ask view and the MCP tools that
-- read them.
--
-- The rule
-- --------
-- A match is left out when all three hold:
--   * it has a `match_player_settings` row with `held_from_players` true (a
--     match with no row is not held);
--   * Ask is in a team scope (`ask.scope_program_id()` is not null). Both
--     functions already return only that program's matches there, so the
--     selected program IS the match's program;
--   * the viewer is not owner, coach or staff of that program. Everyone else
--     these functions return rows to in a team scope is a member with the
--     role 'player' (`program_members` holds one role per program and user).
--
-- So: owner, coach and staff still get a held match. A player does not, the
-- player who played it or uploaded it included: the hold covers the whole
-- match, as it does on screen. The role is read in the match's own program,
-- so someone who is staff of another team and a player in this one is a
-- player here, and someone who is staff here and a player elsewhere is staff
-- here.
--
-- The personal scope is unchanged: it returns only matches with no program
-- that the viewer created, and a personal match has no players to hold it
-- from (`set_match_player_settings` refuses one). A row left behind on a
-- match whose program was deleted is ignored there for the same reason.
--
-- A user who claimed the OPPONENT's profile on a team match is not a player
-- in the match's program. Neither function has a branch for them (that way
-- in is `visible_match_ids()`'s, by seat), so they never got the match from
-- Ask and nothing changes for them.
--
-- What is not touched
-- -------------------
-- `can_read_match()`, the `matches` SELECT policy and `visible_match_ids()`:
-- the hold does not change who may read a match (design decision 6), and
-- this file does not mention them. The scouting branch in the two functions
-- below is the text of 20261128120000 (`ask.my_matches()`) and
-- 20261125190000 (`ask.my_match_ids()`), unchanged. Each body is that
-- migration's body with one conjunct added after the scope CASE, and
-- nothing else moved, so `tests/database/scouting.test.mjs` still finds the
-- five places in agreement.
--
-- Cost
-- ----
-- Both functions run on every Ask question. The new conjunct is a top-level
-- `not exists` over `match_player_settings`, which Postgres plans as one
-- anti-join on its primary key (`match_id`), not as a call per match. The
-- viewer's scope and staff tests inside it do not depend on the match.
--
-- Nothing is dropped: both statements are `create or replace` with the same
-- signature, return type, `stable`, `security definer` and `search_path`, so
-- the owner and the grants carry over. The grants are restated so the file
-- says what each function is open to: `ask_reader` only, as before.
--
-- Rollback: run the `create or replace function ask.my_matches()` statement
-- of 20261128120000_scouting_review_fixes.sql and the
-- `create or replace function ask.my_match_ids()` statement of
-- 20261125190000_scouting_access.sql again (the two bodies below without
-- their last `and not exists (…)`), and restore the comment on
-- `ask.my_matches()` from 20261128120000.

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

-- ── 2 · ask.my_match_ids() ─────────────────────────────────────────────────

-- `ask.my_stat_rows()` filters on this one and `ask_reader` may call it
-- directly, so it takes the same conjunct as `ask.my_matches()`.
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
