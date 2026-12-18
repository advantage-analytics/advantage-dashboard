-- The "own matches" scope joins the read rule, beside the hold.
--
-- `programs.players_match_scope` = 'own' (20261216040000) shows a team's
-- players only the matches they played in. 20261217120000 moved the hold
-- into row security; the scope stayed in two loaders (the match page and the
-- Matches list) and Ask (20261217090000), so team Home, roster, profiles,
-- Opponents, search, video, ball paths, notes, playlists and direct reads of
-- points, shots and match_stats still showed a player their teammates'
-- matches. This file moves the scope into the same place as the hold.
--
-- The rule (matchKeptFromViewer, src/lib/workspace/players-match-access.ts)
-- ------------------------------------------------------------------------
-- For a viewer whose role in the match's own program is 'player', a match is
-- unreadable when either:
--   * it is held from players (match_player_settings.held_from_players), as
--     before; or
--   * the program's players_match_scope is 'own' and the viewer did not play
--     in it (playedInMatch): neither seat is one of the viewer's ids
--     (public.my_player_ids(): their login and every roster profile they
--     claimed), and it is not an unseated match they uploaded. Uploading a
--     teammate's match does not make it theirs.
-- Scouting film is left to the scouting branch (players never read it).
-- Owner, coach, staff, non-members and personal matches are unchanged.
--
-- How
-- ---
-- `public.kept_from_me_ids()` replaces `public.held_from_me_ids()`: the same
-- SECURITY DEFINER, uncorrelated set (planned once per query, read past the
-- policy so there is no recursion), now the union of both reasons. The three
-- statements of the read rule swap the one name and nothing else, so their
-- scouting branches keep their text. `held_from_me_ids()` is then dropped.
-- Ask's two functions already apply both rules by hand (20261216140000,
-- 20261217090000).
--
-- Not additive: it narrows the matches read rule. Rollback: run
-- 20261217120000_hold_in_read_rules.sql again (it creates held_from_me_ids()
-- first, then the three statements), then
-- `drop function public.kept_from_me_ids();`.

-- ── The kept set ───────────────────────────────────────────────────────────

create function public.kept_from_me_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
    from public.matches m
    join public.program_members pm
      on pm.program_id = m.program_id
     and pm.user_id = (select auth.uid())
     and pm.role = 'player'
    join public.programs pr on pr.id = m.program_id
    left join public.match_player_settings s on s.match_id = m.id
   where coalesce(s.held_from_players, false)
      or (
        pr.players_match_scope = 'own'
        and not m.scouting
        and not (
          coalesce(m.player1_id in (select public.my_player_ids()), false)
          or coalesce(m.player2_id in (select public.my_player_ids()), false)
          or (
            m.player1_id is null
            and m.player2_id is null
            -- A null uploader is nobody's: compared, it is null, and a null
            -- here would make the whole test null and keep nothing.
            and coalesce(m.created_by = (select auth.uid()), false)
          )
        )
      );
$$;

comment on function public.kept_from_me_ids() is
  'The matches a team keeps from the signed-in viewer as one of its players: held from players (match_player_settings.held_from_players), or, under players_match_scope ''own'', not played in by them. The read rule leaves them out: the matches SELECT policy, visible_match_ids() and can_read_match() each add id not in (select kept_from_me_ids()).';

revoke all on function public.kept_from_me_ids() from public, anon;
grant execute on function public.kept_from_me_ids()
  to authenticated, service_role;

-- ── 1 · The matches SELECT policy ──────────────────────────────────────────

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
    and id not in (select public.kept_from_me_ids())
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
     and m.id not in (select public.kept_from_me_ids());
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
  and m.id not in (select public.kept_from_me_ids());
$$;

comment on function public.can_read_match(public.matches) is
  'The rule for who may read a match. Scouting film: staff (owner, coach, staff) of its program, or its creator when it has no program. Any other match: creator, either seat, or a member of its program. A match held from players (match_player_settings.held_from_players) is unreadable to a player of its program, and so is a match they did not play in when the program''s players_match_scope is ''own'' (kept_from_me_ids()). For testing one match or a few: it is not inlined, so it costs a call per row. The matches SELECT policy and visible_match_ids() write the same rule out in their own text instead; ask.my_matches() and ask.my_match_ids() repeat the scouting branch and the hold by hand.';

revoke all on function public.can_read_match(public.matches) from public, anon;
grant execute on function public.can_read_match(public.matches)
  to authenticated, service_role;

-- ── The old set, now unused ────────────────────────────────────────────────

drop function public.held_from_me_ids();
