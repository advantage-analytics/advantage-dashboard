-- Verify at upload, "$30 an hour on top of plan hours" (landing pricing).
--
-- A Player who turns on "Have a person verify this match" at upload paid for
-- one verified match at $35 an hour, and their own plan hours went unused:
-- a Player's hours are AI, and a verified upload could only spend verified
-- hours. The landing page says $30 an hour on top of plan hours.
--
-- A paid check is a new kind of video credit, 'check': it pays for a person's
-- time on one match and for no seconds of analysis. It is never summed with
-- AI or verified hours, since every reader and both functions below select
-- by kind.
--
--   1. reserve_plan_personal_quota: a Player's verified upload draws its
--      analysis from plan hours when a check credit covers the video and the
--      hours left cover it whole. The check is spent with a spend row, so a
--      failed analysis gives it back. Anything else is as before.
--   2. reconcile_processing_quota: a check's spend is left out of the refund.
--      It was counting every spend as seconds of analysis, so a check would
--      have been handed back whole once the vendor reported the real length.
--
-- Free's first match and every other path are unchanged.

alter table public.video_credits
  drop constraint video_credits_kind_check;
alter table public.video_credits
  add constraint video_credits_kind_check
  check (kind = any (array['ai'::text, 'verified'::text, 'check'::text]));

comment on column public.video_credits.kind is
  'ai or verified: hours of analysis of that kind. check: one person''s check of a match, bought on top of plan hours; never counted as hours.';

