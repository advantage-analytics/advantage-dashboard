-- Which reports a person has opened, saved to their account.
--
-- The Matches list marks an unopened report with a blue dot. "Opened" lived in
-- the browser's localStorage alone, so a new device, a private window or
-- cleared site data brought every dot back.
--
-- One row per person per match, written when they open the report. Nobody
-- reads anyone else's: a coach cannot tell whether a player opened a report,
-- so nothing here says who has read what.
--
-- READ and INSERT are the caller's own rows, and an insert only for a match
-- they can read (visible_match_ids() states that rule; it is reused, not
-- repeated). No UPDATE or DELETE: opened stays opened. Rows go with the match
-- or the account.
--
-- The seed marks every match that exists now as opened, for its creator and
-- for each member of its program, so the list does not light up in full on the
-- day this ships. A match recorded later starts unopened.
--
-- One-shot, not re-runnable. Rollback: drop table public.match_report_views;

create table public.match_report_views (
  user_id   uuid not null default auth.uid() references public.users (id) on delete cascade,
  match_id  uuid not null references public.matches (id) on delete cascade,
  opened_at timestamptz not null default now(),
  primary key (user_id, match_id)
);

comment on table public.match_report_views is
  'Reports a person has opened: clears the unread dot on the Matches list. Own rows only.';

-- The primary key leads with user_id; a match delete looks rows up by match.
create index match_report_views_match_id_idx
  on public.match_report_views (match_id);

alter table public.match_report_views enable row level security;

revoke all on public.match_report_views from public, anon, authenticated;
grant select, insert on public.match_report_views to authenticated;
grant all on public.match_report_views to service_role;

create policy "Users read their own report views"
  on public.match_report_views for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users record their own report views"
  on public.match_report_views for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and match_id in (select public.visible_match_ids())
  );

insert into public.match_report_views (user_id, match_id)
select u.id, m.id
  from public.matches m
  join public.users u on u.id = m.created_by
union
select u.id, m.id
  from public.matches m
  join public.program_members pm on pm.program_id = m.program_id
  join public.users u on u.id = pm.user_id;
