-- Ask's monthly limit follows the plan
--
-- `ask_reserve_question()` and `ask_quota()` allowed 20 questions a month to
-- everyone, whatever they paid for (`20261014212126`, admins uncapped). The
-- plan is docs/plans/2026-11-29-ask-plan-limits.md. Who pays for a question:
--
--   1. a platform admin: nobody, there is no limit;
--   2. asked in a team the caller belongs to, whose season plan includes
--      today: the team's pool for the month. The caller's own questions are
--      not touched, and a spent pool does not fall back to them;
--   3. anything else: the caller's own month, by `users.plan`. A team with no
--      plan, a pilot team and the connector's personal questions are here.
--
-- Player and Player Pro are sold as Unlimited. 150 and 300 are fair use and
-- are never stated: for them `cap` is null, as it is for an admin, beside
-- `limit_reached`, and the refusal's message carries no figure. `used` is the
-- asker's own count and is always theirs to see.
--
-- The figures are constants because the caller is a signed-in user who can
-- reach these functions from the browser, so nothing it sends can be one.
-- `tests/ask-plan-limits.spec.ts` holds them to `src/lib/billing/plans.ts`.
--
-- The month is the UTC calendar month, as before: an upgrade raises the limit
-- at once and keeps what is used. A failed payment is `users.plan`'s business.
--
-- Safe with the deployed code: it calls both functions with no arguments,
-- which still resolves, and every account is on Free, so every cap is still
-- 20. `drop` + `create`, not an overload beside the old one: PostgREST could
-- not choose between them.

-- ── The ledger says whose question it was ──────────────────────────────────

-- Null is the asker's own. Cascade, not set null: a deleted team's questions
-- must not land in its members' own months.
alter table public.ask_usage
  add column if not exists program_id uuid
    references public.programs (id) on delete cascade;

create index if not exists ask_usage_program_month_idx
  on public.ask_usage (program_id, billing_month)
  where program_id is not null;

comment on column public.ask_usage.program_id is
  'The team whose pool paid for the question; NULL when it was the asker''s own.';

-- ── Whose limit, and how much ──────────────────────────────────────────────

