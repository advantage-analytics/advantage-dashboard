-- The analysis status of a match, for everyone who can read the match.
--
-- processing_jobs has one SELECT policy, "Users can view own processing jobs"
-- (auth.uid() = created_by). That is right for the table: a row holds storage
-- keys, signed vendor URLs, a video access token and the vendor's raw payload.
-- But it also hid the status, so a program owner saw a teammate's queued match
-- as one with no analysis at all: no pill, and missing from "In progress".
--
-- match_analysis_states() answers with the status alone, for the matches the
-- caller asks about and may read. It returns only jobs that are NOT the
-- caller's own; those stay with the table read, whose policy already returns
-- them whole.
--
-- What leaves, and why each one:
--
--   job_id, match_id,          which attempt this is, and the chain it belongs
--   resubmitted_from_job_id    to (chainAttempts, hideInFlightReprocess in the
--                              app). An id opens nothing: every job route
--                              checks created_by before it acts.
--   status, derivation_version what the pill says
--   upload_progress_percent    the upload's percentage
--   error_code, error_category,
--   error_step                 short codes that sort a failure into "Failed"
--                              or "Stats unavailable" (classifyFailure). Never
--                              shown.
--   has_video, has_results     whether those files exist, never their keys
--   sent_to_vendor             whether the job was handed over, never the
--                              vendor's id
--   created_at, updated_at,
--   submitted_at,
--   queued_ack_at,
--   vendor_started_at          "Waiting 4 min", "Upload paused"
--
-- Deliberately absent: error_message, created_by, billable_seconds, every
-- storage key, URL and token, the vendor's job id and its payloads.
--
-- SECURITY DEFINER, because the caller cannot read these rows. The gate is
-- visible_match_ids(), which states the matches read rule in full: scouting
-- film for the program's owner, coach and staff only, and nothing the team
-- holds from its players. The rule is reused here, not written again, so this
-- does not add a sixth copy to keep in step with can_read_match().
--
-- A job counts only when the match's own creator sent it, or an admin did (the
-- console uploads and restarts videos on other people's matches). Anyone
-- eligible to upload for a team can insert a job on any of its matches from a
-- browser, and can have it submitted, so neither its status nor a vendor id is
-- proof enough: without this one stray row would show every reader "Queued" or
-- "Failed" in place of a finished report.
--
-- It reads and never writes, and the table's own policies are untouched, so
-- cancel, retry, resubmit and reap_stalled_uploads() (SECURITY INVOKER) still
-- reach the uploader's jobs alone.
--
-- Signed out there is no execute grant. As service_role there is no
-- auth.uid(), so visible_match_ids() is empty and so is the answer.

create or replace function public.match_analysis_states(p_match_ids uuid[])
returns table (
  job_id uuid,
  match_id uuid,
  resubmitted_from_job_id uuid,
  status text,
  derivation_version text,
  upload_progress_percent smallint,
  error_code text,
  error_category text,
  error_step text,
  has_video boolean,
  has_results boolean,
  sent_to_vendor boolean,
  created_at timestamptz,
  updated_at timestamptz,
  submitted_at timestamptz,
  queued_ack_at timestamptz,
  vendor_started_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select pj.id,
         pj.match_id,
         pj.resubmitted_from_job_id,
         pj.status,
         pj.derivation_version,
         pj.upload_progress_percent,
         pj.error_code,
         pj.error_category,
         pj.error_step,
         pj.video_object_key is not null,
         pj.results_object_key is not null,
         pj.external_job_id is not null,
         pj.created_at,
         pj.updated_at,
         pj.submitted_at,
         pj.queued_ack_at,
         pj.vendor_started_at
    from public.processing_jobs pj
    join public.matches m on m.id = pj.match_id
   where pj.match_id = any (p_match_ids)
     and pj.match_id in (select public.visible_match_ids())
     and pj.created_by is distinct from (select auth.uid())
     and (
       pj.created_by is not distinct from m.created_by
       or exists (
         select 1 from public.users u
          where u.id = pj.created_by and u.is_admin
       )
     )
   order by pj.created_at desc;
$$;

comment on function public.match_analysis_states(uuid[]) is
  'Status fields of other people''s processing jobs, for the matches the caller can read. Never returns an error message, storage key, URL, uploader or vendor id.';

revoke execute on function public.match_analysis_states(uuid[]) from public, anon;
grant execute on function public.match_analysis_states(uuid[]) to authenticated, service_role;
