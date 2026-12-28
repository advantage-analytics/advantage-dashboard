-- A match's main idea: the one text on the All points cover in the Video tab,
-- the counterpart of match_playlists.note for the whole match. Four parts:
--
--   1. match_main_ideas: at most one row per match. No row means nothing is
--      written; clearing it deletes the row.
--   2. match_playlists.note_by / note_at now follow the last person to change
--      the words, as match_main_ideas does. The cover puts that name over the
--      text, so it must be the name of whoever wrote what is there. Before,
--      the first writer's name stayed over somebody else's edit.
--   3. match_playlist_people() also names who wrote the match's main idea.
--   4. match_note_readers() answers only while the caller can still open what
--      they wrote on. Before, somebody seated on a match but no longer in its
--      program went on learning who opened its points and playlists.
--
-- Who may do what (every policy `to authenticated`), as for match_playlists
-- (20261215120000), except that there is no eye:
--
--   WRITE: the match's program staff (owner, coach, staff) on a team match;
--   the match's creator on a personal one.
--   READ: whoever may write it, and every member of the match's program as
--   soon as it is saved. Not on scouting film, which has no player audience.
--   A match held from players stays unread too: the subqueries on `matches`
--   run under the caller's own row security, which can only narrow them.
--
-- The workspace, not everyone who can see the match: visible_match_ids() also
-- admits a user who claimed the opponent's player profile, so it is not used.
-- Not on `anon`, and a share link does not carry it.
--
-- One-shot, not re-runnable. Rollback: restore match_playlist_people(uuid),
-- match_note_readers(uuid) and match_playlists_note_stamp() from 20261225161204, then drop the table
-- match_main_ideas and the function match_main_ideas_stamp().

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. match_main_ideas
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_main_ideas (
  match_id   uuid primary key references public.matches (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 600),
  written_by uuid default auth.uid() references auth.users (id) on delete set null,
  written_at timestamptz not null default now()
);

comment on table public.match_main_ideas is
  'The one text on a match''s All points cover. Written by the match''s program staff (team) or its creator (personal); read by the match''s workspace as soon as it is saved.';
comment on column public.match_main_ideas.written_by is
  'Server-kept: who last changed `body`. Null once that user is deleted.';

create index match_main_ideas_written_by_idx on public.match_main_ideas (written_by);

-- The writer and the time are the server's facts, and an idea never changes
-- match. Clients hold a grant on match_id only so that an upsert can name it.
create function public.match_main_ideas_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.match_id := old.match_id;
  end if;
  if tg_op = 'INSERT' or new.body is distinct from old.body then
    new.written_by := (select auth.uid());
    new.written_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.match_main_ideas_stamp() from public, anon, authenticated;

create trigger match_main_ideas_stamp
  before insert or update on public.match_main_ideas
  for each row execute function public.match_main_ideas_stamp();

alter table public.match_main_ideas enable row level security;

revoke all on public.match_main_ideas from public, anon, authenticated;
grant select, delete on public.match_main_ideas to authenticated;
grant insert (match_id, body), update (match_id, body) on public.match_main_ideas to authenticated;
grant all on public.match_main_ideas to service_role;

create policy "The match's workspace reads its main idea"
  on public.match_main_ideas for select to authenticated
  using (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (
               select u.program_id
                 from public.user_program_ids() as u (program_id)
                where not m.scouting or public.is_program_staff(u.program_id)
             )
    )
  );

create policy "Program staff and personal owners write the main idea"
  on public.match_main_ideas for insert to authenticated
  with check (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (
               select u.program_id
                 from public.user_program_ids() as u (program_id)
                where public.is_program_staff(u.program_id)
             )
    )
  );

create policy "Program staff and personal owners edit the main idea"
  on public.match_main_ideas for update to authenticated
  using (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (
               select u.program_id
                 from public.user_program_ids() as u (program_id)
                where public.is_program_staff(u.program_id)
             )
    )
  )
  with check (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (
               select u.program_id
                 from public.user_program_ids() as u (program_id)
                where public.is_program_staff(u.program_id)
             )
    )
  );

