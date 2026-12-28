-- match_check_beats: one row per person per match per minute spent in Check
-- match. What label_work_beats is to the labelling console, so the time a
-- player's own check takes can be set beside an analyst's.
--
--   select match_id, user_id, count(*) as minutes
--     from public.match_check_beats group by 1, 2;

create table public.match_check_beats (
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  minute timestamptz not null,
  primary key (match_id, user_id, minute)
);

-- Deleting a user cascades here; the primary key covers by match.
create index match_check_beats_user_idx
  on public.match_check_beats (user_id);

-- Service role only: no policy, and no grant to the API roles.
alter table public.match_check_beats enable row level security;
revoke all on public.match_check_beats from anon, authenticated;
grant select, insert, update, delete on public.match_check_beats to service_role;

-- Rollback: drop table if exists public.match_check_beats;
