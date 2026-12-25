-- Who has been shown what in the label console: its first-login tour and its
-- What's new card (`src/lib/labels/first-run.ts`). Null means not yet.
--
-- `users` takes UPDATE by column list, so both columns are named in the grant,
-- as `20261007061209_users_onboarding_tours_column_grants.sql` explains. The
-- own-row policy still scopes the write to the signed-in person's row.
--
-- Applied live 2026-12-25 as version 20261225071242.

alter table public.users
  add column if not exists label_tour_done_at timestamptz,
  add column if not exists label_news_seen_at timestamptz;

grant update (label_tour_done_at, label_news_seen_at)
  on public.users to authenticated;
