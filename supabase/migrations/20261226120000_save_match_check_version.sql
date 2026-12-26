-- Check match: a save says which version of the match it left.
--
-- A check saves as it goes, and each save is made from what the last one left.
-- To know whether somebody else has written since, the app compared the
-- points' version right after the save with the one it read the points at. It
-- read the first in a call of its own, so a write landing between the two was
-- taken for this save's, and the next save put older values back over it.
--
-- save_match_check now answers {"outcome": "saved", "version": n}, read in its
-- own transaction while it still holds the version's row. Nothing else about
-- it changes: same signature, locks, writes and grants.
--
-- Safe either side of the deploy: the app reads the version itself where the
-- answer carries none, and an older app ignores it.
--
-- Rollback: run the function from 20261223120000_save_match_check.sql again.

create or replace function public.save_match_check(
  p_match_id uuid,
  p_save jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set statement_timeout = '60s'
as $$
declare
  v_version bigint;
  v_format jsonb;
begin
  perform 1
    from public.points p
   where p.match_id = p_match_id
   order by p.id
     for update;

  perform 1
    from public.shots s
   where s.point_id in (
     select p.id from public.points p where p.match_id = p_match_id
   )
   order by s.id
     for update;

  select v.version into v_version
    from public.match_points_versions v
   where v.match_id = p_match_id
     for update;

  select m.format into v_format
    from public.matches m
   where m.id = p_match_id
     for no key update;
  if not found then
    raise exception 'save_match_check: match % not found', p_match_id;
  end if;

  -- A match with points always has a version, so none on either side is no
  -- proof that nothing changed.
  if v_version is null
     or v_version is distinct from (p_save ->> 'version')::bigint
     or coalesce(v_format, 'null'::jsonb)
        is distinct from coalesce(p_save -> 'format_read', 'null'::jsonb)
  then
    return jsonb_build_object('outcome', 'changed');
  end if;

  if p_save ? 'format' then
    update public.matches m
       set format = nullif(p_save -> 'format', 'null'::jsonb)
     where m.id = p_match_id;
  end if;

  perform public.write_match_rows(
    p_match_id,
    coalesce(p_save -> 'new_points', '[]'::jsonb),
    coalesce(p_save -> 'points', '[]'::jsonb),
    coalesce(p_save -> 'new_shots', '[]'::jsonb),
    coalesce(p_save -> 'shots', '[]'::jsonb),
    array(
      select jsonb_array_elements_text(
        coalesce(p_save -> 'delete_points', '[]'::jsonb)
      )::uuid
    ),
    array(
      select jsonb_array_elements_text(
        coalesce(p_save -> 'delete_shots', '[]'::jsonb)
      )::uuid
    )
  );

  -- Read under the row lock taken above, so it is this save's own.
  select v.version into v_version
    from public.match_points_versions v
   where v.match_id = p_match_id;

  return jsonb_build_object('outcome', 'saved', 'version', v_version);
end;
$$;

revoke all on function public.save_match_check(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_match_check(uuid, jsonb) to service_role;
