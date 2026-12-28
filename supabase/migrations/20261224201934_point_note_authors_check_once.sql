-- point_note_authors(uuid) and point_note_author_roles(uuid): ask once
-- whether the caller is in the match's workspace.
--
-- Both called point_in_my_workspace(p.id) in the where clause, so it ran for
-- every point of the match, before the join to the notes: about 300 ms each on
-- a full match, notes or not. The answer depends only on the point's match, so
-- one point answers for all of them. Asked in an uncorrelated scalar subquery
-- it runs once, and the rule stays in point_in_my_workspace.
--
-- Same rows, same columns, same grants (`create or replace` keeps them). A
-- match with no points has no notes: the subquery is null and nothing returns.
--
-- Rollback: re-create both bodies from the files that wrote them,
-- 20261104021629 (point_note_authors) and 20261215200000
-- (point_note_author_roles).

create or replace function public.point_note_authors(p_match_id uuid)
returns table (user_id uuid, display_name text, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id,
         nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
         u.avatar_path
    from public.point_notes n
    join public.points p on p.id = n.point_id
    join public.users u on u.id = n.author_id
   where p.match_id = p_match_id
     and (select public.point_in_my_workspace(
           (select q.id from public.points q
             where q.match_id = p_match_id limit 1)));
$$;

create or replace function public.point_note_author_roles(p_match_id uuid)
returns table (user_id uuid, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id,
         case
           when m.program_id is not null then pm.role
           when u.id = m.created_by then 'owner'
         end
    from public.point_notes n
    join public.points p on p.id = n.point_id
    join public.users u on u.id = n.author_id
    join public.matches m on m.id = p.match_id
    left join public.program_members pm
           on pm.program_id = m.program_id
          and pm.user_id = u.id
   where p.match_id = p_match_id
     and (select public.point_in_my_workspace(
           (select q.id from public.points q
             where q.match_id = p_match_id limit 1)));
$$;