create or replace function public.reserve_plan_personal_quota(
  p_job_id uuid,
  p_user_id uuid,
  p_window_start timestamptz,
  p_window_end timestamptz,
  p_seconds integer,
  p_cap_seconds integer,
  p_verify boolean default null
)
returns table (
  ok boolean,
  used_seconds integer,
  cap_seconds integer,
  credit_seconds integer,
  credit_spent_seconds integer
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  -- Every account's first match: up to this long, once (FREE_MATCH_HOURS).
  c_free_match_seconds constant integer := 2 * 3600;
  v_month date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_used integer;
  v_free_left integer;
  v_from_free integer;
  v_need integer;
  v_credits integer;
  v_take integer;
  v_override numeric;
  v_plan text;
  v_paid boolean;
  v_verify boolean;
  v_kind text;
  v_plan_hours_fit boolean;
  v_purchased boolean := false;
  v_basis text;
  -- A paid check that fits this upload (kind = 'check'); null with none.
  v_check_id uuid;
  c record;
begin
  if p_seconds is null or p_seconds <= 0 then
    raise exception 'reserve_plan_personal_quota: p_seconds must be positive, got %', p_seconds;
  end if;
  if p_window_start is null or p_window_end is null or p_window_end <= p_window_start then
    raise exception 'reserve_plan_personal_quota: bad window % to %', p_window_start, p_window_end;
  end if;
  if p_cap_seconds is null or p_cap_seconds < 0 then
    raise exception 'reserve_plan_personal_quota: bad p_cap_seconds %', p_cap_seconds;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text || ':plan'));
  perform pg_advisory_xact_lock(
    hashtext(p_user_id::text || ':' || v_month::text)
  );

  select u.video_hours_override, u.plan into v_override, v_plan
    from public.users u
   where u.id = p_user_id;
  if v_override is not null then
    p_cap_seconds := round(v_override * 3600)::integer;
  end if;

  v_paid := v_plan in ('player', 'player-pro');
  -- Null: as the plan says, or as a paid match says. Player Verified checks
  -- every match; a paid match (pack = 'match', bought at Send) that no
  -- upload has used yet makes the next upload verified, whatever the plan.
  v_verify := coalesce(
    p_verify,
    v_plan = 'player-pro' or exists (
      select 1
        from public.video_credits vc
       where vc.user_id = p_user_id
         and vc.pack = 'match'
         and vc.kind in ('verified', 'check')
         and vc.remaining_seconds > 0
         and vc.expires_at > now()
         -- Not yet used by an upload: a live spend means it paid for one.
         and not exists (
           select 1
             from public.video_credit_spends sp
            where sp.credit_id = vc.id
              and sp.released = false
         )
    )
  );
  v_kind := case when v_verify then 'verified' else 'ai' end;
  -- Plan hours are the plan's own kind: Player's are AI, Player Verified's
  -- verified. An admin override covers either.
  v_plan_hours_fit := v_override is not null
    or (v_plan = 'player' and not v_verify)
    or (v_plan = 'player-pro' and v_verify);

  select coalesce(sum(coalesce(u.actual_seconds, u.reserved_seconds)), 0)
    into v_used
    from public.processing_usage u
   where u.account_id = p_user_id
     and u.created_at >= p_window_start
     and u.created_at < p_window_end
     and u.released = false
     and u.paid_basis is distinct from 'free_match';

  -- The free first match: AI, unpaid accounts, not yet used, short enough.
  if not v_paid
     and v_override is null
     and not v_verify
     and p_seconds <= c_free_match_seconds
     and not exists (
       select 1
         from public.processing_usage u
        where u.account_id = p_user_id
          and u.paid_basis = 'free_match'
          and u.released = false
     )
  then
    insert into public.processing_usage
      (account_id, account_type, billing_month, job_id, created_by,
       reserved_seconds, paid_basis)
    values
      (p_user_id, 'individual', v_month, p_job_id, p_user_id,
       p_seconds, 'free_match');
    update public.processing_jobs j
       set verify = false
     where j.id = p_job_id;
    return query select true, v_used, p_cap_seconds, 0, 0;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('video_credits:' || p_user_id::text));

  perform 1
     from public.video_credits vc
    where vc.user_id = p_user_id
      and vc.kind = v_kind
      and vc.remaining_seconds > 0
      and vc.expires_at > now()
    order by vc.id
      for update;

  select coalesce(sum(vc.remaining_seconds), 0)
    into v_credits
    from public.video_credits vc
   where vc.user_id = p_user_id
     and vc.kind = v_kind
     and vc.remaining_seconds > 0
     and vc.expires_at > now();

  -- A Player's own hours are AI. A paid check (kind = 'check', $30 an hour
  -- "on top of plan hours") lets a verified upload draw its analysis from
  -- them: only when the hours left cover the whole video and the check
  -- covers its length. Otherwise the upload needs verified hours, as before.
  if v_verify
     and v_plan = 'player'
     and v_override is null
     and greatest(0, p_cap_seconds - v_used) >= p_seconds
  then
    select vc.id
      into v_check_id
      from public.video_credits vc
     where vc.user_id = p_user_id
       and vc.kind = 'check'
       and vc.remaining_seconds >= p_seconds
       and vc.expires_at > now()
     order by vc.expires_at, vc.created_at, vc.id
     limit 1
       for update;
    if v_check_id is not null then
      v_plan_hours_fit := true;
    end if;
  end if;

  v_free_left := case
    when v_plan_hours_fit then greatest(0, p_cap_seconds - v_used)
    else 0
  end;
  v_from_free := least(v_free_left, p_seconds);
  v_need := p_seconds - v_from_free;

  if v_need > v_credits then
    return query select false, v_used, p_cap_seconds, v_credits, 0;
    return;
  end if;

  insert into public.processing_usage
    (account_id, account_type, billing_month, job_id, created_by, reserved_seconds)
  values
    (p_user_id, 'individual', v_month, p_job_id, p_user_id, v_from_free);

  for c in
    select vc.id, vc.remaining_seconds, vc.source
      from public.video_credits vc
     where vc.user_id = p_user_id
       and vc.kind = v_kind
       and vc.remaining_seconds > 0
       and vc.expires_at > now()
     -- A paid match is spent first, so it pays for the upload it was bought
     -- for; then soonest expiry.
     order by (vc.pack = 'match') desc, vc.expires_at, vc.created_at, vc.id
  loop
    exit when v_need <= 0;
    v_take := least(c.remaining_seconds, v_need);
    update public.video_credits
       set remaining_seconds = remaining_seconds - v_take
     where id = c.id;
    insert into public.video_credit_spends
      (credit_id, user_id, job_id, reserved_seconds, seconds)
    values (c.id, p_user_id, p_job_id, v_take, v_take);
    v_need := v_need - v_take;
    if c.source = 'purchase' then
      v_purchased := true;
    end if;
  end loop;

  if v_need > 0 then
    raise exception 'reserve_plan_personal_quota: credits fell short by % seconds', v_need;
  end if;

  -- The check is used by this upload: a spend row, so a failed or cancelled
  -- analysis gives it back (release_processing_quota). It pays for a person's
  -- time, not for seconds of analysis, so reconcile_processing_quota leaves
  -- it out of what it refunds.
  if v_check_id is not null then
    update public.video_credits
       set remaining_seconds = remaining_seconds - p_seconds
     where id = v_check_id;
    insert into public.video_credit_spends
      (credit_id, user_id, job_id, reserved_seconds, seconds)
    values (v_check_id, p_user_id, p_job_id, p_seconds, p_seconds);
  end if;

  -- What paid for it. A plan covers every match sent while on it; off a plan,
  -- only a purchased credit is a payment.
  v_basis := case
    when v_paid then 'plan'
    when v_purchased then 'extra_hours'
  end;
  if v_basis is not null then
    update public.processing_usage u
       set paid_basis = v_basis
     where u.job_id = p_job_id
       and u.released = false;
  end if;

  update public.processing_jobs j
     set verify = v_verify
   where j.id = p_job_id;

  return query select true, v_used + v_from_free, p_cap_seconds,
                      v_credits - (p_seconds - v_from_free),
                      p_seconds - v_from_free;
