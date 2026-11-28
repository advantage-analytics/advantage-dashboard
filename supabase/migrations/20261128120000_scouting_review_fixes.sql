-- Scouting: three review fixes, in one file.
--
-- None of the scouting migrations (20261125180000 … 20261126090000) had been
-- applied anywhere when this was written, so each function below is the
-- branch's own body with the one change its section names. Nothing is
-- dropped: every statement is `create or replace`, so owners and grants carry
-- over, and the grants are restated so the file says what each is open to.
--
--   1 · ask.my_matches()   a scouting row has no side, in any scope.
--   2 · can_share_match()  nobody shares a match they cannot read.
--   3 · scouted_player()   a custom organisation's school fields stay with
--                          its members.
--   4 · matches SELECT policy and visible_match_ids(): the read rule written
--       inline again, so it is planned once per statement, not called per row.

-- ── 1 · Ask: a scouting row is nobody's own match ──────────────────────────

-- The personal arm of the side CASE reads "both seats empty, created by me"
-- as seat one. A scouting row has both seats empty by its shape check, so a
-- programless one (its program deleted: `program_id` is `on delete set null`;
-- or a service-role insert) came back to its creator as side 'me', and
-- `ask.match_stats`, `ask.points`, `ask.point_plays` and `ask.shots` counted
-- a stranger's numbers as the viewer's own.
--
-- The side is now null for every scouting row, before either scope's arms.
-- Those four views all read `ask.my_matches() where me_is_player1 is not
-- null`, so that one arm takes scouting out of each of them in every scope.
-- The row itself is still returned: `ask.matches` (which says `i_won` null
-- and names the row seat by seat) and `ask.scouting_stats` need it, and
-- neither reads the side of a scouting row. `ask.my_match_ids()` is
-- unchanged for the same reason: `ask.my_stat_rows()` filters on it, and
-- `ask.scouting_stats` reads its rows through that.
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
         end;
$$;

comment on function ask.my_matches() is
  'The viewer''s matches (ask.my_match_ids()) with which seat is the viewer (ask.my_side() = player1), both rules restated as one pass that resolves the viewer, their seat ids and the roster once per query. me_is_player1 is null when the side cannot be determined, and on every scouting match: views that turn a match to the viewer filter on it being non-null, which is what keeps scouting film out of them.';

revoke all on function ask.my_matches() from public;
grant execute on function ask.my_matches() to ask_reader;

-- ── 2 · Share links: no link to a match the sharer cannot read ─────────────

-- The live body (20260926221500) with one line added: `can_read_match`. The
-- four sharing arms never looked at `scouting`, so the coach who uploaded a
-- program's scouting film could still mint a public link to it after being
-- demoted to player, or after leaving the program, when the SELECT policy no
-- longer shows them the row. `can_share_match_video()`, the
-- `match_share_links` policies and `set_match_share_video()` all call this
-- function, so they follow.
--
-- For a match that is not scouting the new line changes nothing: each of the
-- four arms below is also a way to read it. Staff of the program still share
-- its scouting film; whether they should is a product question this file
-- does not answer.
--
-- Still SECURITY DEFINER: `can_read_match` is an invoker function that reads
-- no table, and `auth.uid()` reads the request's JWT, not the function owner.
create or replace function public.can_share_match(p_match_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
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
      and public.can_read_match(m)
  );
$$;

comment on function public.can_share_match(uuid) is
  'Who may publish a match on a public link: its uploader, either seated player, or staff of its program, and only while they can still read it (can_read_match). Narrower than reading: a teammate who can merely view a match cannot publish it.';

revoke all on function public.can_share_match(uuid) from public, anon;
grant execute on function public.can_share_match(uuid) to authenticated;

-- ── 3 · scouted_player(): a custom organisation's school stays private ─────

