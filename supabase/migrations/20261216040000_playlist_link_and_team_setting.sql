-- Two switches for the playlists work, each with its one write path:
--
--   * `match_share_links.include_statistics`: whether a match's public link
--     shows its statistics. On by default, so every link that exists today
--     keeps showing them.
--   * `programs.players_see_insights`: the team default for whether players
--     see Statistics and Visualizations on the team's matches. On by default,
--     so nothing changes for any team until staff turn it off. The app's
--     loaders read it; row security does not (hiding is screen-only, design
--     decision 6).
--
-- This file only adds: two columns with constant defaults (a metadata-only
-- change, no table rewrite) and two new functions. It changes no existing
-- column, policy, constraint, grant or function.
--
-- The link column
-- ---------------
-- It follows `include_video` (20261012065311), not `include_visualizations`:
-- no UPDATE grant, so the browser cannot write it directly and
-- `set_match_share_statistics` is the one way to change it on a link that
-- exists. SELECT and INSERT need no statement here, because `authenticated`
-- holds both on the whole table and a new column inherits them; so does
-- everything `service_role` holds.
--
-- Who may change it: whoever may share the match (`can_share_match`), and on
-- a team match only the program's staff (owner, coach or staff), or an admin
-- who may share it, the same people `can_share_match_video` lets through
-- before it asks about `players_can_share_video`. A personal match has no
-- staff, so its sharer decides. The rule is the same in both directions.
-- A null argument reads as false: the less a link shows, the safer the
-- mistake.
--
-- What this does NOT stop: the INSERT policy is untouched, so a sharer can
-- still create a link that arrives with the column already false, or delete
-- a link and make a new one that starts at the default. Closing that means
-- changing `match_share_links_insert_sharers`, which is not this file's to
-- change.
--
-- The team column
-- ---------------
-- `programs` has no UPDATE grant for `authenticated` at all, so the column
-- is written only by `set_program_players_see_insights`, which is
-- `set_program_players_can_share_video` with the column swapped: any staff of
-- THAT program, the row locked, nothing written when nothing changes, one
-- audit row when something does.
--
-- The audit row uses the existing action 'program.details_changed' and that
-- action's own shape, `{"changed": {"<column>": {"from": …, "to": …}}}`, as
-- `admin_update_program_details` writes it. A new action of its own would
-- mean dropping and re-adding `program_audit_log_action_check`.
--
-- `anon` and `authenticated` hold SELECT on the whole `programs` table, so
-- the new column is readable wherever the row is, as `players_can_share_video`
-- is. This file grants nothing to `anon`.
--
-- One-shot, not re-runnable: `add column` and `create function` both fail on
-- an existing object and replace nothing.
--
-- Rollback:
--   drop function public.set_match_share_statistics(uuid, boolean);
--   drop function public.set_program_players_see_insights(uuid, boolean);
--   alter table public.match_share_links drop column include_statistics;
--   alter table public.programs drop column players_see_insights;

alter table public.match_share_links
  add column include_statistics boolean not null default true;

comment on column public.match_share_links.include_statistics is
  'The public page shows the match''s statistics. Changed only through set_match_share_statistics.';

alter table public.programs
  add column players_see_insights boolean not null default true;

comment on column public.programs.players_see_insights is
  'Team default: players see Statistics and Visualizations on the team''s matches. Staff always do. Written by set_program_players_see_insights.';

create function public.set_match_share_statistics(
  p_match_id uuid,
  p_include boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_include boolean := coalesce(p_include, false);
begin
  if not public.can_share_match(p_match_id) then
    raise exception 'not authorized to share this match'
      using errcode = '42501';
  end if;
  -- A team match: its staff decide what the link shows.
  if not exists (
    select 1
      from public.matches m
     where m.id = p_match_id
       and (
         m.program_id is null
         or public.is_program_staff(m.program_id)
         or public.is_admin()
       )
  ) then
    raise exception 'Only team staff can change what this match''s link shows.'
      using errcode = '42501';
  end if;

  update public.match_share_links
     set include_statistics = v_include
   where match_id = p_match_id;

  -- No link to change: the caller turns the link on first.
  if not found then
    raise exception 'This match has no public link.'
      using errcode = 'P0002';
  end if;

  return v_include;
end;
$function$;

comment on function public.set_match_share_statistics(uuid, boolean) is
  'Sets match_share_links.include_statistics for one match and returns the value stored. The caller must be able to share the match (can_share_match); on a team match they must also be program staff, or an admin. Raises 42501 otherwise, P0002 when the match has no link.';

revoke execute on function public.set_match_share_statistics(uuid, boolean) from public, anon;
grant execute on function public.set_match_share_statistics(uuid, boolean) to authenticated, service_role;

create function public.set_program_players_see_insights(
  p_program_id uuid,
  p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_before boolean;
  v_enabled boolean := coalesce(p_enabled, false);
begin
  -- Any staff of THIS program: owner, coach or staff, as for
  -- set_program_players_can_share_video.
  if not public.is_program_staff(p_program_id) then
    raise exception 'not authorized to change this program'
      using errcode = '42501';
  end if;

  select p.players_see_insights into v_before
    from public.programs p
   where p.id = p_program_id
     for no key update;

  if not found then
    raise exception 'program not found' using errcode = 'P0002';
  end if;

  if v_before is not distinct from v_enabled then
    return;
  end if;

  update public.programs
     set players_see_insights = v_enabled
   where id = p_program_id;

  insert into public.program_audit_log (program_id, actor_user_id, action, details)
  values (
    p_program_id,
    (select auth.uid()),
    'program.details_changed',
    jsonb_build_object(
      'changed',
      jsonb_build_object(
        'players_see_insights',
        jsonb_build_object('from', v_before, 'to', v_enabled)
      )
    )
  );
end;
$function$;

comment on function public.set_program_players_see_insights(uuid, boolean) is
  'Sets programs.players_see_insights. The caller must be staff of that program (is_program_staff), else 42501. Writes one program.details_changed audit row when the value moves, none when it does not.';

revoke execute on function public.set_program_players_see_insights(uuid, boolean) from public, anon;
grant execute on function public.set_program_players_see_insights(uuid, boolean) to authenticated, service_role;
