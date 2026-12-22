-- Flag a point: the one correction on a match Advantage has verified.
--
-- A verified match is never edited by its owner. Somebody who can read it
-- (its owner, a coach, a player) may say "this point looks wrong", with a
-- short note, and that lands in a list an admin works through. Nothing here
-- promises a reply: the flag is a pointer for us, not a ticket.
--
-- The point's place is copied onto the row (set, game, number, video time):
-- an analyst's publish or a rebuild replaces a match's points, and the flag
-- must still say where to look once its point's id is gone.
--
-- Clients only READ their own flags. Every write goes through the server
-- (service role), after it has checked the caller can read the match and
-- that the match is verified.

create table public.point_flags (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  point_id uuid references public.points (id) on delete set null,
  flagged_by uuid not null references public.users (id) on delete cascade,
  set_number integer,
  game_number integer,
  point_number integer,
  video_time numeric,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.users (id) on delete set null
);

comment on table public.point_flags is
  'A reader''s flag on one point of a verified match, for an admin to look at. Written by the server only.';

-- One open flag per person per point: flagging twice is the same flag.
create unique index point_flags_one_open_per_person
  on public.point_flags (point_id, flagged_by)
  where resolved_at is null and point_id is not null;
create index point_flags_match_id_idx on public.point_flags (match_id);
create index point_flags_flagged_by_idx on public.point_flags (flagged_by);
create index point_flags_point_id_idx on public.point_flags (point_id);
create index point_flags_resolved_by_idx on public.point_flags (resolved_by);
-- The admin list: what is still open, oldest first.
create index point_flags_open_idx
  on public.point_flags (created_at)
  where resolved_at is null;

alter table public.point_flags enable row level security;

revoke all on table public.point_flags from anon, authenticated;
grant select on table public.point_flags to authenticated;

create policy point_flags_select_own
  on public.point_flags
  for select
  to authenticated
  using (flagged_by = (select auth.uid()));
