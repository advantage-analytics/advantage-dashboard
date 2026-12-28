-- Match playlists: a named set of points from ONE match, watched in that
-- match's Video tab (work/saved-point-folders/02_design/output/design.md).
--
--   * match_playlists       one row per playlist: its match, a name, one note
--                           of its own, and `visible_to_players`, the eye in
--                           the match rail. A new playlist starts hidden.
--   * match_playlist_items  which points it holds. No position: the list
--                           orders by the point's place in the match.
--
-- Who may do what (every policy `to authenticated`):
--
--   WRITE a playlist and its items: the match's program staff (owner, coach,
--   staff) on a team match; the match's creator on a personal one
--   (`program_id is null`). A player never writes, even on a match they
--   uploaded to the team.
--
--   READ: whoever may write it. Also, once `visible_to_players` is on, the
--   match's workspace: its creator, or a member of its program. A hidden
--   playlist is not readable by a player at all, so this one piece of hiding
--   is enforced here and not only on screen. Scouting film has no player
--   audience, so the eye opens nothing on a scouting match.
--
--   Items follow their playlist for reads and for writes.
--
-- The workspace, not everyone who can see the match: `visible_match_ids()`
-- also admits a user who claimed the OPPONENT's player profile on a
-- team-uploaded match, and a coach's playlist must not reach the other side
-- of the net (the 2026-11-04 notes review). So the rules below are written
-- over `matches` with the membership helpers (`user_program_ids()`,
-- `is_program_staff()`), and that function is never called.
--
-- Set-based on purpose. Each policy is `match_id in (select …)` over the
-- caller's own matches: the subquery does not depend on the row, so Postgres
-- builds it once per statement, and `is_program_staff()` runs once per program
-- the caller belongs to, never once per playlist or per match. The subqueries
-- on `matches` also run under the caller's own `matches` row security, which
-- can only narrow them.
--
-- Not on `anon`: the public share page reads through the service role.
--
-- One-shot, not re-runnable: it fails on an existing object and hides no
-- divergent schema.
--
-- Rollback, in this order: the function add_match_playlist_points(uuid,
-- uuid[]); the tables match_playlist_items, match_playlists; then the
-- functions match_playlist_items_touch_playlist(),
-- match_playlist_items_same_match(), match_playlists_stamp().

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. match_playlists
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_playlists (
  id                 uuid primary key default gen_random_uuid(),
  match_id           uuid not null references public.matches (id) on delete cascade,
  name               text not null check (char_length(btrim(name)) between 1 and 60),
  note               text check (note is null or char_length(btrim(note)) <= 600),
  visible_to_players boolean not null default false,
  created_by         uuid default auth.uid() references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table public.match_playlists is
  'A named set of points from one match, shown under Video in the match rail. Written by the match''s program staff (team) or its creator (personal); read by the match''s workspace only once visible_to_players is on.';
comment on column public.match_playlists.visible_to_players is
  'The eye in the match rail. False hides the playlist from players in row security, not only on screen.';
comment on column public.match_playlists.updated_at is
  'Server-kept: moves on every update of the row and whenever its items change.';

-- Every foreign key is indexed: match_id for the cascade and the rail's list,
-- created_by so deleting a user does not scan the table to null it.
create index match_playlists_match_id_idx on public.match_playlists (match_id);
create index match_playlists_created_by_idx on public.match_playlists (created_by);

-- `updated_at` is the server's fact, and a playlist never changes match (its
-- items would all be in the wrong one). `created_by` is left alone here: the
-- column grant keeps clients off it, and pinning it would undo the foreign
-- key's own `set null` when a user is deleted.
create function public.match_playlists_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  new.match_id := old.match_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.match_playlists_stamp() from public, anon, authenticated;

create trigger match_playlists_stamp
  before update on public.match_playlists
  for each row execute function public.match_playlists_stamp();

alter table public.match_playlists enable row level security;

revoke all on public.match_playlists from public, anon, authenticated;
grant select, insert, delete on public.match_playlists to authenticated;
grant update (name, note, visible_to_players) on public.match_playlists to authenticated;
grant all on public.match_playlists to service_role;

create policy "Playlist writers, and the workspace once it is shown, read playlists"
  on public.match_playlists for select to authenticated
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
    or (
      visible_to_players
      and match_id in (
        select m.id
          from public.matches m
         where not m.scouting
           and (
             m.created_by = (select auth.uid())
             or m.program_id in (select public.user_program_ids())
           )
      )
    )
  );

create policy "Program staff and personal owners create playlists"
  on public.match_playlists for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and match_id in (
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

create policy "Program staff and personal owners edit playlists"
  on public.match_playlists for update to authenticated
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

create policy "Program staff and personal owners delete playlists"
  on public.match_playlists for delete to authenticated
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
-- 2. match_playlist_items
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_playlist_items (
  playlist_id uuid not null references public.match_playlists (id) on delete cascade,
  point_id    uuid not null references public.points (id) on delete cascade,
  added_by    uuid default auth.uid() references auth.users (id) on delete set null,
  added_at    timestamptz not null default now(),
  primary key (playlist_id, point_id)
);

comment on table public.match_playlist_items is
  'Playlist ↔ point. A point must belong to the playlist''s own match (trigger). Read and written by whoever may read or write the playlist.';

-- playlist_id is the primary key's leading column. The other two foreign keys
-- get their own index: point_id for the cascade when points are deleted or
-- re-derived, added_by for the `set null` when a user is deleted.
create index match_playlist_items_point_id_idx on public.match_playlist_items (point_id);
create index match_playlist_items_added_by_idx on public.match_playlist_items (added_by);

-- A playlist holds points of its own match only. SECURITY DEFINER so the rule
-- is the same for every caller: read under the caller's row security, a point
-- they cannot see and a point of another match would be told apart.
create function public.match_playlist_items_same_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.match_playlists pl
      join public.points p on p.match_id = pl.match_id
     where pl.id = new.playlist_id
       and p.id = new.point_id
  ) then
    raise exception 'A playlist only holds points from its own match.'
      using errcode = '23514',
            constraint = 'match_playlist_items_same_match';
  end if;
  return new;
