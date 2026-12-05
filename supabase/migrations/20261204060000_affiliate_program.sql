-- Affiliate + referral program, T1: data model and row security.
-- Plan: docs/plans/affiliate-program.md ("Data model"). Design approved by Cj
-- on 2026-12-03.
--
-- * `affiliates`: one row per code. Coaches and creators are made by an admin;
--   player-type rows are made on demand for a player's invite link.
-- * `users.referred_by_affiliate_id` / `referred_at`: who referred an account.
--   Written by the server only (service role) at account creation, and write
--   once: a trigger refuses any change after it is set, for every role. No
--   UPDATE grant to `authenticated`, so a player can never set their own code.
-- * `affiliate_commissions`: one row per paid Stripe invoice
--   (`stripe_invoice_id` unique), so a replayed webhook writes nothing new.
-- * `video_credits.referral_grant_key`: each side of a player invite gets its
--   bonus hour once (`ref:<user_id>:invitee`, `ref:<user_id>:inviter`).
--
-- Access: admins (`public.is_admin()`) read and write everything. An
-- affiliate reads only their own `affiliates` row and its commissions. No
-- non-admin write policy. Referred players' names reach an affiliate only
-- through `affiliates_private.my_referrals()` (first name + last initial),
-- read through the `public.affiliate_referrals` view.

-- ---------------------------------------------------------------------------
-- affiliates
-- ---------------------------------------------------------------------------

create table public.affiliates (
  id                       uuid primary key default gen_random_uuid(),
  -- The affiliate's own Advantage account, when they have one. Settings ›
  -- Affiliate shows when an active row has user_id = auth.uid().
  user_id                  uuid unique references public.users (id) on delete set null,
  name                     text not null,
  email                    text,
  code                     text not null check (code ~ '^[A-Za-z0-9_-]{2,40}$'),
  type                     text not null check (type in ('coach', 'creator', 'player')),
  -- Coach pay: rate_bps of each paid invoice for 12 months; higher_rate_bps
  -- once higher_rate_threshold referred players are paying.
  rate_bps                 integer check (rate_bps between 0 and 10000),
  higher_rate_bps          integer check (higher_rate_bps between 0 and 10000),
  higher_rate_threshold    integer check (higher_rate_threshold > 0),
  -- Creator pay: a flat fee per referred plan, on its 2nd paid invoice.
  bounty_player_cents      integer check (bounty_player_cents >= 0),
  bounty_player_pro_cents  integer check (bounty_player_pro_cents >= 0),
  -- A rate cut waits 30 days: {"rate_bps":..,"higher_rate_bps":..,"starts_at":..}.
  -- The approval cron applies it when due.
  pending_rate_change      jsonb check (pending_rate_change is null
                                        or jsonb_typeof(pending_rate_change) = 'object'),
  active                   boolean not null default true,
  stripe_account_id        text unique,
  notes                    text,
  created_at               timestamptz not null default now()
);

comment on table public.affiliates is
  'Affiliate and invite codes (docs/plans/affiliate-program.md). Admins write; '
  'an affiliate reads their own row.';

create unique index affiliates_code_lower_key on public.affiliates (lower(code));

-- ---------------------------------------------------------------------------
-- users: who referred this account
-- ---------------------------------------------------------------------------

alter table public.users
  add column referred_by_affiliate_id uuid
    references public.affiliates (id) on delete restrict,
  add column referred_at timestamptz;

create index users_referred_by_affiliate_idx
  on public.users (referred_by_affiliate_id)
  where referred_by_affiliate_id is not null;

comment on column public.users.referred_by_affiliate_id is
  'The affiliate whose ?ref= code this account signed up with. Server-written '
  'at account creation, write once (users_referral_write_once).';

-- Column-scoped UPDATE on users: these columns are deliberately not granted
-- to `authenticated`. The revoke is a no-op today and keeps it that way if a
-- table-level grant is ever added back.
revoke update (referred_by_affiliate_id, referred_at)
  on public.users from public, anon, authenticated;

create or replace function public.users_referral_write_once()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.referred_by_affiliate_id is not null
     and (new.referred_by_affiliate_id is distinct from old.referred_by_affiliate_id
          or new.referred_at is distinct from old.referred_at) then
    raise exception 'users.referred_by_affiliate_id is write-once'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke all on function public.users_referral_write_once()
  from public, anon, authenticated;

