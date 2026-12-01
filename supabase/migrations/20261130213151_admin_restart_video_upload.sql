-- A console video upload that stopped can be started again for the same match.
--
-- The console's job row is written by admin_submit_match_video, so the
-- dashboard's way back (a new job from the browser, "Upload the video again")
-- is refused for it. Nothing replaced it: a tab that closed mid-upload left a
-- match at `uploading` with no way on but deleting it and entering it again.
--
-- This ends the stopped job and reserves a fresh one from the request stored
-- with the attempt: same match, same operation and item, same trim window and
-- camera answers. A new job and not the old one revived, for the reason
-- src/lib/services/splitstep/job-liveness.ts gives: the tab holding the old job
-- may still wake up, and both uploads write one blob. Its job being `failed` is
-- what makes it stop. The stored window is written again because the old tab
-- may already have rewritten the row's for a cut file that never arrived.
create function public.admin_restart_video_upload(p_actor_id uuid, p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a public.admin_video_attempts;
  s public.admin_upload_submissions;
  old_job public.processing_jobs;
  v_new uuid;
begin
  if p_actor_id is null
    or not exists (select 1 from public.users where id = p_actor_id and is_admin) then
    raise exception 'admin-required' using errcode = '42501';
  end if;
  select * into a from public.admin_video_attempts where match_id = p_match_id;
  if not found then raise exception 'attempt-missing' using errcode = '22023'; end if;

  -- Lock order shared with every console mutation:
  -- submission → item → parent match → attempt (→ job).
  select * into s from public.admin_upload_submissions
    where operation_id = a.operation_id for update;
  perform 1 from public.admin_upload_submission_items
    where operation_id = a.operation_id and item_id = a.item_id for update;
  perform 1 from public.matches where id = p_match_id for update;
  select * into a from public.admin_video_attempts
    where operation_id = a.operation_id and item_id = a.item_id and match_id = p_match_id for update;
  if not found then raise exception 'attempt-missing' using errcode = '22023'; end if;
  -- The browser writes progress as the job's creator, and admin_video_access
  -- answers only the operation's own actor.
  if s.actor_user_id is distinct from p_actor_id then
    raise exception 'actor-mismatch' using errcode = '42501';
  end if;
  select * into old_job from public.processing_jobs where id = a.job_id for update;
  if not found then raise exception 'attempt-missing' using errcode = '22023'; end if;

  -- Only an upload that never finished. A job that was submitted, or is
  -- waiting to be, has its video: that is a resubmit, not an upload.
  if coalesce(old_job.status, '') not in ('pending', 'uploading', 'failed')
    or old_job.external_job_id is not null
    or old_job.submitted_at is not null
    or old_job.vendor_request is not null
    or old_job.attempt_count > 0 then
    raise exception 'upload-finished' using errcode = '22023';
  end if;
  -- A live upload writes at least once a minute.
  if old_job.status <> 'failed' and old_job.updated_at > now() - interval '2 minutes' then
    raise exception 'upload-running' using errcode = '22023';
  end if;
  if exists (select 1 from public.processing_jobs j
      where j.match_id = p_match_id and j.id <> old_job.id
        and j.status not in ('failed', 'derivation_failed', 'cancelled')) then
    raise exception 'attempt-active' using errcode = '22023';
  end if;
  if exists (select 1 from public.processing_usage where job_id = old_job.id and released = false) then
    raise exception 'quota-held' using errcode = '22023';
  end if;

  if old_job.status <> 'failed' then
    update public.processing_jobs
      set status = 'failed', error_message = 'Replaced by a new upload.', updated_at = now()
      where id = old_job.id;
  end if;
  -- Named as the old job's retry while it is inserted, which is what
  -- prevent_competing_admin_job admits on a reserved match; it is the reserved
  -- job itself from the next statement on, so the lineage is dropped again.
  insert into public.processing_jobs(match_id, created_by, provider, status, start_time_seconds, end_time_seconds,
      billable_seconds, initial_top_player_is_player1, ad_scoring, fixed_camera, resubmitted_from_job_id)
    values (p_match_id, p_actor_id, 'splitstep', 'uploading',
      (a.request->>'startSeconds')::numeric, (a.request->>'endSeconds')::numeric,
      ceil((a.request->>'endSeconds')::numeric - (a.request->>'startSeconds')::numeric),
      (a.request->>'initialTopPlayerIsPlayer1')::boolean, (a.request->>'adScoring')::boolean,
      (a.request->>'fixedCamera')::boolean, old_job.id)
    returning id into v_new;
  update public.admin_video_attempts set job_id = v_new
    where operation_id = a.operation_id and item_id = a.item_id;
  update public.processing_jobs set resubmitted_from_job_id = null where id = v_new;
  update public.admin_upload_submission_items
    set processing_job_id = v_new, error_code = null, updated_at = now(),
        result = result || jsonb_build_object('jobId', v_new, 'state', 'uploading', 'stateJobId', v_new)
    where operation_id = a.operation_id and item_id = a.item_id;

  -- The same live checks the first reservation passed: program, athlete, linkage.
  perform public.admin_video_access(p_actor_id, p_match_id, v_new, 'read');

  insert into public.program_audit_log(program_id, actor_user_id, action, subject_id, details)
    values (s.program_id, p_actor_id, 'console.submission_reconciled', p_match_id,
      jsonb_build_object('origin', 'admin_console', 'mode', 'restart', 'kind', 'video',
        'operation_id', a.operation_id, 'item_id', a.item_id, 'match_id', p_match_id,
        'processing_job_id', v_new, 'previous_job_id', old_job.id)
        || case when s.personal_user_id is null then '{}'::jsonb
           else jsonb_build_object('personal_user_id', s.personal_user_id) end);

  return jsonb_build_object('matchId', p_match_id, 'jobId', v_new,
    'startSeconds', (a.request->>'startSeconds')::numeric,
    'endSeconds', (a.request->>'endSeconds')::numeric,
    'initialTopPlayerIsPlayer1', (a.request->>'initialTopPlayerIsPlayer1')::boolean,
    'adScoring', (a.request->>'adScoring')::boolean,
    'fixedCamera', (a.request->>'fixedCamera')::boolean);
end;
$function$;
revoke all on function public.admin_restart_video_upload(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_restart_video_upload(uuid, uuid) to service_role;
