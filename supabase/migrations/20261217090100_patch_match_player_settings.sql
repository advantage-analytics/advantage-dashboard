-- Per-match player settings: change only what was asked, in one statement.
--
-- `set_match_player_settings` (20261216120000) writes all three columns, so
-- the app read the row, merged its change in memory and wrote the lot back
-- (`writeMatchPlayerSettings`). Two staff changing different settings of the
-- same match at the same moment could then undo each other: the second write
-- put back the first one's stale value.
--
-- `patch_match_player_settings` takes the change as a jsonb object and
-- touches only the keys it carries:
--   * 'statistics' and 'visualizations': true, false, or null (null is a real
--     value: follow the team), so a key is "change it" and its absence is
--     "keep it";
--   * 'held': true or false; null reads as false, as in the old function.
-- The merge happens inside the insert's ON CONFLICT, which holds the row's
-- lock, so concurrent patches of different keys both land.
--
-- The authorisation is `set_match_player_settings`'s, word for word: staff of
-- the match's team, one answer (42501) for a missing match, a personal match
-- and someone else's team.
--
-- Purely additive: a new function; `set_match_player_settings` is untouched
-- and can be dropped once nothing calls it. Like every new public function
-- (20261001184305), it is not executable signed out; the grants below say
-- so. Rollback: `drop function public.patch_match_player_settings(uuid, jsonb);`

create function public.patch_match_player_settings(
  p_match_id uuid,
  p_patch jsonb
)
returns public.match_player_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.match_player_settings;
begin
  if not exists (
    select 1
      from public.matches m
     where m.id = p_match_id
       and m.program_id is not null
       and public.is_program_staff(m.program_id)
  ) then
    raise exception 'Only team staff can change what players see on this match.'
      using errcode = '42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'A settings change must be an object.'
      using errcode = '22023';
  end if;

  insert into public.match_player_settings as s (
    match_id,
    players_see_statistics,
    players_see_visualizations,
    held_from_players
  )
  values (
    p_match_id,
    (p_patch ->> 'statistics')::boolean,
    (p_patch ->> 'visualizations')::boolean,
    coalesce((p_patch ->> 'held')::boolean, false)
  )
  on conflict (match_id) do update
     set players_see_statistics = case
           when p_patch ? 'statistics' then excluded.players_see_statistics
           else s.players_see_statistics
         end,
         players_see_visualizations = case
           when p_patch ? 'visualizations'
             then excluded.players_see_visualizations
           else s.players_see_visualizations
         end,
         held_from_players = case
           when p_patch ? 'held' then excluded.held_from_players
           else s.held_from_players
         end
  returning s.* into v_row;

  return v_row;
end;
$$;

comment on function public.patch_match_player_settings(uuid, jsonb) is
  'Change one match''s player settings (statistics, visualizations: true, false or null to follow the team; held: true or false). Only the keys present change; the merge happens under the row lock, so concurrent changes of different keys both land. Staff of the match''s team only (42501 otherwise).';

revoke all on function public.patch_match_player_settings(uuid, jsonb)
  from public, anon;
grant execute on function public.patch_match_player_settings(uuid, jsonb)
  to authenticated, service_role;