end;
$function$;

create or replace function public.reconcile_processing_quota(
  p_job_id uuid,
  p_actual_seconds integer
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_free_reserved integer;
  v_credit_reserved integer;
  v_refund integer;
  v_take integer;
  v_credit_cost integer := 0;
  s record;
begin
  select u.reserved_seconds into v_free_reserved
    from public.processing_usage u
   where u.job_id = p_job_id and u.released = false
   for update;
  if not found then return; end if;

  perform 1 from public.video_credit_spends sp
   where sp.job_id = p_job_id and sp.released = false
   order by sp.id
     for update;

  perform 1 from public.video_credits vc
   where vc.id in (select sp.credit_id from public.video_credit_spends sp
                    where sp.job_id = p_job_id and sp.released = false)
   order by vc.id
     for update;

  if p_actual_seconds is null or p_actual_seconds < 0 then
    raise exception 'reconcile_processing_quota: bad p_actual_seconds %', p_actual_seconds;
  end if;

  -- Seconds of analysis only: a check's spend (kind = 'check') pays for a
  -- person's time and is neither counted here nor refunded below.
  select coalesce(sum(sp.reserved_seconds), 0) into v_credit_reserved
    from public.video_credit_spends sp
    join public.video_credits vc on vc.id = sp.credit_id
   where sp.job_id = p_job_id and sp.released = false
     and vc.kind <> 'check';

  v_refund := greatest(0, v_free_reserved + v_credit_reserved - p_actual_seconds);

  for s in
    select sp.id, sp.credit_id, sp.reserved_seconds, sp.seconds
      from public.video_credit_spends sp
      join public.video_credits vc on vc.id = sp.credit_id
     where sp.job_id = p_job_id and sp.released = false
       and vc.kind <> 'check'
     order by vc.expires_at desc, vc.created_at desc, vc.id desc
  loop
    v_take := least(v_refund, s.reserved_seconds);
    v_refund := v_refund - v_take;
    update public.video_credits
       set remaining_seconds = remaining_seconds + (s.seconds - (s.reserved_seconds - v_take))
     where id = s.credit_id;
    update public.video_credit_spends
       set seconds = s.reserved_seconds - v_take
     where id = s.id;
    v_credit_cost := v_credit_cost + (s.reserved_seconds - v_take);
  end loop;

  update public.processing_usage
     set actual_seconds = greatest(0, p_actual_seconds - v_credit_cost)
   where job_id = p_job_id
     and released = false;
end;
$function$;