create trigger users_referral_write_once
  before update of referred_by_affiliate_id, referred_at on public.users
  for each row execute function public.users_referral_write_once();

-- ---------------------------------------------------------------------------
-- affiliate_commissions
-- ---------------------------------------------------------------------------

create table public.affiliate_commissions (
  id                    uuid primary key default gen_random_uuid(),
  affiliate_id          uuid not null references public.affiliates (id) on delete restrict,
  -- Kept when the referred account is deleted: the commission was earned.
  referred_user_id      uuid references public.users (id) on delete set null,
  stripe_invoice_id     text not null unique,
  plan                  text not null,
  invoice_amount_cents  integer not null check (invoice_amount_cents >= 0),
  rate_bps              integer check (rate_bps between 0 and 10000),
  commission_cents      integer not null check (commission_cents >= 0),
  status                text not null default 'pending'
                        check (status in ('pending', 'approved', 'paid', 'void')),
  approved_at           timestamptz,
  paid_at               timestamptz,
  stripe_transfer_id    text,
  voided_reason         text,
  created_at            timestamptz not null default now()
);

comment on table public.affiliate_commissions is
  'One row per paid invoice of a referred account. pending -> approved after '
  '60 days (cron) -> paid (Connect transfer); void on refund or dispute.';

create index affiliate_commissions_affiliate_status_idx
  on public.affiliate_commissions (affiliate_id, status);
create index affiliate_commissions_referred_user_idx
  on public.affiliate_commissions (referred_user_id);

-- ---------------------------------------------------------------------------
-- video_credits: one bonus hour per side of a player invite
-- ---------------------------------------------------------------------------

alter table public.video_credits
  add column referral_grant_key text unique;

comment on column public.video_credits.referral_grant_key is
  'Set on player-invite bonus grants (ref:<user_id>:invitee|inviter) so each is '
  'granted once.';

-- ---------------------------------------------------------------------------
-- Row security
-- ---------------------------------------------------------------------------

alter table public.affiliates enable row level security;
alter table public.affiliate_commissions enable row level security;

revoke all on public.affiliates, public.affiliate_commissions
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.affiliates, public.affiliate_commissions to authenticated;
grant all on public.affiliates, public.affiliate_commissions to service_role;

create policy affiliates_admin_all on public.affiliates
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy affiliates_select_own on public.affiliates
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy affiliate_commissions_admin_all on public.affiliate_commissions
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy affiliate_commissions_select_own on public.affiliate_commissions
  for select to authenticated
  using (
    affiliate_id in (
      select a.id from public.affiliates a where a.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- Referred players' names, for the affiliate who referred them
-- ---------------------------------------------------------------------------

create schema if not exists affiliates_private;
revoke all on schema affiliates_private from public, anon, authenticated;
grant usage on schema affiliates_private to authenticated, service_role;

-- The caller's referred accounts, as first name + last initial. An admin sees
-- every affiliate's. Nothing else about the player is returned.
create or replace function affiliates_private.my_referrals()
returns table (
  affiliate_id  uuid,
  user_id       uuid,
  display_name  text,
  referred_at   timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select u.referred_by_affiliate_id,
         u.id,
         trim(both ' ' from
           coalesce(nullif(trim(u.first_name), ''), 'Player')
           || coalesce(' ' || upper(left(nullif(trim(u.last_name), ''), 1)) || '.', '')),
         u.referred_at
  from public.users u
  join public.affiliates a on a.id = u.referred_by_affiliate_id
  where a.user_id = (select auth.uid())
     or (select public.is_admin());
$function$;

revoke all on function affiliates_private.my_referrals() from public, anon;
grant execute on function affiliates_private.my_referrals()
  to authenticated, service_role;

create view public.affiliate_referrals
with (security_invoker = true) as
  select * from affiliates_private.my_referrals();

comment on view public.affiliate_referrals is
  'The signed-in affiliate''s referred accounts (first name + last initial). '
  'Rows come from affiliates_private.my_referrals().';

revoke all on public.affiliate_referrals from public, anon, authenticated;
grant select on public.affiliate_referrals to authenticated, service_role;
