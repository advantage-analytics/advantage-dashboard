-- Affiliate program, T3: rate limit for typed checkout codes.
--
-- `POST /api/billing/checkout/code` checks a code someone types at checkout.
-- Codes are short and guessable, so after `CODE_REFUSALS_PER_HOUR` refused
-- codes in an hour an account is told to try later (board 2b, state 9;
-- src/lib/services/affiliates/code-attempts.ts). Only refusals are recorded. This repo had no
-- rate-limiting layer (see src/app/api/programs/search/route.ts); a table is
-- the one that holds across serverless instances.
--
-- Access: service role only. Rows older than a day are deleted by the
-- function on each attempt, so the table stays small.

create table public.affiliate_code_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index affiliate_code_attempts_user_time_idx
  on public.affiliate_code_attempts (user_id, attempted_at desc);

alter table public.affiliate_code_attempts enable row level security;
revoke all on public.affiliate_code_attempts from public, anon, authenticated;
grant all on public.affiliate_code_attempts to service_role;

-- Whether the account is under the limit; with p_record, also record one
-- refusal (counted before it is recorded). Atomic per account (advisory lock).
create or replace function public.take_affiliate_code_attempt(
  p_user_id uuid,
  p_limit integer,
  p_window interval,
  p_record boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('affiliate_code:' || p_user_id::text, 0));
  delete from public.affiliate_code_attempts
   where user_id = p_user_id and attempted_at < now() - interval '1 day';
  select count(*) into v_count
    from public.affiliate_code_attempts
   where user_id = p_user_id and attempted_at > now() - p_window;
  if p_record then
    insert into public.affiliate_code_attempts (user_id) values (p_user_id);
  end if;
  return v_count < p_limit;
end;
$function$;

revoke all on function public.take_affiliate_code_attempt(uuid, integer, interval, boolean)
  from public, anon, authenticated;
grant execute on function public.take_affiliate_code_attempt(uuid, integer, interval, boolean)
  to service_role;
