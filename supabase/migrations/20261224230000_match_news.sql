-- What is new on a match: shared playlists and notes a person has not opened.
--
-- Read by the blue dots in the match rail and the points list, by the Activity
-- tray, and by the "shared a playlist" email. Four parts:
--
--   1. match_playlists.shared_at / shared_by: when the eye was last turned on,
--      and by whom. Server-kept. Playlists already shown keep null: they are
--      not news on the day this ships.
--   2. match_playlist_views, point_note_views: what a person has opened. Own
--      rows only, as match_report_views: a coach cannot tell who has read what.
--   3. match_news(): one read answering for a whole team (the tray) or for one
--      match (the dots), so the rule for "new" is written once.
--   4. shared_playlist_mail_due(): who is owed the email. Service role only.
--
-- The rule for a note: it is news to everyone in the match's program but its
-- author. To a player it stays silent while every playlist holding its point is
-- hidden from players, so a coach can prepare a playlist and share it once.
-- A note on a point in no playlist is news at once.
--
-- Also the switch for the email, and the "seen" stamps of the What's new panel,
-- the playlist hint and Check match's first-time steps. Their column grants are
-- here too (20260914100000 made users' UPDATE grant a column list).
--
-- One-shot, not re-runnable. Rollback, in this order: the functions
-- shared_playlist_mail_due(), match_news(uuid, uuid); the tables
-- point_note_views, match_playlist_views; the trigger
-- match_playlists_share_stamp and its function; the columns
-- match_playlists.shared_at, .shared_by, user_preferences.email_shared_playlists,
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
-- 2. What a person has opened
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
  on conflict (user_id, point_id) do update set read_at = now();
$$;

revoke execute on function public.mark_playlist_opened(uuid) from public, anon;
revoke execute on function public.mark_point_notes_read(uuid) from public, anon;
grant execute on function public.mark_playlist_opened(uuid) to authenticated, service_role;
grant execute on function public.mark_point_notes_read(uuid) to authenticated, service_role;

-- Notes that exist now count as read, so nobody's list lights up on the day
-- this ships. A player gets no row for a match they cannot read: its ids are
-- not theirs (20261223034815_match_report_views_hidden_matches.sql).
insert into public.point_note_views (user_id, point_id)
select distinct u.id, n.point_id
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. match_news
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
    select n.id, n.point_id, n.author_id, n.body, n.created_at, p.match_id,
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
               'id', x.id, 'point_id', x.point_id, 'match_id', x.match_id,
               'body', left(x.body, 200), 'at', x.created_at, 'read', x.read,
               'for_me', not x.is_player or x.mine or x.replied,
               'seat_two', x.seat_two,
               'replied', x.replied, 'playlist_ids', to_jsonb(x.playlist_ids),
               'player1_name', x.player1_name, 'player2_name', x.player2_name,
               'actor_id', x.author_id,
               'actor_name', nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
               'actor_avatar_path', u.avatar_path
             ) order by x.created_at desc)
        from noted x
        left join public.users u on u.id = x.author_id
    ), '[]'::jsonb)
  );
$$;

comment on function public.match_news(uuid, uuid) is
  'Shared playlists and notes new to the caller, for one program or one match: the Activity tray and the match report''s blue dots.';

revoke execute on function public.match_news(uuid, uuid) from public, anon;
grant execute on function public.match_news(uuid, uuid) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. The "shared a playlist" email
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
-- 5. Seen once
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.users
  add column whats_new_seen_at timestamptz,
  add column playlist_hint_done_at timestamptz,
  add column check_match_tour_done_at timestamptz;

grant update (whats_new_seen_at, playlist_hint_done_at, check_match_tour_done_at)
  on public.users to authenticated;
