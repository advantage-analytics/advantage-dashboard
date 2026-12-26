-- A team's own call on an error: forced or unforced.
--
-- One tag per point, set by the people who run the match's workspace and read
-- by everyone in it. It sits beside Advantage's call (`points.result_type`),
-- never over it: no statistic reads this table, and a tag is not a truth
-- label. Latest wins, and the row names who set it.
--
-- Who may tag:
--   * a team match (`matches.program_id` set): the program's owner, coaches
--     and staff (`is_program_staff`). Its players read the tag and cannot set it.
--   * a personal match: its creator.
-- Only a point that ended on an error can be tagged; a double fault cannot.
--
-- Writes go through `set_point_error_tag()` alone: the table has a SELECT
-- policy and no write policy or grant. A null kind removes the tag, which puts
-- Advantage's call back.
--
-- A tag goes with its point (`on delete cascade`), as a note does.
--
-- This file only adds. It changes no existing object.
--
-- Rollback:
--   drop function public.point_error_tag_authors(uuid);
--   drop function public.set_point_error_tag(uuid, text);
--   drop table public.point_error_tags;

create table public.point_error_tags (
  point_id  uuid primary key references public.points(id) on delete cascade,
  kind      text not null check (kind in ('forced', 'unforced')),
  tagged_by uuid references public.users(id) on delete set null,
  tagged_at timestamptz not null default now()
);

comment on table public.point_error_tags is
  'A workspace''s own forced/unforced call on a point that ended on an error. One per point, latest wins. Beside points.result_type, never over it; read by no statistic. Written only by set_point_error_tag().';

alter table public.point_error_tags enable row level security;
revoke all on public.point_error_tags from anon, authenticated;
grant select on public.point_error_tags to authenticated;

create policy "Workspace reads tags on its points"
  on public.point_error_tags for select to authenticated
  using (public.point_in_my_workspace(point_id));

create function public.set_point_error_tag(p_point_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_program uuid;
  v_creator uuid;
  v_result text;
  v_allowed boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select m.program_id, m.created_by, p.result_type
    into v_program, v_creator, v_result
    from public.points p
    join public.matches m on m.id = p.match_id
   where p.id = p_point_id
     and m.id in (select public.visible_match_ids());
  if not found then
    raise exception 'point not found' using errcode = 'P0002';
  end if;
  if v_program is not null then
    v_allowed := public.is_program_staff(v_program);
  else
    v_allowed := v_creator = v_uid;
  end if;
  if not coalesce(v_allowed, false) then
    raise exception 'not allowed to tag this point' using errcode = '42501';
  end if;
  if v_result is null or v_result not ilike '%Error%' then
    raise exception 'only an error can be tagged' using errcode = '22023';
  end if;
  if p_kind is null then
    delete from public.point_error_tags where point_id = p_point_id;
  elsif p_kind in ('forced', 'unforced') then
    insert into public.point_error_tags (point_id, kind, tagged_by)
    values (p_point_id, p_kind, v_uid)
    on conflict (point_id) do update
      set kind = excluded.kind,
          tagged_by = excluded.tagged_by,
          tagged_at = now();
  else
    raise exception 'kind must be forced or unforced' using errcode = '22023';
  end if;
end;
$$;

comment on function public.set_point_error_tag(uuid, text) is
  'Sets, replaces or (null kind) removes the caller''s workspace tag on an error point. Team match: owner, coach or staff. Personal match: its creator.';

-- Who tagged, for the row: name and avatar, only for points the caller reads.
create function public.point_error_tag_authors(p_match_id uuid)
returns table (user_id uuid, display_name text, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id,
         nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
         u.avatar_path
    from public.point_error_tags t
    join public.points p on p.id = t.point_id
    join public.users u on u.id = t.tagged_by
   where p.match_id = p_match_id
     and public.point_in_my_workspace(p.id);
$$;

comment on function public.point_error_tag_authors(uuid) is
  'One row per person who set a forced/unforced tag on the match''s points: name and avatar. Rows only for points the caller''s workspace can read.';

revoke execute on function public.set_point_error_tag(uuid, text) from public, anon;
revoke execute on function public.point_error_tag_authors(uuid) from public, anon;
grant execute on function public.set_point_error_tag(uuid, text) to authenticated, service_role;
grant execute on function public.point_error_tag_authors(uuid) to authenticated, service_role;
