-- Check match: a save, or its undo, that lands only on the match it was made
-- from.
--
-- The app reads a match, works out what the checker changed and writes it
-- (labels/clean-save.ts). Between that read and that write another save, an
-- analyst's publish or a new analysis could land, and this one would put its
-- older values over it. The scoring was also written on its own before the
-- points, and put back by a second call when they failed.
--
-- save_match_check does all of it in one transaction:
--
--   1. locks the match's points, its shots, its version row, then the match;
--   2. answers {"outcome": "changed"} and writes nothing when the version
--      (match_points_versions, moved by every write to points or shots) or
--      the format is not what the app read;
--   3. writes matches.format where the save changed the scoring;
--   4. calls write_match_rows for the points and shots;
--   5. answers {"outcome": "saved"}.
--
-- The lock order is the one every other writer already takes: a statement on
-- points or shots locks those rows first, and its trigger then moves the
-- version. Taking the version first would let the two deadlock. The match row
-- is locked FOR NO KEY UPDATE, which leaves the foreign-key checks of other
-- inserts alone.
--
-- One jsonb argument, so a later save can carry more without a second
-- signature for the API to choose between. Keys: version, format_read,
-- format (only when it changes; its presence is what counts, null is a
-- value), new_points, points, new_shots, shots, delete_points, delete_shots.
--
-- Never writes matches.score. Service role only: the app checks who may
-- check the match before it calls.
--
-- `statement_timeout` is the function's own, as write_match_rows has it.
--
-- Rollback: drop function public.save_match_check(uuid, jsonb); and put
-- point_notes_stamp back as 20261104021629 has it.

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

  return jsonb_build_object('outcome', 'saved');
end;
$$;

revoke all on function public.save_match_check(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_match_check(uuid, jsonb) to service_role;

comment on function public.save_match_check(uuid, jsonb) is
  'Check match: one save or undo in one transaction, refused as {"outcome":"changed"} when the match is not as the app read it. Service role only (labels/clean-save.ts).';

-- ── Notes keep their dates when they are put back ───────────────────────────
--
-- Undoing a save brings back the points it removed, and now the notes on
-- them. The stamp dated every inserted note today. A note the service role
-- inserts keeps the dates it carries; nobody signed in can act as that role,
-- and the app inserts notes with it only to restore them. Everyone else's
-- insert, and every edit, is stamped as before.

create or replace function public.point_notes_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.edited_at := now();
    -- Only `body` is updatable by grant; pin the rest for good measure.
    new.id := old.id;
    new.point_id := old.point_id;
    new.author_id := old.author_id;
    new.created_at := old.created_at;
  elsif current_user = 'service_role' then
    new.created_at := coalesce(new.created_at, now());
  else
    new.edited_at := null;
    new.created_at := now();
  end if;
  return new;
end;
$$;
