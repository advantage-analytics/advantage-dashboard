-- What is new on a match: shared playlists and notes a person has not opened.
--
-- Read by the blue dots in the match rail and the points list, by the Activity
-- tray, and by the "shared a playlist" email. Also the chat on a playlist's
-- cover, and who has seen what you wrote. Six parts:
--
--   1. match_playlists.shared_at / shared_by: when the eye was last turned on,
--      and by whom. Server-kept. Playlists already shown keep null: they are
--      not news on the day this ships.
--   2. match_playlists.note_by / note_at: who first wrote the playlist's one
--      message, and when. Server-kept; editing the message moves neither.
--   3. match_playlist_notes: the replies under that message. Anyone who can
--      open the playlist in the match's workspace reads and writes them;
--      authors delete their own, program staff any. No edits.
--   4. match_playlist_views, point_note_views: what a person has opened. Own
--      rows only. match_note_readers() tells a writer, and nobody else, who has
--      seen the newest thing they wrote on a point or a cover.
--   5. match_news(): one read answering for a whole team (the tray) or for one
--      match (the dots), so the rule for "new" is written once.
--   6. shared_playlist_mail_due(): who is owed the email. Service role only.
--
-- The rule for a note: it is news to everyone in the match's program but its
-- author. To a player it stays silent while every playlist holding its point is
-- hidden from players, so a coach can prepare a playlist and share it once.
-- A note on a point in no playlist is news at once. A reply on a cover follows
-- its playlist.
--
-- Also the switch for the email, and the "seen" stamps of the What's new panel,
-- the playlist hint and Check match's first-time steps. Their column grants are
-- here too (20260914100000 made users' UPDATE grant a column list).
--
-- One-shot, not re-runnable. Rollback, in this order: the functions
-- shared_playlist_mail_due(), match_news(uuid, uuid), match_note_readers(uuid),
-- match_playlist_people(uuid); the tables point_note_views,
-- match_playlist_views, match_playlist_notes; the triggers
-- match_playlists_note_stamp and match_playlists_share_stamp and their
-- functions; the columns match_playlists.note_by, .note_at, .shared_at,
-- .shared_by, user_preferences.email_shared_playlists,
-- users.whats_new_seen_at, .playlist_hint_done_at, .check_match_tour_done_at;
-- the index point_notes_created_at_idx.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. When a playlist was shared
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.match_playlists
  add column shared_at timestamptz,
  add column shared_by uuid references auth.users (id) on delete set null;

comment on column public.match_playlists.shared_at is
  'Server-kept: when visible_to_players was last turned on. Null while hidden, and for playlists shown before 2026-12-24.';

create index match_playlists_shared_by_idx on public.match_playlists (shared_by);
create index match_playlists_shared_at_idx on public.match_playlists (shared_at)
  where shared_at is not null;

create function public.match_playlists_share_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.visible_to_players then
    new.shared_at := null;
    new.shared_by := null;
  elsif tg_op = 'INSERT' or not old.visible_to_players then
    new.shared_at := now();
    new.shared_by := (select auth.uid());
  end if;
  return new;
end;
$$;

revoke execute on function public.match_playlists_share_stamp() from public, anon, authenticated;

create trigger match_playlists_share_stamp
  before insert or update of visible_to_players on public.match_playlists
  for each row execute function public.match_playlists_share_stamp();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Who wrote the playlist's message
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.match_playlists
  add column note_by uuid references auth.users (id) on delete set null,
  add column note_at timestamptz;

comment on column public.match_playlists.note_by is
  'Server-kept: who first wrote `note`. An edit by someone else does not move it.';

create index match_playlists_note_by_idx on public.match_playlists (note_by);

-- The messages already written: their playlist's creator, the one person the
-- row records. Quietly, so updated_at stays when it last really changed.
alter table public.match_playlists disable trigger match_playlists_stamp;
update public.match_playlists
   set note_by = created_by, note_at = created_at
 where note is not null;
alter table public.match_playlists enable trigger match_playlists_stamp;

create function public.match_playlists_note_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.note is null then
    new.note_by := null;
    new.note_at := null;
  elsif tg_op = 'INSERT' or old.note is null then
    new.note_by := (select auth.uid());
    new.note_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.match_playlists_note_stamp() from public, anon, authenticated;

create trigger match_playlists_note_stamp
  before insert or update of note on public.match_playlists
  for each row execute function public.match_playlists_note_stamp();

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Replies on a playlist's cover
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_playlist_notes (
  id          uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references public.match_playlists (id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at  timestamptz not null default now()
);
comment on table public.match_playlist_notes is
  'The chat under a playlist''s one message, on its cover. Read and written by everyone in the match''s workspace who can open the playlist.';

create index match_playlist_notes_playlist_id_created_at_idx
  on public.match_playlist_notes (playlist_id, created_at);
create index match_playlist_notes_author_id_idx on public.match_playlist_notes (author_id);
create index match_playlist_notes_created_at_idx on public.match_playlist_notes (created_at);

alter table public.match_playlist_notes enable row level security;

-- The author and the time are the server's: neither column can be sent.
revoke all on public.match_playlist_notes from public, anon, authenticated;
grant select, delete on public.match_playlist_notes to authenticated;
grant insert (playlist_id, body) on public.match_playlist_notes to authenticated;
grant all on public.match_playlist_notes to service_role;

-- The subquery on match_playlists runs under the caller's own row security, so
-- it is exactly the playlists they may open: every one for staff, the shown
-- ones for a player. visible_match_ids() then leaves out a match held back
-- from players, as point_in_my_workspace() does for a point's notes.
create policy "Replies are read with their playlist"
  on public.match_playlist_notes for select to authenticated
  using (
    playlist_id in (
      select pl.id from public.match_playlists pl
       where pl.match_id in (select public.visible_match_ids())
    )
  );

create policy "Whoever can open a playlist replies on it"
  on public.match_playlist_notes for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and playlist_id in (
      select pl.id from public.match_playlists pl
       where pl.match_id in (select public.visible_match_ids())
    )
  );

create policy "Authors delete their own replies, program staff any"
  on public.match_playlist_notes for delete to authenticated
  using (
    author_id = (select auth.uid())
    or playlist_id in (
      select pl.id
        from public.match_playlists pl
        join public.matches m on m.id = pl.match_id
       where m.program_id in (
         select u.program_id
           from public.user_program_ids() as u (program_id)
          where public.is_program_staff(u.program_id)
       )
    )
  );

-- A name, a picture and a role for everyone who wrote on a cover or made its
-- playlist: public.users is own-row only (as point_note_authors). Only for
-- playlists the caller can open.
create function public.match_playlist_people(p_match_id uuid)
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

revoke execute on function public.match_playlist_people(uuid) from public, anon;
grant execute on function public.match_playlist_people(uuid) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. What a person has opened
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_playlist_views (
  user_id     uuid not null default auth.uid() references public.users (id) on delete cascade,
  playlist_id uuid not null references public.match_playlists (id) on delete cascade,
  opened_at   timestamptz not null default now(),
  primary key (user_id, playlist_id)
);
comment on table public.match_playlist_views is
  'When a person last opened a playlist: clears its blue dot. Own rows only.';
create index match_playlist_views_playlist_id_idx on public.match_playlist_views (playlist_id);

create table public.point_note_views (
  user_id  uuid not null default auth.uid() references public.users (id) on delete cascade,
  point_id uuid not null references public.points (id) on delete cascade,
  read_at  timestamptz not null default now(),
  -- False on the rows this file seeds: old notes are not news to anyone, but
  -- nobody was seen reading them.
  opened   boolean not null default true,
  primary key (user_id, point_id)
);
comment on table public.point_note_views is
  'When a person last read a point''s notes: clears its blue dot. Own rows only.';
create index point_note_views_point_id_idx on public.point_note_views (point_id);

alter table public.match_playlist_views enable row level security;
alter table public.point_note_views enable row level security;

revoke all on public.match_playlist_views, public.point_note_views from public, anon, authenticated;
grant select on public.match_playlist_views, public.point_note_views to authenticated;
grant all on public.match_playlist_views, public.point_note_views to service_role;

create policy "Users read their own playlist views"
  on public.match_playlist_views for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users read their own note views"
  on public.point_note_views for select to authenticated
  using (user_id = (select auth.uid()));

-- The only writers, and the time is the server's: a clock that runs slow in
-- the browser would leave a dot that never clears. SECURITY DEFINER, so each
-- checks the caller may read what they mark; anything else is skipped quietly.
create function public.mark_playlist_opened(p_playlist_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.match_playlist_views (user_id, playlist_id)
  select (select auth.uid()), pl.id
    from public.match_playlists pl
    join public.matches m on m.id = pl.match_id
    join public.program_members pm
      on pm.program_id = m.program_id and pm.user_id = (select auth.uid())
   where pl.id = p_playlist_id
     and (pm.role <> 'player' or pl.visible_to_players)
     and m.id in (select public.visible_match_ids())
  on conflict (user_id, playlist_id) do update set opened_at = now();
$$;

create function public.mark_point_notes_read(p_point_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.point_note_views (user_id, point_id)
  select (select auth.uid()), p_point_id
   where (select auth.uid()) is not null
     and public.point_in_my_workspace(p_point_id)
  on conflict (user_id, point_id) do update set read_at = now(), opened = true;
$$;

revoke execute on function public.mark_playlist_opened(uuid) from public, anon;
revoke execute on function public.mark_point_notes_read(uuid) from public, anon;
grant execute on function public.mark_playlist_opened(uuid) to authenticated, service_role;
grant execute on function public.mark_point_notes_read(uuid) to authenticated, service_role;

-- Notes that exist now count as read, so nobody's list lights up on the day
-- this ships. A player gets no row for a match they cannot read: its ids are
-- not theirs (20261223034815_match_report_views_hidden_matches.sql).
insert into public.point_note_views (user_id, point_id, opened)
select distinct u.id, n.point_id, false
  from public.point_notes n
  join public.points p on p.id = n.point_id
  join public.matches m on m.id = p.match_id
  join public.program_members pm on pm.program_id = m.program_id
  join public.users u on u.id = pm.user_id
 where pm.role <> 'player'
    or not (
      m.scouting
      or exists (
        select 1 from public.match_player_settings s
         where s.match_id = m.id and s.held_from_players
      )
    );

-- "Seen": who has opened a point's notes, or a playlist's cover, since the
-- newest thing the CALLER wrote there. It answers for the caller's own words
-- alone, so nobody learns what somebody else's reader has read.
create function public.match_note_readers(p_match_id uuid)
returns table (
  point_id uuid, playlist_id uuid, user_id uuid, display_name text, avatar_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  with on_points as (
    select n.point_id, max(n.created_at) as at
      from public.points p
      join public.point_notes n on n.point_id = p.id
     where p.match_id = p_match_id and n.author_id = (select auth.uid())
     group by n.point_id
  ),
  on_covers as (
    select pl.id as playlist_id,
           greatest(
             (select max(n.created_at) from public.match_playlist_notes n
               where n.playlist_id = pl.id and n.author_id = (select auth.uid())),
             case when pl.note_by = (select auth.uid()) then pl.note_at end
           ) as at
      from public.match_playlists pl
     where pl.match_id = p_match_id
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
     and p_match_id in (select public.visible_match_ids())
   order by s.at;
$$;

revoke execute on function public.match_note_readers(uuid) from public, anon;
grant execute on function public.match_note_readers(uuid) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. match_news
-- ─────────────────────────────────────────────────────────────────────────────

-- The tray asks for a team's recent notes, so the read starts from the date.
create index point_notes_created_at_idx on public.point_notes (created_at);

-- One of the two arguments: a program (the tray) or a match (the dots).
-- { "playlists": [...], "notes": [...] }, newest first, 30 days back.
--
-- SECURITY DEFINER because names and pictures come from public.users, where a
-- person reads only their own row. Everything else is narrowed by hand: the
-- caller must be a member of the match's program and able to read the match
-- (visible_match_ids(), which already leaves out scouting film and held matches
-- for players), and a player is told of a playlist only while it is shown.
--
-- `for_me` marks what belongs in a player's Activity: their own match, or an
-- answer to their own note. Staff are told of every match on their team. The
-- dots ignore it: anyone reading a match sees which of its points have a note
-- they have not read.
create function public.match_news(
  p_program_id uuid default null,
  p_match_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with scope as (
    select m.id, m.player1_name, m.player2_name, pm.role = 'player' as is_player,
           m.created_by = pm.user_id
             or m.player1_id in (select public.my_player_ids())
             or m.player2_id in (select public.my_player_ids()) as mine,
           m.player2_id in (select public.my_player_ids())
             and m.player1_id is distinct from pm.user_id as seat_two
      from public.matches m
      join public.program_members pm
        on pm.program_id = m.program_id and pm.user_id = (select auth.uid())
     where (p_program_id is not null or p_match_id is not null)
       and (p_program_id is null or m.program_id = p_program_id)
       and (p_match_id is null or m.id = p_match_id)
       and m.id in (select public.visible_match_ids())
  ),
  shared as (
    select pl.id, pl.name, pl.match_id, pl.shared_at,
           coalesce(pl.shared_by, pl.created_by) as actor_id,
           coalesce(v.opened_at >= pl.shared_at, false) as opened,
           s.player1_name, s.player2_name, s.mine, s.seat_two
      from public.match_playlists pl
      join scope s on s.id = pl.match_id and s.is_player
      left join public.match_playlist_views v
        on v.playlist_id = pl.id and v.user_id = (select auth.uid())
     where pl.visible_to_players
       and pl.shared_at >= now() - interval '30 days'
       and pl.shared_by is distinct from (select auth.uid())
     order by pl.shared_at desc
     limit 50
  ),
  noted as (
    select n.id, n.point_id, null::uuid as playlist_id, n.author_id, n.body,
           n.created_at, p.match_id,
           coalesce(v.read_at >= n.created_at, false) as read,
           coalesce(
             (select array_agg(pl.id)
                from public.match_playlist_items i
                join public.match_playlists pl on pl.id = i.playlist_id
                left join public.match_playlist_views o
                  on o.playlist_id = pl.id and o.user_id = (select auth.uid())
               where i.point_id = n.point_id
                 and (not s.is_player or pl.visible_to_players)
                 and (o.opened_at is null or o.opened_at < n.created_at)),
             '{}'
           ) as playlist_ids,
           exists (
             select 1 from public.point_notes mine
              where mine.point_id = n.point_id
                and mine.author_id = (select auth.uid())
                and mine.created_at < n.created_at
           ) as replied,
           s.is_player, s.mine, s.seat_two, s.player1_name, s.player2_name
      from public.point_notes n
      join public.points p on p.id = n.point_id
      join scope s on s.id = p.match_id
      left join public.point_note_views v
        on v.point_id = n.point_id and v.user_id = (select auth.uid())
     where n.created_at >= now() - interval '30 days'
       and n.author_id <> (select auth.uid())
       and (
         not s.is_player
         or exists (
           select 1 from public.match_playlist_items i
             join public.match_playlists pl on pl.id = i.playlist_id
            where i.point_id = n.point_id and pl.visible_to_players
         )
         or not exists (
           select 1 from public.match_playlist_items i
            where i.point_id = n.point_id
         )
       )
     order by n.created_at desc
     limit 200
  ),
  -- A reply on a cover: read once the playlist is opened after it.
  replied as (
    select n.id, null::uuid as point_id, n.playlist_id, n.author_id, n.body,
           n.created_at, pl.match_id,
           coalesce(o.opened_at >= n.created_at, false) as read,
           case when coalesce(o.opened_at >= n.created_at, false) then '{}'
                else array[pl.id] end as playlist_ids,
           coalesce(pl.note_by = (select auth.uid()), false) or exists (
             select 1 from public.match_playlist_notes mine
              where mine.playlist_id = n.playlist_id
                and mine.author_id = (select auth.uid())
                and mine.created_at < n.created_at
           ) as replied,
           s.is_player, s.mine, s.seat_two, s.player1_name, s.player2_name
      from public.match_playlist_notes n
      join public.match_playlists pl on pl.id = n.playlist_id
      join scope s on s.id = pl.match_id
      left join public.match_playlist_views o
        on o.playlist_id = pl.id and o.user_id = (select auth.uid())
     where n.created_at >= now() - interval '30 days'
       and n.author_id <> (select auth.uid())
       and (not s.is_player or pl.visible_to_players)
     order by n.created_at desc
     limit 200
  )
  select jsonb_build_object(
    'playlists', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'name', x.name, 'match_id', x.match_id,
               'at', x.shared_at, 'read', x.opened, 'for_me', x.mine,
               'seat_two', x.seat_two,
               'point_count', (select count(*) from public.match_playlist_items i
                                where i.playlist_id = x.id),
               'player1_name', x.player1_name, 'player2_name', x.player2_name,
               'actor_id', x.actor_id,
               'actor_name', nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
               'actor_avatar_path', u.avatar_path
             ) order by x.shared_at desc)
        from shared x
        left join public.users u on u.id = x.actor_id
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'point_id', x.point_id, 'playlist_id', x.playlist_id,
               'match_id', x.match_id,
               'body', left(x.body, 200), 'at', x.created_at, 'read', x.read,
               'for_me', not x.is_player or x.mine or x.replied,
               'seat_two', x.seat_two,
               'replied', x.replied, 'playlist_ids', to_jsonb(x.playlist_ids),
               'player1_name', x.player1_name, 'player2_name', x.player2_name,
               'actor_id', x.author_id,
               'actor_name', nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
               'actor_avatar_path', u.avatar_path
             ) order by x.created_at desc)
        from (select * from noted union all select * from replied) x
        left join public.users u on u.id = x.author_id
    ), '[]'::jsonb)
  );
