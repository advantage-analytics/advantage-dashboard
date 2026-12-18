-- processing_jobs.verify is written by the server only.
--
-- `authenticated` holds a table-wide UPDATE/INSERT grant on processing_jobs
-- (own rows, by policy), and a column revoke cannot narrow a table grant. So,
-- like vendor_request and the storage keys, the column gets a trigger that
-- refuses a client role. Without it a player could mark their own AI or free
-- match `verify = true` and have label_review_eligibility offer it to the
-- labellers. reserve_plan_personal_quota (SECURITY DEFINER) still writes it.

create or replace function public.guard_processing_jobs_verify()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if current_user in ('authenticated', 'anon') and (
       (tg_op = 'INSERT' and new.verify)
    or (tg_op = 'UPDATE' and new.verify is distinct from old.verify)
  ) then
    raise exception 'verify is written by the server only'
      using errcode = '42501';
  end if;
  return new;
end
$function$;

revoke execute on function public.guard_processing_jobs_verify()
  from public, anon, authenticated;

create or replace trigger processing_jobs_guard_verify
  before insert or update of verify on public.processing_jobs
  for each row execute function public.guard_processing_jobs_verify();
