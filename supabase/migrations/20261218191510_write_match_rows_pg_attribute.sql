-- Clean match: write_match_rows reads a table's columns from pg_attribute.
--
-- It asked information_schema.columns, which can take most of a second to
-- plan on a connection that has not used it yet (769 ms seen in
-- pg_stat_statements), and the API opens such connections often. The catalog
-- lookup is by the table's oid and the column's name, both indexed. Nothing
-- else changes; `create or replace` keeps the function's grants.

create or replace function public.write_match_rows(
  p_match_id uuid,
  p_new_points jsonb default '[]'::jsonb,
  p_points jsonb default '[]'::jsonb,
  p_new_shots jsonb default '[]'::jsonb,
  p_shots jsonb default '[]'::jsonb,
  p_delete_points uuid[] default '{}'::uuid[],
  p_delete_shots uuid[] default '{}'::uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
set statement_timeout = '60s'
as $$
declare
  batch record;
  cols text;
  sets text;
begin
  if not exists (select 1 from public.matches m where m.id = p_match_id) then
    raise exception 'write_match_rows: match % not found', p_match_id;
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_new_points || p_points) r
    where (r ->> 'match_id')::uuid is distinct from p_match_id
  ) then
    raise exception 'write_match_rows: a point is not of match %', p_match_id;
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_new_points || p_points) r
    join public.points p on p.id = (r ->> 'id')::uuid
    where p.match_id <> p_match_id
  ) then
    raise exception 'write_match_rows: a point id belongs to another match';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_new_shots || p_shots) r
    join public.shots s on s.id = (r ->> 'id')::uuid
    join public.points p on p.id = s.point_id
    where p.match_id <> p_match_id
  ) then
    raise exception 'write_match_rows: a shot id belongs to another match';
  end if;

  for batch in
    select b.ord, b.tbl, b.data
    from (
      values
        (1, 'points', p_new_points),
        (2, 'points', p_points),
        (3, 'shots', p_new_shots),
        (4, 'shots', p_shots)
    ) as b (ord, tbl, data)
    order by b.ord
  loop
    continue when jsonb_array_length(batch.data) = 0;

    -- Points are in before any shot is: a shot may sit on a point this call made.
    if batch.tbl = 'shots' and exists (
      select 1
      from jsonb_array_elements(batch.data) r
      left join public.points p
        on p.id = (r ->> 'point_id')::uuid and p.match_id = p_match_id
      where p.id is null
    ) then
      raise exception 'write_match_rows: a shot is not on a point of match %', p_match_id;
    end if;

    select
      string_agg(format('%I', k.name), ', '),
      string_agg(format('%I = excluded.%I', k.name, k.name), ', ')
        filter (where k.name <> 'id')
    into cols, sets
    from jsonb_object_keys(batch.data -> 0) as k (name)
    where exists (
      select 1
      from pg_catalog.pg_attribute a
      where a.attrelid = format('public.%I', batch.tbl)::regclass
        and a.attname = k.name
        and a.attnum > 0
        and not a.attisdropped
    );
    if cols is null or sets is null then
      raise exception 'write_match_rows: a % row names no column to write', batch.tbl;
    end if;

    execute format(
      'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (id) do update set %s',
      batch.tbl, cols, cols, batch.tbl, sets
    ) using batch.data;
  end loop;

  delete from public.shots s
  using public.points p
  where s.point_id = p.id
    and p.match_id = p_match_id
    and s.id = any (p_delete_shots);

  delete from public.points p
  where p.match_id = p_match_id
    and p.id = any (p_delete_points);
end;
$$;