$$;

comment on function public.match_news(uuid, uuid) is
  'Shared playlists and notes new to the caller, for one program or one match: the Activity tray and the match report''s blue dots.';

revoke execute on function public.match_news(uuid, uuid) from public, anon;
grant execute on function public.match_news(uuid, uuid) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. The "shared a playlist" email
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.user_preferences
  add column email_shared_playlists boolean not null default true;

-- Who is owed one, one row per person per match. Ten minutes after the eye was
-- turned on, so an eye turned off again sends nothing and several playlists
-- shared together make one email. Never twice for a match
-- (notification_sends 'playlist_shared:<match>:<user>'), never to someone who
-- has already opened it, and only to the player the match is about.
create function public.shared_playlist_mail_due()
returns table (
  match_id uuid,
  user_id uuid,
  email text,
  playlist_id uuid,
  playlist_names text[],
  point_count integer,
  sharer_name text,
  opponent_name text,
  match_date timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with due as (
    select pl.id, pl.name, pl.match_id, pl.shared_at,
           coalesce(pl.shared_by, pl.created_by) as sharer_id, pm.user_id,
           (select count(*)::integer from public.match_playlist_items i
             where i.playlist_id = pl.id) as points,
           -- The other player's name: the first one's when this player sits second.
           case
             when m.player1_id = pm.user_id or exists (
               select 1 from public.program_players pp
                where pp.id = m.player1_id
                  and pp.claimed_by_user_id = pm.user_id
                  and pp.merged_into_id is null
             ) then m.player2_name
             else m.player1_name
           end as opponent_name,
           m.date as match_date
      from public.match_playlists pl
      join public.matches m on m.id = pl.match_id
      join public.program_members pm
        on pm.program_id = m.program_id and pm.role = 'player'
     where pl.visible_to_players
       and pl.shared_at between now() - interval '1 day' and now() - interval '10 minutes'
       and pl.shared_by is distinct from pm.user_id
       and not m.scouting
       and not exists (
         select 1 from public.match_player_settings s
          where s.match_id = m.id and s.held_from_players
       )
       and (
         pm.user_id in (m.player1_id, m.player2_id)
         or exists (
           select 1 from public.program_players pp
            where pp.id in (m.player1_id, m.player2_id)
              and pp.claimed_by_user_id = pm.user_id
              and pp.merged_into_id is null
         )
       )
       and exists (select 1 from public.match_playlist_items i where i.playlist_id = pl.id)
       and not exists (
         select 1 from public.match_playlist_views v
          where v.playlist_id = pl.id and v.user_id = pm.user_id
            and v.opened_at >= pl.shared_at
       )
       and not exists (
         select 1 from public.notification_sends sent
          where sent.dedupe_key = 'playlist_shared:' || pl.match_id || ':' || pm.user_id
       )
       and coalesce(
         (select up.email_shared_playlists from public.user_preferences up
           where up.user_id = pm.user_id), true)
  )
  select d.match_id, d.user_id, u.email,
         (array_agg(d.id order by d.shared_at desc))[1],
         array_agg(d.name order by d.shared_at desc),
         (array_agg(d.points order by d.shared_at desc))[1],
         (array_agg(nullif(btrim(concat_ws(' ', a.first_name, a.last_name)), '')
                    order by d.shared_at desc))[1],
         min(d.opponent_name), min(d.match_date)
    from due d
    join public.users u on u.id = d.user_id and nullif(btrim(u.email), '') is not null
    left join public.users a on a.id = d.sharer_id
   group by d.match_id, d.user_id, u.email;
$$;

revoke execute on function public.shared_playlist_mail_due() from public, anon, authenticated;
grant execute on function public.shared_playlist_mail_due() to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Seen once
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.users
  add column whats_new_seen_at timestamptz,
  add column playlist_hint_done_at timestamptz,
  add column check_match_tour_done_at timestamptz;

grant update (whats_new_seen_at, playlist_hint_done_at, check_match_tour_done_at)
  on public.users to authenticated;
