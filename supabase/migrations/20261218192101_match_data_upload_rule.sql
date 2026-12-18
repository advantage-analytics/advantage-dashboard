-- Tighten the two `match-data` write policies from
-- 20261217213824_match_data_bucket_private to the rule `/api/upload` already
-- enforces, so a signed-in user calling Storage directly with their own token
-- cannot do more than the route lets them.
--
-- Until now a write needed only the first folder to be the caller and the third
-- to be a match they created. So the caller could, in their own folder only:
--   * write at any depth (`{uid}/x/{match}/a/b/c.bin`), and
--   * add or overwrite a file for a match that already has its file, including
--     swapping the bytes behind a published match's `match_files.storage_path`.
--
-- Now INSERT, and UPDATE's WITH CHECK, also need:
--   * exactly `{uid}/{provider}/{matchId}/{fileName}` (three folders), the shape
--     `UploadService.buildStoragePath` writes and every live object has;
--   * no `match_files` row and no `points` for that match yet. The route checks
--     both before the bytes go up (its step 7), and the upload is the first thing
--     it writes, so a first upload always passes. The partial unique index
--     `match_files_one_per_match` stays the backstop for the row itself.
--
-- The provider folder is deliberately not pinned to a name: a new import
-- provider then needs no migration, and the folder sits under the caller's own
-- uid either way. The same file uploaded to two different matches still works:
-- each match has its own folder.
--
-- One behaviour moves: two tabs uploading the same file name to the same match
-- used to let the loser's `upsert` overwrite the winner's object before its
-- `match_files` insert failed. Now the overwrite is refused once the winner's
-- row exists, so the loser gets "Failed to store the file" rather than the 409,
-- and the winner's bytes are never touched.
--
-- Both subqueries run under the caller's RLS. `match_files` shows a user their
-- own rows and `points` the points of matches they can read, which is the same
-- view the route's own check has, so the two refuse the same uploads.
-- SELECT and DELETE are unchanged.

drop policy if exists "Uploaders write files to their own matches" on storage.objects;
create policy "Uploaders write files to their own matches"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'match-data'
    and array_length(storage.foldername(name), 1) = 3
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.matches m
      where m.id::text = (storage.foldername(name))[3]
        and m.created_by = (select auth.uid())
        and not exists (select 1 from public.match_files f where f.match_id = m.id)
        and not exists (select 1 from public.points p where p.match_id = m.id)
    )
  );

drop policy if exists "Uploaders replace files on their own matches" on storage.objects;
create policy "Uploaders replace files on their own matches"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'match-data'
    and array_length(storage.foldername(name), 1) = 3
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.matches m
      where m.id::text = (storage.foldername(name))[3]
        and m.created_by = (select auth.uid())
        and not exists (select 1 from public.match_files f where f.match_id = m.id)
        and not exists (select 1 from public.points p where p.match_id = m.id)
    )
  );
