-- The `match-data` bucket (SwingVision .xlsx uploads, `match_files.storage_path`)
-- was public, and four dashboard-made policies, "Allow Authenticated Actions
-- u2qs36_0..3", let role `public` (anon included) select, insert, update and
-- delete any object in it on the sole condition `bucket_id = 'match-data'`.
-- Anyone, signed out included, could list, download, overwrite or delete every
-- upload. None of it was ever in this directory.
--
-- Who actually touches the bucket (2026-12-17):
--   * `/api/upload` (UploadService -> SupabaseStorageService) as the SIGNED-IN
--     user: `upload(path, { upsert: true })`, and `remove([path])` of the object
--     it just wrote when the `match_files` insert fails. The path is always
--     `{auth.uid()}/{providerId}/{matchId}/{fileName}` (`buildStoragePath`), and
--     the route has already refused a match whose `created_by` is not the caller.
--   * `process-match` (download), match and account deletion and the console
--     abandon (`purgeMatchStorage`, remove), and the admin console's
--     `_admin-console/...` files: all the service role, which bypasses RLS.
--   * Nothing reads a public URL of this bucket, and no browser code calls it.
--
-- So: the bucket goes private, the four policies go, and a signed-in user keeps
-- exactly the folder `/api/upload` writes. Writing needs the match named in the
-- third segment to be one the caller created, the same rule the route enforces
-- before the bytes land. Reading and removing need only the first segment, so
-- the uploader can still clean up an object whose match row is gone. `anon` gets
-- nothing. The RESTRICTIVE `admin_file_storage_namespace` and the OAuth-app write
-- bans stay as they are and still apply on top.
--
-- Every one of the 27 live objects had the `{uid}/{provider}/{matchId}/{file}`
-- shape with `owner_id` equal to the first segment when this was written, so no
-- object becomes unreachable to its uploader.

update storage.buckets set public = false where id = 'match-data';

drop policy if exists "Allow Authenticated Actions u2qs36_0" on storage.objects;
drop policy if exists "Allow Authenticated Actions u2qs36_1" on storage.objects;
drop policy if exists "Allow Authenticated Actions u2qs36_2" on storage.objects;
drop policy if exists "Allow Authenticated Actions u2qs36_3" on storage.objects;

create policy "Uploaders read their match files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Uploaders write files to their own matches"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.matches m
      where m.id::text = (storage.foldername(name))[3]
        and m.created_by = (select auth.uid())
    )
  );

-- `upload(..., { upsert: true })` turns into an update when the object exists.
create policy "Uploaders replace files on their own matches"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.matches m
      where m.id::text = (storage.foldername(name))[3]
        and m.created_by = (select auth.uid())
    )
  );

create policy "Uploaders remove their match files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'match-data'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
