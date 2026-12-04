-- Affiliate program, T3: rate limit for typed checkout codes.
--
-- `POST /api/billing/checkout/code` checks a code someone types at checkout.
-- Codes are short and guessable, so each signed-in account gets a fixed
-- number of tries per hour (`CODE_ATTEMPTS_PER_HOUR` in
-- src/lib/services/affiliates/code-attempts.ts). This repo had no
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

-- Record one attempt and say whether it is within the limit. Atomic per
-- account (advisory lock), so parallel requests cannot all slip under it.
create or replace function public.take_affiliate_code_attempt(
  p_user_id uuid,
  p_limit integer,
  p_window interval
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
  if v_count >= p_limit then
    return false;
  end if;
  insert into public.affiliate_code_attempts (user_id) values (p_user_id);
  return true;
end;
$function$;

revoke all on function public.take_affiliate_code_attempt(uuid, integer, interval)
  from public, anon, authenticated;
grant execute on function public.take_affiliate_code_attempt(uuid, integer, interval)
  to service_role;
