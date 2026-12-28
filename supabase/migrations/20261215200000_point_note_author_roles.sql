-- The team role of each note author on one match, for the fullscreen room:
-- the latest staff note, and "· Coach" beside a name.
--
-- A sibling of point_note_authors(uuid), not a change to it: giving that
-- function another result column means dropping and recreating it. This file
-- only adds. It changes no existing object.
--
-- One row per author of a note on the match's points, with:
--
--   * a team match (`program_id` set): the author's `program_members` role in
--     THAT program ('owner', 'coach', 'staff' or 'player'), or null when they
--     are not a member of it (a member who has since left, say). A role they
--     hold in some other program is never returned.
--   * a personal match (`program_id` null): 'owner' for the match's creator,
--     null for anyone else.
--
-- Who gets rows: exactly who point_note_authors() answers. It is built on the
-- same join, and every row passes point_in_my_workspace() on the note's own
-- point, so a caller learns the role only of an author whose note they can
-- already read. Outside the match's workspace it returns nothing, and so it
-- does with no user id (signed out, or the service role on its own).
--
-- SECURITY DEFINER because `program_members` row security shows a player only
-- their own row, so a player could not otherwise see that a note is a coach's.
-- (program_id, user_id) is unique on `program_members`, so the left join adds
-- no rows and each author comes back once.
--
-- Not on `anon`.
--
-- One-shot, not re-runnable: `create function` fails on an existing object and
-- replaces nothing.
--
-- Rollback: drop function public.point_note_author_roles(uuid);

create function public.point_note_author_roles(p_match_id uuid)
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
     and public.point_in_my_workspace(p.id);
$$;

comment on function public.point_note_author_roles(uuid) is
  'One row per author of a note on the match''s points: their program_members role in the match''s program, ''owner'' for the creator of a personal match, null otherwise. Rows only for points the caller''s workspace can read (point_in_my_workspace), as point_note_authors does.';

revoke execute on function public.point_note_author_roles(uuid) from public, anon;
grant execute on function public.point_note_author_roles(uuid) to authenticated, service_role;
