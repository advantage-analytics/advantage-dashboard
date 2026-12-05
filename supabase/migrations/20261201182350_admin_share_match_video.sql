-- A platform admin may put the video on a match they uploaded.
--
-- Admins upload matches FOR programs they are not members of. The team rule
-- (20261012065311) knows only the program's staff, and its players once the
-- program allows it, so an admin's own upload could be shared but never with
-- its video.
--
-- One arm added: `is_admin()` (`users.is_admin`, which no account can set on
-- itself). Every arm still sits behind `can_share_match`, so an admin must
-- have uploaded the match or sit in it, and must still be able to read it:
-- the flag is not a pass to anyone else's match. Everything else in the body
-- is the live definition.
--
-- `set_match_share_video` asks this function and follows. The public page's
-- own re-check is `sharedVideoAllowed` (src/lib/data/match-share-format.ts),
-- which states the same rule for an explicit user: change both together.
--
-- `create or replace` keeps the owner; the grants are restated.

create or replace function public.can_share_match_video(p_match_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.matches m
    left join public.programs p on p.id = m.program_id
    where m.id = p_match_id
      and public.can_share_match(m.id)
      and (
        m.program_id is null
        or public.is_program_staff(m.program_id)
        or coalesce(p.players_can_share_video, false)
        or public.is_admin()
      )
  );
$$;

comment on function public.can_share_match_video(uuid) is
  'Who may put a match''s video on its public link, among those who may share the match (can_share_match): anyone on a personal match; on a team match the program''s staff, a platform admin, and the program''s players where players_can_share_video is on. sharedVideoAllowed() in the app restates this for the public page.';

revoke all on function public.can_share_match_video(uuid) from public, anon;
grant execute on function public.can_share_match_video(uuid) to authenticated, service_role;
