-- January 2027 pricing, database stage (docs/plans/2027-pricing-database.md).
--
-- 1. video_credits.kind: an extra hour is AI ('ai') or checked by a person
--    ('verified'). Spending reads only the kind the match needs.
-- 2. processing_jobs.verify: whether a person checks this match. Written when
--    its hours are reserved; the labeller queue reads it.
-- 3. paid_basis 'free_match': every account's first match, up to 2 hours,
--    AI only, once. One live row per account; a released row gives it back.
-- 4. reserve_plan_personal_quota(..., p_verify): spends by kind and grants
--    the free match. p_verify null means "as the plan says" (Player Verified
--    true, every other plan false), so today's callers keep their meaning.
-- 5. label_review_eligibility: eligible when analysed before plans began, when
--    a live job of the match has verify = true, or when a college program's
--    season or pilot paid for it (every team match is verified).

-- 1. Two kinds of hours ------------------------------------------------------

alter table public.video_credits
  add column kind text not null default 'ai'
  constraint video_credits_kind_check check (kind in ('ai', 'verified'));

comment on column public.video_credits.kind is
  'ai: analysed by Advantage Intelligence only. verified: a person checks the match. '
  'Spending reads only the kind the match needs (reserve_plan_personal_quota).';

-- 2. One verification record per match --------------------------------------

alter table public.processing_jobs
  add column verify boolean not null default false;

comment on column public.processing_jobs.verify is
  'A person checks this match: set when its hours are reserved '
  '(reserve_plan_personal_quota p_verify). Read by label_review_eligibility.';

-- 3. The free first match ----------------------------------------------------

alter table public.processing_usage
  drop constraint processing_usage_paid_basis_check;
alter table public.processing_usage
  add constraint processing_usage_paid_basis_check
  check (paid_basis = any (array['plan', 'extra_hours', 'season', 'pilot', 'free_match']));

-- One live free match per account. A failed or cancelled analysis releases its
-- row (and the release trigger clears paid_basis), which frees the slot.
create unique index processing_usage_one_free_match
  on public.processing_usage (account_id)
  where paid_basis = 'free_match' and released = false;

-- 4. Reserving hours by kind -------------------------------------------------

drop function public.reserve_plan_personal_quota(
  uuid, uuid, timestamptz, timestamptz, integer, integer
);

create function public.reserve_plan_personal_quota(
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
  -- Null: as the plan says. Player Verified checks every match.
  v_verify := coalesce(p_verify, v_plan = 'player-pro');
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
     order by vc.expires_at, vc.created_at, vc.id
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

-- Server-only, as before: the service role reserves on the uploader's behalf.
revoke execute on function public.reserve_plan_personal_quota(
  uuid, uuid, timestamptz, timestamptz, integer, integer, boolean
) from public, anon, authenticated;
grant execute on function public.reserve_plan_personal_quota(
  uuid, uuid, timestamptz, timestamptz, integer, integer, boolean
) to service_role;

-- 5. Who labellers see -------------------------------------------------------

create or replace function public.label_review_eligibility(
  p_job_ids uuid[],
  p_plans_begin timestamptz
)
returns table (job_id uuid, eligible boolean, paid_basis text)
language sql
stable
set search_path to ''
as $function$
  select j.id,
         before.analysed
           or checked.verify
           or coalesce(paid.basis in ('season', 'pilot'), false),
         paid.basis
    from public.processing_jobs j
   cross join lateral (
     select exists (
       select 1
         from public.processing_jobs o
        where o.match_id = j.match_id
          and o.status = 'completed'
          and o.created_at < p_plans_begin
     ) as analysed
   ) before
   cross join lateral (
     -- A person checks the match when any live job of it says so.
     select exists (
       select 1
         from public.processing_jobs o
         join public.processing_usage u on u.job_id = o.id
        where o.match_id = j.match_id
          and o.verify
          and u.released = false
     ) as verify
   ) checked
    left join lateral (
     select u.paid_basis as basis
       from public.processing_usage u
       join public.processing_jobs o on o.id = u.job_id
      where o.match_id = j.match_id
        and u.released = false
        and u.paid_basis in ('plan', 'season', 'pilot')
      order by u.created_at desc, u.id desc
      limit 1
   ) paid on true
   where j.id = any (p_job_ids);
$function$;
