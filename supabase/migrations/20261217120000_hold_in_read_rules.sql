-- A match held from players is unreadable to them, everywhere.
--
-- `match_player_settings.held_from_players` (20261216120000) keeps a match to
-- a team's coaches and staff. Until now only four readers applied it (the
-- match page, the Matches list, the share loaders and Ask, 20261216140000),
-- while about 38 others (team Home, roster, profiles, Opponents, search, mail,
-- the video and note reads, the MCP connector) still showed a held match to
-- the team's players. Design Decision 6 kept the hold out of row security;
-- this file reverses that (decided 2026-12-17): the hold joins the read rule
-- itself, so every reader honours it and no new one can forget to.
--
-- The rule
-- --------
-- A match is unreadable to a viewer when it has a `match_player_settings`
-- row with `held_from_players` true AND the viewer's role in the match's own
-- program is 'player'. Exactly `matchKeptFromViewer`'s hold
-- (src/lib/workspace/players-match-access.ts):
--   * owner, coach and staff still read it;
--   * a player of the team does not, the one who played or uploaded it
--     included: the hold covers the whole match;
--   * someone who is not a member of the team (the opponent who claimed a
--     profile on it, say) is not one of its players, and reads it as before;
--   * a personal match has no players to hold it from (and
--     `set_match_player_settings` refuses one).
-- The "own matches" scope (`players_match_scope`) is NOT moved here: it
-- stays in the loaders and Ask (20261217090000).
--
-- How
-- ---
-- `public.held_from_me_ids()` returns the held matches on teams where the
-- signed-in viewer is a player: a SECURITY DEFINER set, like
-- `visible_match_ids()`, so it reads `matches` without the policy below
-- (no recursion) and is uncorrelated, which Postgres plans once per query
-- as a hashed set, not a call per row. The three places that state the read
-- rule each gain one conjunct, `id not in (select public.held_from_me_ids())`,
-- outside their CASE, so the scouting branch keeps its text and
-- `tests/database/scouting.test.mjs` still finds the places in agreement:
--   * the `matches` SELECT policy;
--   * `public.visible_match_ids()`, and through it the read policies of
--     points, shots, match_stats, match_points_versions, point_bookmarks and
--     `point_in_my_workspace()` (point notes);
--   * `public.can_read_match()`, and through it `can_share_match()`: a player
--     can no longer make a share link for a held match.
-- Tables whose read policy selects from `matches` (match_player_settings,
-- match_playlists and their items) follow the policy on their own. Ask's
-- two functions already apply the hold (20261216140000).
--
-- What a player keeps seeing: their own `processing_jobs` rows (read by
-- `created_by`), and their `match_files` (by `uploaded_by`): the upload they
-- made, not the match. Service-role readers (the share page, mail, the label
-- console) are unchanged; the share loaders already refuse a held match.
--
-- Not additive: it narrows the matches read rule. Rollback: run the policy
-- and the two `create or replace function` statements of
-- 20261128120000_scouting_review_fixes.sql (policy, visible_match_ids) and
-- 20261125190000_scouting_access.sql (can_read_match) again, then
-- `drop function public.held_from_me_ids();`.

-- ── The held set ───────────────────────────────────────────────────────────

create function public.held_from_me_ids()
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

comment on function public.held_from_me_ids() is
  'The matches held from players (match_player_settings.held_from_players) on teams where the signed-in viewer is a player. The read rule leaves them out: the matches SELECT policy, visible_match_ids() and can_read_match() each add id not in (select held_from_me_ids()).';

revoke all on function public.held_from_me_ids() from public, anon;
grant execute on function public.held_from_me_ids()
  to authenticated, service_role;

-- ── 1 · The matches SELECT policy ──────────────────────────────────────────

-- Altered in place, as in 20261128120000: the CASE is that file's, unchanged.
alter policy "Users can read matches they created or played in"
  on public.matches
  using (
    case
      when scouting then
        case
          when program_id is not null then
            public.user_program_role(program_id) in ('owner', 'coach', 'staff')
          else
            (select auth.uid()) = created_by
        end
      else
        (select auth.uid()) = created_by
        or player1_id in (select public.my_player_ids())
        or player2_id in (select public.my_player_ids())
        or (
          program_id is not null
          and public.user_program_role(program_id) is not null
        )
    end
    and id not in (select public.held_from_me_ids())
  );

-- ── 2 · visible_match_ids() ────────────────────────────────────────────────

create or replace function public.visible_match_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
    from public.matches m
   where case
           when m.scouting then
             case
               when m.program_id is not null then
                 m.program_id in (
                   select pm.program_id
                     from public.program_members pm
                    where pm.user_id = (select auth.uid())
                      and pm.role in ('owner', 'coach', 'staff')
                 )
               else
                 (select auth.uid()) = m.created_by
             end
           else
             (select auth.uid()) = m.created_by
             or m.player1_id in (select public.my_player_ids())
             or m.player2_id in (select public.my_player_ids())
             or m.program_id in (
               select pm.program_id
                 from public.program_members pm
                where pm.user_id = (select auth.uid())
             )
         end
     and m.id not in (select public.held_from_me_ids());
$$;

revoke all on function public.visible_match_ids() from public, anon;
grant execute on function public.visible_match_ids()
  to authenticated, service_role;

-- ── 3 · can_read_match() ───────────────────────────────────────────────────

create or replace function public.can_read_match(m public.matches)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    case
      when m.scouting then
        case
          when m.program_id is not null then
            public.is_program_staff(m.program_id)
          else
            (select auth.uid()) = m.created_by
        end
      else
        (select auth.uid()) = m.created_by
        or m.player1_id in (select public.my_player_ids())
        or m.player2_id in (select public.my_player_ids())
        or (
          m.program_id is not null
          and public.user_program_role(m.program_id) is not null
        )
    end,
    false
  )
  and m.id not in (select public.held_from_me_ids());
$$;

comment on function public.can_read_match(public.matches) is
  'The rule for who may read a match. Scouting film: staff (owner, coach, staff) of its program, or its creator when it has no program. Any other match: creator, either seat, or a member of its program. A match held from players (match_player_settings.held_from_players) is unreadable to a player of its program (held_from_me_ids()). For testing one match or a few: it is not inlined, so it costs a call per row. The matches SELECT policy and visible_match_ids() write the same rule out in their own text instead; ask.my_matches() and ask.my_match_ids() repeat the scouting branch and the hold by hand.';

revoke all on function public.can_read_match(public.matches) from public, anon;
grant execute on function public.can_read_match(public.matches)
  to authenticated, service_role;
