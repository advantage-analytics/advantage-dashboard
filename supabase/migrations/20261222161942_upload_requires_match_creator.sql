-- A browser attaches a video job or a file only to a match its login recorded.
--
-- `match_upload_transition_guard()` asked whether the caller may upload for
-- the match's program, never whether the match is theirs. So any teammate who
-- may upload could insert a job on somebody else's match: one live row holds
-- `processing_jobs_one_live_per_match` and blocks the real uploader, and the
-- service-role readers (admin console, public share page) show it.
--
-- WHERE. In the trigger, not the INSERT policy: one rule for both tables, a
-- sentence the wizard can show, and no second read of `matches` under its own
-- RLS. The policies keep saying whose row it is.
--
-- `match_files` gets the same rule. `match_files_one_per_match` blocks the
-- creator the same way, `/api/upload` already refuses a non-creator before it
-- writes, and on 2026-12-21 no live file had an uploader other than its
-- match's creator.
--
-- UPDATE OF match_id is guarded too. Both tables' UPDATE policies check only
-- whose row it is, so a job inserted on the caller's own match could be moved
-- onto a teammate's. Nothing in the app moves one. An UPDATE that leaves
-- match_id alone is not asked: progress, cancel and failure writes go on
-- working on rows whose creator differs from the match's (admin console
-- videos, and four completed jobs live today).
--
-- NOT GATED, as before: sessions whose JWT role is not a client's. The admin
-- console's SECURITY DEFINER functions are executable by `service_role` only,
-- and resubmits insert as the service role.
--
-- Otherwise the live body of 2026-12-21, plus `nullif` around the claims: a
-- pooled session outside PostgREST can hold '' there, which is not JSON.

create or replace function public.match_upload_transition_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_is_client boolean := coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''
  ) in ('authenticated', 'anon');
  v_match   record;
  v_refusal text;
begin
  -- Service role (edge functions, webhooks, cron, resubmission) is not a
  -- client and is not gated: processing keeps working on any row.
  if not v_is_client then
    return new;
  end if;

  -- match_files.match_id is nullable; a row with no match is not a transition.
  if new.match_id is null then
    return new;
  end if;

  -- Neither is an UPDATE that names match_id without changing it.
  if tg_op = 'UPDATE' and new.match_id is not distinct from old.match_id then
    return new;
  end if;

  select m.program_id, m.player1_id, m.created_by
    into v_match
    from public.matches m
   where m.id = new.match_id;
  if not found then
    -- The foreign key would say the same; this says it first, in the same
    -- code the rest of this guard uses.
    raise exception 'That match does not exist.' using errcode = '42501';
  end if;

  v_refusal := public.upload_eligibility_refusal(
    v_match.program_id, v_match.player1_id, v_match.created_by, (select auth.uid()));
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = '42501';
  end if;

  -- Last, so the more specific sentences above still win.
  if v_match.created_by is distinct from (select auth.uid()) then
    raise exception 'Only the person who recorded this match can upload to it.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

revoke execute on function public.match_upload_transition_guard()
  from public, anon, authenticated;

comment on function public.match_upload_transition_guard() is
  'BEFORE INSERT OR UPDATE OF match_id on processing_jobs and match_files: a client attaching a video or an import file to a match must pass upload_eligibility_refusal for THAT match, and be the login that recorded it. Service-role sessions skip it.';

create or replace trigger processing_jobs_guard_upload_eligibility
  before insert or update of match_id on public.processing_jobs
  for each row execute function public.match_upload_transition_guard();

create or replace trigger match_files_guard_upload_eligibility
  before insert or update of match_id on public.match_files
  for each row execute function public.match_upload_transition_guard();
