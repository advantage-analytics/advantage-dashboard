-- Scouting access: one rule for who may read a match.
--
-- Until now the rule lived in two places that had to agree by hand: the
-- `matches` SELECT policy and `visible_match_ids()` (which `points`, `shots`,
-- `match_stats`, `point_bookmarks` and `match_points_versions` read through).
-- Both now call `can_read_match`, so scouting film is hidden in one place.
--
--   scouting, in a program   that program's owner, coach or staff. Not its
--                            players, and not the uploader once they stop
--                            being staff: the program owns the film.
--   scouting, personal       its creator only.
--   everything else          today's four arms, unchanged: the creator, either
--                            seat, or any member of the match's program.
--
-- Ask reads `matches` as SECURITY DEFINER with its own pinned viewer
-- (`ask.viewer()`, not `auth.uid()`), so it skips RLS and cannot call
-- `can_read_match`. Its two scope functions carry the same branch by hand.
--
-- Nothing here is dropped: the SELECT policy is altered in place and every
-- function is `create or replace`, so owners and grants carry over. The
-- grants are restated anyway so the file says what each function is open to.

-- ── The rule ───────────────────────────────────────────────────────────────

-- SECURITY INVOKER on purpose: it reads no table itself. The helpers it calls
-- (`my_player_ids`, `user_program_role`, `is_program_staff`) are the definer
-- functions the policy already used.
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
  );
$$;

comment on function public.can_read_match(public.matches) is
  'The one rule for who may read a match. Scouting film: staff (owner, coach, staff) of its program, or its creator when it has no program. Any other match: creator, either seat, or a member of its program. The matches SELECT policy and visible_match_ids() both call it; ask.my_matches() and ask.my_match_ids() repeat the scouting branch by hand.';

revoke all on function public.can_read_match(public.matches) from public, anon;
grant execute on function public.can_read_match(public.matches)
  to authenticated, service_role;

-- ── matches: read ──────────────────────────────────────────────────────────

alter policy "Users can read matches they created or played in"
  on public.matches
  using (public.can_read_match(matches));

-- ── points, shots, match_stats and the rest: read through the same rule ────

create or replace function public.visible_match_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
    from public.matches m
   where public.can_read_match(m);
$$;

revoke all on function public.visible_match_ids() from public, anon;
grant execute on function public.visible_match_ids()
  to authenticated, service_role;

-- ── matches: the program owns its scouting film ────────────────────────────

-- The existing UPDATE and DELETE policies are creator-only. A scouting match
-- outlives the coach who uploaded it, so the program's owner may edit and
-- delete it too. Existence-checked rather than drop-and-create, so the file
-- is re-runnable without a destructive statement.
do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.matches'::regclass
      and polname = 'Program owners can update their scouting matches'
  ) then
    create policy "Program owners can update their scouting matches"
      on public.matches
      for update
      to authenticated
      using (
        scouting
        and program_id is not null
        and public.is_program_owner(program_id)
      )
      with check (
        scouting
        and program_id is not null
        and public.is_program_owner(program_id)
      );
  end if;

  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.matches'::regclass
      and polname = 'Program owners can delete their scouting matches'
  ) then
    create policy "Program owners can delete their scouting matches"
      on public.matches
      for delete
      to authenticated
      using (
        scouting
        and program_id is not null
        and public.is_program_owner(program_id)
      );
  end if;
end
$$;

-- ── Ask ────────────────────────────────────────────────────────────────────

-- The live body, with one addition: `viewer.is_staff`, and the team arm of
-- the final WHERE refusing a scouting row to a member who is not staff. The
-- personal arm needs no change: it is already creator-only.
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

revoke all on function ask.my_matches() from public;
grant execute on function ask.my_matches() to ask_reader;

-- `ask.my_matches()` is this function with the side folded in, and
-- `ask.my_stat_rows()` (every stat column of a match) still filters on this
-- one. `ask_reader` may call both directly, so it takes the same branch.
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
     end;
$$;

revoke all on function ask.my_match_ids() from public;
grant execute on function ask.my_match_ids() to ask_reader;
