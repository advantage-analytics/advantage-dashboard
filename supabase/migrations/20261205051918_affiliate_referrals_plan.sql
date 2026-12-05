-- Settings › Affiliate (board 7) lists each referred player with their plan
-- ("Player", "Player Pro", "On Free") and counts how many are paying. The
-- affiliate reads with their own session, so the plan comes through the same
-- definer function as the name: still nothing else about the player.
--
-- A function's result columns can't change in place, so the view and the
-- function are dropped and made again, with the same grants.

drop view if exists public.affiliate_referrals;
drop function if exists affiliates_private.my_referrals();

create function affiliates_private.my_referrals()
returns table (
  affiliate_id  uuid,
  user_id       uuid,
  display_name  text,
  referred_at   timestamptz,
  plan          text,
  paying        boolean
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
         u.referred_at,
         coalesce(u.plan, 'free'),
         coalesce(u.plan, 'free') <> 'free' and u.plan_status = 'active'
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
  'The signed-in affiliate''s referred accounts (first name + last initial, '
  'plan, paying now). Rows come from affiliates_private.my_referrals().';

revoke all on public.affiliate_referrals from public, anon, authenticated;
grant select on public.affiliate_referrals to authenticated, service_role;
