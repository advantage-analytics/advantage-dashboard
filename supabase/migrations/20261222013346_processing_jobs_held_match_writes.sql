-- A match staff hold from players is not the uploader's to change either.
--
-- `processing_jobs` lets its creator UPDATE and DELETE their own rows. A team
-- can hold a match from its players after a player uploaded it
-- (`match_player_settings.held_from_players`, 20261217120000): the routes
-- that cancel, resubmit and rebuild already refuse that player
-- (`callerReadsMatch`), but the table did not, so they could still change or
-- delete the job row straight through the API, and deleting it takes the
-- team's video for the match with it.
--
-- Both policies now also ask that the match is not one kept from the caller
-- (`kept_from_me_ids()`, the same set the matches SELECT policy removes).
-- Nothing else moves: a creator whose match is not held writes as before.
-- `alter policy`, not drop and create: no window with no policy at all.

alter policy "Users can update own processing jobs"
  on public.processing_jobs
  using (
    (select auth.uid()) = created_by
    and match_id not in (select public.kept_from_me_ids())
  )
  with check (
    (select auth.uid()) = created_by
    and match_id not in (select public.kept_from_me_ids())
  );

alter policy "Users can delete own processing jobs"
  on public.processing_jobs
  using (
    (select auth.uid()) = created_by
    and match_id not in (select public.kept_from_me_ids())
  );