-- The function is SECURITY DEFINER and joined `programs` with no `org_type`
-- test, so it returned `school_name`, `school_abbrev`, `conference` and
-- `crest_path` of a club, academy or high school to anyone holding scouting
-- film of one of its players. `programs` RLS keeps those rows to the
-- organisation's own members, and the Ask views join `org_type = 'college'`
-- only. The four fields are now null unless the caller could read the
-- `programs` row themselves. The player's own columns, `program_id` and
-- `can_set_lineup` are as before, and so is the return shape.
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
    case when school.readable then p.school_name end,
    case when school.readable then p.school_abbrev end,
    case when school.readable then p.conference end,
    case when school.readable then p.crest_path end,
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
  'A scouted player''s registry row (program_players) with its school, returned only to a caller who can read (can_read_match) at least one scouting match seating the player in scouted_player1_id or opponent_player_id. No row otherwise. school_name, school_abbrev, conference and crest_path are null unless the caller could read the programs row: a college, or an organisation they own or belong to. can_set_lineup is set_scouted_lineup''s rule for the caller.';

revoke all on function public.scouted_player(uuid)
  from public, anon, service_role;
grant execute on function public.scouted_player(uuid) to authenticated;

-- ── 4 · The read rule, inline where it runs once per row ───────────────────

-- 20261125190000 made the `matches` SELECT policy and `visible_match_ids()`
-- call `public.can_read_match(matches)`, so the rule lived in one place.
-- `can_read_match` carries `set search_path = ''`, and a SQL function with a
-- `set` clause is never inlined. The policy became one function call per row
-- of `matches`, with `(select auth.uid())` and `my_player_ids()` planned and
-- run again inside every call, where the policy's own text had run each once
-- per statement (an InitPlan and two hashed SubPlans).
--
-- Measured in PGlite (Postgres 17 in WASM, so the ratio matters, not the
-- milliseconds) on 2026-11-28: 20,000 matches, one in ten of them scouting, a
-- coach of one of 20 programs,
-- `select count(*) from matches` as `authenticated`.
--
--   the live policy, before scouting          ~73 ms
--   using (can_read_match(matches))           ~2,650 ms
--   the inline rule below                     ~73 ms
--
-- and `select count(*) from (select visible_match_ids()) v`:
--
--   the live function, before scouting        ~4.5 ms
--   where public.can_read_match(m)            ~2,600 ms
--   the inline rule below                     ~4.3 ms
--
-- So both go back to the rule written out, each in its own live form. The
-- policy: `(select auth.uid())`, `in (select public.my_player_ids())`, and
-- `user_program_role(program_id)` for membership. The scouting branch is
-- added the same way, and asks `user_program_role(program_id)` for one of
-- the three staff roles. That is `is_program_staff(program_id)` word for
-- word, without the second function call around it: with one scouting row
-- in ten, `is_program_staff()` here measured ~119 ms against the ~73 ms
-- below. If the staff roles ever change, they change here too. The CASE keeps the two kinds of row apart exactly as
-- `can_read_match` does: a scouting row never falls through to the creator,
-- seat or member arms.
--
-- `can_read_match` stays, unchanged, for the callers that test one match or
-- a handful (`can_share_match`, `scouted_player`). The rule is therefore
-- written three times: there, in the policy and in `visible_match_ids()`.
-- `tests/database/scouting.test.mjs` holds the three to the same answer for
-- every kind of viewer against every kind of match; change one and change
-- all three.

comment on function public.can_read_match(public.matches) is
  'The rule for who may read a match. Scouting film: staff (owner, coach, staff) of its program, or its creator when it has no program. Any other match: creator, either seat, or a member of its program. For testing one match or a few: it is not inlined, so it costs a call per row. The matches SELECT policy and visible_match_ids() write the same rule out in their own text instead; ask.my_matches() and ask.my_match_ids() repeat the scouting branch by hand.';

-- Altered in place, as in 20261125190000: nothing is dropped, and the policy
-- keeps its name, its command and its role (`authenticated`).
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
  );

-- The live body's own form for membership: the viewer's programs as one
-- hashed set, read straight from `program_members` (this function is SECURITY
-- DEFINER; the policy above cannot do that and calls the helpers instead).
-- The scouting branch reads the staff rows of the same table the same way,
-- which is `is_program_staff()` written as a set.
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
         end;
$$;

revoke all on function public.visible_match_ids() from public, anon;
grant execute on function public.visible_match_ids()
  to authenticated, service_role;