create policy "Program staff and personal owners delete the main idea"
  on public.match_main_ideas for delete to authenticated
  using (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (
               select u.program_id
                 from public.user_program_ids() as u (program_id)
                where public.is_program_staff(u.program_id)
             )
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. A playlist's message is signed by who last changed it
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.match_playlists_note_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.note is null then
    new.note_by := null;
    new.note_at := null;
  elsif tg_op = 'INSERT' or new.note is distinct from old.note then
    new.note_by := (select auth.uid());
    new.note_at := now();
  end if;
  return new;
end;
$$;

comment on column public.match_playlists.note_by is
  'Server-kept: who last changed `note`.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. The names
-- ─────────────────────────────────────────────────────────────────────────────

-- 20261225161204's function, plus the main idea's writer under that table's
-- read rule. `create or replace` keeps its grants.
create or replace function public.match_playlist_people(p_match_id uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  with lists as (
    select pl.id, pl.created_by, pl.note_by, m.program_id, m.created_by as match_owner
      from public.match_playlists pl
      join public.matches m on m.id = pl.match_id
      left join public.program_members me
        on me.program_id = m.program_id and me.user_id = (select auth.uid())
     where pl.match_id = p_match_id
       and m.id in (select public.visible_match_ids())
       and case
             when m.program_id is null then m.created_by = (select auth.uid())
             else me.role is not null and (me.role <> 'player' or pl.visible_to_players)
           end
  ),
  people as (
    select l.created_by as id, l.program_id, l.match_owner from lists l
    union
    select l.note_by, l.program_id, l.match_owner from lists l
    union
    select n.author_id, l.program_id, l.match_owner
      from public.match_playlist_notes n join lists l on l.id = n.playlist_id
    union
    select i.written_by, m.program_id, m.created_by
      from public.match_main_ideas i
      join public.matches m on m.id = i.match_id
      left join public.program_members me
        on me.program_id = m.program_id and me.user_id = (select auth.uid())
     where i.match_id = p_match_id
       and m.id in (select public.visible_match_ids())
       and case
             when m.program_id is null then m.created_by = (select auth.uid())
             else me.role is not null and (me.role <> 'player' or not m.scouting)
           end
  )
  select u.id,
         nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
         u.avatar_path,
         case
           when p.program_id is not null then pm.role
           when u.id = p.match_owner then 'owner'
         end
    from people p
    join public.users u on u.id = p.id
    left join public.program_members pm
      on pm.program_id = p.program_id and pm.user_id = u.id;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Who has seen the caller's words
-- ─────────────────────────────────────────────────────────────────────────────

-- 20261225161204's function behind match_playlist_people()'s read rule: the
-- match's workspace, and for a player only playlists they are shown. `mine` is
-- empty for everyone else, so nothing is read.
create or replace function public.match_note_readers(p_match_id uuid)
returns table (
  point_id uuid, playlist_id uuid, user_id uuid, display_name text, avatar_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select m.id, coalesce(me.role = 'player', false) as as_player
      from public.matches m
      left join public.program_members me
        on me.program_id = m.program_id and me.user_id = (select auth.uid())
     where m.id = p_match_id
       and m.id in (select public.visible_match_ids())
       and case
             when m.program_id is null then m.created_by = (select auth.uid())
             else me.role is not null
           end
  ),
  on_points as (
    select n.point_id, max(n.created_at) as at
      from mine
      join public.points p on p.match_id = mine.id
      join public.point_notes n on n.point_id = p.id
     where n.author_id = (select auth.uid())
     group by n.point_id
  ),
  on_covers as (
    select pl.id as playlist_id,
           greatest(
             (select max(n.created_at) from public.match_playlist_notes n
               where n.playlist_id = pl.id and n.author_id = (select auth.uid())),
             case when pl.note_by = (select auth.uid()) then pl.note_at end
           ) as at
      from mine
      join public.match_playlists pl on pl.match_id = mine.id
     where pl.visible_to_players or not mine.as_player
  ),
  seen as (
    select o.point_id, null::uuid as playlist_id, v.user_id, v.read_at as at
      from on_points o
      join public.point_note_views v
        on v.point_id = o.point_id and v.opened and v.read_at >= o.at
    union all
    select null::uuid, o.playlist_id, v.user_id, v.opened_at
      from on_covers o
      join public.match_playlist_views v
        on v.playlist_id = o.playlist_id and v.opened_at >= o.at
  )
  select s.point_id, s.playlist_id, u.id,
         nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
         u.avatar_path
    from seen s
    join public.users u on u.id = s.user_id
   where s.user_id <> (select auth.uid())
   order by s.at;
$$;