-- One row always. `pool_program_id` is set only when the team pays. `cap` is
-- null for no limit; `shown` is false where the figure is fair use.
create or replace function public.ask_question_allowance(
  p_user_id uuid,
  p_program_id uuid
)
returns table (pool_program_id uuid, cap integer, shown boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_admin boolean;
  v_plan  text;
  v_pool  integer;
begin
  select coalesce(u.is_admin, false), u.plan
    into v_admin, v_plan
    from public.users u
   where u.id = p_user_id;

  if coalesce(v_admin, false) then
    return query select null::uuid, null::integer, true;
    return;
  end if;

  if p_program_id is not null then
    select case pl.plan_id
             when 'starter' then 500
             when 'program' then 1000
             when 'elite'   then 2000
           end
      into v_pool
      from public.program_plans pl
     where pl.program_id = p_program_id
       and v_today between pl.starts_on and pl.ends_on
       and exists (
         select 1
           from public.program_members pm
          where pm.program_id = p_program_id
            and pm.user_id = p_user_id
       );
    if v_pool is not null then
      return query select p_program_id, v_pool, true;
      return;
    end if;
  end if;

  return query
    select null::uuid,
           case v_plan when 'player' then 150 when 'player-pro' then 300 else 20 end,
           v_plan is null or v_plan not in ('player', 'player-pro');
end;
$$;

comment on function public.ask_question_allowance(uuid, uuid) is
  'Who pays for an Ask question and how many a month: a team pool, or the person''s own plan. Internal to ask_reserve_question and ask_quota; callable by no API role, because its cap is a figure paid plans do not show.';

revoke all on function public.ask_question_allowance(uuid, uuid)
  from public, anon, authenticated, service_role;

-- ── Reserve ────────────────────────────────────────────────────────────────

drop function if exists public.ask_reserve_question();

create or replace function public.ask_reserve_question(
  p_program_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_month  date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_resets date := (v_month + interval '1 month')::date;
  v_pool   uuid;
  v_cap    integer;
  v_shown  boolean;
  v_used   integer;
  v_id     uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select a.pool_program_id, a.cap, a.shown
    into v_pool, v_cap, v_shown
    from public.ask_question_allowance(v_user, p_program_id) a;

  -- One lock: the pool's, or the asker's own. Two questions sent at one left
  -- cannot both pass.
  if v_pool is not null then
    perform pg_advisory_xact_lock(hashtext('ask_usage:program:' || v_pool::text));
    select count(*) into v_used
      from public.ask_usage
     where program_id = v_pool
       and billing_month = v_month;
  else
    perform pg_advisory_xact_lock(hashtext('ask_usage:' || v_user::text));
    select count(*) into v_used
      from public.ask_usage
     where user_id = v_user
       and program_id is null
       and billing_month = v_month;
  end if;

  if v_cap is not null and v_used >= v_cap then
    if v_pool is not null then
      raise exception 'ask_limit_reached: team, % questions this month, resets on %',
        v_cap, v_resets using errcode = '54000';
    elsif not v_shown then
      raise exception 'ask_limit_reached: fair use, resets on %',
        v_resets using errcode = '54000';
    else
      raise exception 'ask_limit_reached: % questions this month, resets on %',
        v_cap, v_resets using errcode = '54000';
    end if;
  end if;

  insert into public.ask_usage (user_id, billing_month, program_id)
  values (v_user, v_month, v_pool)
  returning id into v_id;

  return jsonb_build_object(
    'usage_id',      v_id,
    'used',          v_used + 1,
    'cap',           case when v_shown then v_cap end,
    'resets_on',     v_resets,
    'scope',         case when v_pool is null then 'personal' else 'team' end,
    'limit_reached', v_cap is not null and v_used + 1 >= v_cap
  );
end;
$$;

comment on function public.ask_reserve_question(uuid) is
  'Spends one Ask question for the caller, from the team''s pool when p_program_id is a team they belong to with a season plan today, else from their own month. Refuses with 54000 and a message starting ask_limit_reached. cap is null where the plan shows no limit; limit_reached says whether this was the last one.';

revoke all on function public.ask_reserve_question(uuid) from public, anon;
grant execute on function public.ask_reserve_question(uuid)
  to authenticated, service_role;

-- ── Read ───────────────────────────────────────────────────────────────────

drop function if exists public.ask_quota();

create or replace function public.ask_quota(
  p_program_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_month date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_pool  uuid;
  v_cap   integer;
  v_shown boolean;
  v_used  integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select a.pool_program_id, a.cap, a.shown
    into v_pool, v_cap, v_shown
    from public.ask_question_allowance(v_user, p_program_id) a;

  if v_pool is not null then
    select count(*) into v_used
      from public.ask_usage
     where program_id = v_pool
       and billing_month = v_month;
  else
    select count(*) into v_used
      from public.ask_usage
     where user_id = v_user
       and program_id is null
       and billing_month = v_month;
  end if;

  return jsonb_build_object(
    'used',          v_used,
    'cap',           case when v_shown then v_cap end,
    'resets_on',     (v_month + interval '1 month')::date,
    'scope',         case when v_pool is null then 'personal' else 'team' end,
    'limit_reached', v_cap is not null and v_used >= v_cap
  );
end;
$$;

comment on function public.ask_quota(uuid) is
  'The caller''s Ask count this UTC month, or their team''s when p_program_id is a team they belong to with a season plan today. Writes nothing. cap is null where the plan shows no limit; limit_reached says whether the next question would be refused.';

revoke all on function public.ask_quota(uuid) from public, anon;
grant execute on function public.ask_quota(uuid) to authenticated, service_role;
