-- "Users can read own match results" (20260805005801_splitstep_webhook_ingest)
-- let a signed-in user read any `match-results` object under
-- `results/{their uid}/...`, keyed on the uploader's id in the path, not on
-- whether they can still read the match. A player who lost access to a match
-- (removed from the team, a held match, a deleted one whose files remain) could
-- still download its analysis by key.
--
-- Nothing uses it. Every reader and writer of `match-results` is the service
-- role, which bypasses RLS: the vendor webhook, secure-results, ball-paths
-- access and store, grade-results, vendor-archive, persist-transcript, the label
-- publish, and purgeMatchStorage. Browsers never read the bucket; the app hands
-- them what it read server-side after its own access checks. So the policy goes
-- and signed-in users keep no direct access to the bucket, the same as anon.

drop policy if exists "Users can read own match results" on storage.objects;