end;
$$;

revoke execute on function public.match_playlist_items_same_match() from public, anon, authenticated;

create trigger match_playlist_items_same_match
  before insert or update of playlist_id, point_id on public.match_playlist_items
  for each row execute function public.match_playlist_items_same_match();

-- A playlist's `updated_at` also moves when its items change. One update per
-- statement, however many items it touched. SECURITY DEFINER because
-- `updated_at` is not a column `authenticated` may write; the value itself is
-- set by match_playlists_stamp(). When the playlist is going away in the same
-- statement (its own delete, or its match's) the row is already gone or about
-- to be, and this is a no-op.
create function public.match_playlist_items_touch_playlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    update public.match_playlists pl
       set updated_at = now()
     where pl.id in (
       select c.playlist_id from changed c
       union
       select o.playlist_id from moved_from o
     );
  else
    update public.match_playlists pl
       set updated_at = now()
     where pl.id in (select c.playlist_id from changed c);
  end if;
  return null;
end;
$$;

revoke execute on function public.match_playlist_items_touch_playlist() from public, anon, authenticated;

create trigger match_playlist_items_touch_on_insert
  after insert on public.match_playlist_items
  referencing new table as changed
  for each statement execute function public.match_playlist_items_touch_playlist();

create trigger match_playlist_items_touch_on_delete
  after delete on public.match_playlist_items
  referencing old table as changed
  for each statement execute function public.match_playlist_items_touch_playlist();

create trigger match_playlist_items_touch_on_update
  after update on public.match_playlist_items
  referencing old table as moved_from new table as changed
  for each statement execute function public.match_playlist_items_touch_playlist();

alter table public.match_playlist_items enable row level security;

revoke all on public.match_playlist_items from public, anon, authenticated;
grant select, insert, delete on public.match_playlist_items to authenticated;
grant all on public.match_playlist_items to service_role;

-- Reads follow the playlist: the subquery runs under the caller's own row
-- security on match_playlists, so it is exactly the playlists they may read.
create policy "Items are read with their playlist"
  on public.match_playlist_items for select to authenticated
  using (playlist_id in (select pl.id from public.match_playlists pl));

create policy "Playlist writers add items"
  on public.match_playlist_items for insert to authenticated
  with check (
    added_by = (select auth.uid())
    and playlist_id in (
      select pl.id
        from public.match_playlists pl
       where pl.match_id in (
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
  );

create policy "Playlist writers remove items"
  on public.match_playlist_items for delete to authenticated
  using (
    playlist_id in (
      select pl.id
        from public.match_playlists pl
       where pl.match_id in (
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
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Adding many points at once
-- ─────────────────────────────────────────────────────────────────────────────

-- "Add N to playlist" from a filter: one statement, however many points.
-- Returns how many were actually added, so the menu can say how many were
-- new. A point already in the playlist is skipped, and so is an id that is
-- not a point of the playlist's match.
--
-- SECURITY DEFINER, so it checks the caller itself, with the same rule as the
-- policies: the match's program staff on a team match, its creator on a
-- personal one. It has no signed-out or service-role use: with no user id it
-- refuses.
create function public.add_match_playlist_points(
  p_playlist_id uuid,
  p_point_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_match_id uuid;
  v_added integer;
begin
  if v_user_id is null then
    raise exception 'Sign in to change a playlist.' using errcode = '42501';
  end if;

  select pl.match_id
    into v_match_id
    from public.match_playlists pl
    join public.matches m on m.id = pl.match_id
   where pl.id = p_playlist_id
     and (
       (m.program_id is null and m.created_by = v_user_id)
       or (m.program_id is not null and public.is_program_staff(m.program_id))
     );

  -- One answer for "no such playlist" and "not yours to change", so the
  -- function does not say which playlist ids exist.
  if v_match_id is null then
    raise exception 'You cannot change this playlist.' using errcode = '42501';
  end if;

  with added as (
    insert into public.match_playlist_items (playlist_id, point_id, added_by)
    select p_playlist_id, p.id, v_user_id
      from public.points p
     where p.match_id = v_match_id
       and p.id = any (p_point_ids)
     order by p.id
    on conflict (playlist_id, point_id) do nothing
    returning 1
  )
  select count(*)::integer into v_added from added;

  return v_added;
end;
$$;

comment on function public.add_match_playlist_points(uuid, uuid[]) is
  'Adds points to a playlist in one statement and returns how many were new. Caller must be the match''s program staff (team) or creator (personal); points of another match and points already in are skipped.';

revoke execute on function public.add_match_playlist_points(uuid, uuid[]) from public, anon;
grant execute on function public.add_match_playlist_points(uuid, uuid[]) to authenticated, service_role;
