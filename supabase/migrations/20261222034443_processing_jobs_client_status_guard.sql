-- A job's status is the server's to move once the upload is in.
--
-- `processing_jobs` lets its creator INSERT and UPDATE their own rows, and
-- `status` had no guard. The browser needs four moves only, all before the
-- vendor is asked for anything: it inserts a job as `pending` or `uploading`
-- (`submit-match-video.ts`), and while the job is one of those two it may
-- mark it `uploaded` or `failed` (`mark-job-uploaded.ts`, the restart-upload
-- links). Everything after that is written with the service role.
--
-- Without a guard a signed-in user could, straight through the API:
--   * set a finished analysis back to `queued` and call the cancel route,
--     which then hands the hours back for work the vendor already did;
--   * insert a second job for their match as `completed`, which the
--     "verify this match" checkout reads as the match's analysis.
--
-- So for the `authenticated` and `anon` roles only:
--   INSERT  status must be `pending` or `uploading`;
--   UPDATE  status may change only FROM `pending` or `uploading`, and only TO
--           `pending`, `uploading`, `uploaded` or `failed`.
-- The service role, and every definer function that runs as its owner, is
-- untouched. The same shape as `guard_processing_jobs_verify` (20261217195931).

create or replace function public.guard_processing_jobs_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('pending', 'uploading') then
      raise exception 'A new job starts as pending or uploading'
        using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status and (
       old.status not in ('pending', 'uploading')
    or new.status not in ('pending', 'uploading', 'uploaded', 'failed')
  ) then
    raise exception 'A job''s status is written by the server once it is uploaded'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_processing_jobs_status() from public, anon, authenticated;

create or replace trigger processing_jobs_guard_status
  before insert or update of status on public.processing_jobs
  for each row execute function public.guard_processing_jobs_status();

-- A held match takes no new job from the player it is held from either
-- (20261222013346 covered UPDATE and DELETE): a `pending` row would hold the
-- match's one live-job slot against the staff who may still send its video.
alter policy "Users can insert own processing jobs"
  on public.processing_jobs
  with check (
    (select auth.uid()) = created_by
    and match_id not in (select public.kept_from_me_ids())
  );
