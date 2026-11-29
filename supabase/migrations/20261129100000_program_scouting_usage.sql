-- Settings › Usage: how much of a program's analysis time was scouting film
--
-- NOT YET APPLIED TO THE LIVE DATABASE. The app reads without it: a missing
-- function draws no line. Apply after 20261125180000_scouting_matches (it
-- reads `matches.scouting`).
--
-- Two functions, one per period the usage card can cover, each the scouting
-- share of a total that already exists:
--
--   program_scouting_usage          of program_usage_total
--   program_scouting_usage_between  of program_usage_total_between
--
-- THE ACCOUNTING is those totals' own, clause for clause (account_type
-- 'program', not released, actual seconds once there are any and the
-- reservation until then, the same period test), narrowed to ledger rows
-- whose job's match is scouting. So the answer is always part of the total
-- and never an addition to it. A row whose job or match has since been
-- removed cannot be told to be scouting and is left out.
--
-- WHO. Staff of the program (`is_program_staff`: owner, coach, staff). A
-- player, an outsider and a caller with no session get 0, and the card draws
-- nothing for 0. Each returns one number of seconds and no match, player or
-- member. SECURITY DEFINER because `processing_usage` is scoped to the caller's
-- own rows and the ledger is the program's. EXECUTE for `authenticated` alone.
--
-- RE-RUNNABLE. `create or replace`, and grants are idempotent.

create or replace function public.program_scouting_usage(
  p_program_id uuid,
  p_billing_month date
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select case
           when (select public.is_program_staff(p_program_id))
           then coalesce((
             select sum(coalesce(pu.actual_seconds, pu.reserved_seconds))
               from public.processing_usage pu
               join public.processing_jobs pj on pj.id = pu.job_id
               join public.matches m on m.id = pj.match_id
              where pu.account_id = p_program_id
                and pu.account_type = 'program'
                and pu.billing_month = p_billing_month
                and not pu.released
                and m.scouting
           ), 0)
           else 0
         end;
$function$;

comment on function public.program_scouting_usage(uuid, date) is
  'The scouting film''s share, in seconds, of program_usage_total for one billing month. 0 unless the caller is staff of the program.';

create or replace function public.program_scouting_usage_between(
  p_program_id uuid,
  p_window_start timestamptz,
  p_window_end timestamptz
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select case
           when (select public.is_program_staff(p_program_id))
           then coalesce((
             select sum(coalesce(pu.actual_seconds, pu.reserved_seconds))
               from public.processing_usage pu
               join public.processing_jobs pj on pj.id = pu.job_id
               join public.matches m on m.id = pj.match_id
              where pu.account_id = p_program_id
                and pu.account_type = 'program'
                and pu.created_at >= p_window_start
                and pu.created_at < p_window_end
                and not pu.released
                and m.scouting
           ), 0)
           else 0
         end;
$function$;

comment on function public.program_scouting_usage_between(uuid, timestamptz, timestamptz) is
  'The scouting film''s share, in seconds, of program_usage_total_between for one window. 0 unless the caller is staff of the program.';

revoke all on function public.program_scouting_usage(uuid, date) from public, anon, service_role;
grant  execute on function public.program_scouting_usage(uuid, date) to authenticated;

revoke all on function public.program_scouting_usage_between(uuid, timestamptz, timestamptz) from public, anon, service_role;
grant  execute on function public.program_scouting_usage_between(uuid, timestamptz, timestamptz) to authenticated;

do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.program_scouting_usage(uuid, date)',
    'public.program_scouting_usage_between(uuid, timestamptz, timestamptz)'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') then
      raise exception '% is executable signed out', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception '% is not executable signed in', v_fn;
    end if;
  end loop;
end;
$$;
